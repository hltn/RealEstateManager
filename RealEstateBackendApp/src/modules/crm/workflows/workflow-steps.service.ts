import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { NotificationDispatcher } from '../../notifications/notification-dispatcher.service';
import { NotificationType } from '../../notifications/notification.constants';
import { User, UserDocument } from '../../users/schemas/user.schema';
import { invalidField } from '../appointments/appointment.rules';
import {
  CrmAuditAction,
  CrmAuditEntityType,
} from '../audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../audit-logs/crm-audit-log.service';
import { CareLogSource, ContactChannel } from '../care-logs/care-log.constants';
import { CareLog, CareLogDocument } from '../care-logs/schemas/care-log.schema';
import { CrmRateLimitService } from '../common/security/crm-rate-limit.service';
import {
  AccessContext,
  CustomerAccessService,
} from '../customers/access/customer-access.service';
import {
  customerNotFound,
  insufficientRole,
} from '../customers/customer.errors';
import { CustomersRepository } from '../customers/customers.repository';
import { AI_REMINDER_MAX_PENDING_PER_ASSIGNEE } from '../reminders/reminder.constants';
import { parseRemindAtWithinHorizon } from '../reminders/remind-at.util';
import { RemindersWriterService } from '../reminders/reminders-writer.service';
import {
  computeEffectiveMode,
  isAutoCareAvailable,
  normalizeAgentCare,
} from './agent-care';
import {
  RecordWorkflowStepDto,
  WorkflowStepDelivery,
  WorkflowStepKind,
  WorkflowStepResponseDto,
} from './dtos/workflow-step.dto';
import {
  CareWorkflow,
  CareWorkflowDocument,
} from './schemas/care-workflow.schema';
import {
  CareWorkflowVersion,
  CareWorkflowVersionDocument,
} from './schemas/care-workflow-version.schema';
import {
  CustomerWorkflowProgress,
  CustomerWorkflowProgressDocument,
} from './schemas/customer-workflow-progress.schema';
import {
  WorkflowEffectiveMode,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from './workflow.constants';
import { applyStep, nextNodes } from './workflow-engine';
import {
  buildNoticeTimeLabel,
  buildWorkflowNodeDeepLink,
} from './workflow-notice';
import type {
  ProgressState,
  VisitedEntry,
  WorkflowGraph,
} from './workflow.types';

const oid = (id: string | Types.ObjectId): Types.ObjectId =>
  new Types.ObjectId(String(id));

/** Ngữ cảnh một khách đang được agent chăm theo workflow, đọc trong transaction của thao tác ghi. */
export interface WatchedWorkflowContext {
  customer: {
    _id: Types.ObjectId;
    fullName: string;
    careTeam: Array<{ userId: Types.ObjectId }>;
    primaryAssigneeId: Types.ObjectId | null;
  };
  progress: CustomerWorkflowProgress & { _id: Types.ObjectId };
  workflowId: Types.ObjectId;
  version: number;
  graph: WorkflowGraph;
  mode: WorkflowEffectiveMode;
}

/**
 * Agent (token của CHỦ workflow) ghi nhận bước chăm theo workflow trên một khách (tài liệu 03, mục 3.7). Mọi chặn ghi
 * nằm ở đây (một chỗ): khách đang theo dõi, chủ workflow, cách gửi khớp chế độ hiệu lực, nút đích nằm trong
 * `nextNodes` do engine tính. Gọi BÊN TRONG `runCrmIdempotent` nên gửi lặp cùng khóa không tốn hạn mức, không ghi lần hai.
 * Các hàm `loadWatchedContext`, `appendVisited`, `createNoticeLog` công khai để `WorkflowAppointmentsService` (W7b)
 * dùng cùng một cổng chặn và cùng cách ghi tiến độ.
 */
@Injectable()
export class WorkflowStepsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(CareWorkflow.name)
    private readonly workflowModel: Model<CareWorkflowDocument>,
    @InjectModel(CareWorkflowVersion.name)
    private readonly versionModel: Model<CareWorkflowVersionDocument>,
    @InjectModel(CustomerWorkflowProgress.name)
    private readonly progressModel: Model<CustomerWorkflowProgressDocument>,
    @InjectModel(CareLog.name)
    private readonly careLogModel: Model<CareLogDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly access: CustomerAccessService,
    private readonly customers: CustomersRepository,
    private readonly audit: CrmAuditLogService,
    private readonly notifications: NotificationDispatcher,
    private readonly reminders: RemindersWriterService,
    private readonly rateLimit: CrmRateLimitService,
  ) {}

  async recordStep(
    jwt: JwtPayload,
    customerId: string,
    dto: RecordWorkflowStepDto,
  ): Promise<WorkflowStepResponseDto> {
    // Chỉ token AI: người dùng thường không có luồng này (khác route đọc `GET workflow`).
    if (!jwt.agentCredentialId) throw insufficientRole();
    const ctx = await this.access.resolve(jwt);
    // Hạn mức theo token (không theo chủ token: một chủ có nhiều token, mỗi token một hạn mức riêng).
    await this.rateLimit.consume(jwt.agentCredentialId, 'AI_WORKFLOW_STEP');

    const now = new Date();
    const isAgentSent = dto.delivery === WorkflowStepDelivery.SENT_BY_AGENT;
    const scheduledAt = this.parseScheduledAt(dto, now, isAgentSent);
    const isFuture =
      scheduledAt !== null && scheduledAt.getTime() > now.getTime();
    const delivery = isAgentSent
      ? WorkflowVisitedDelivery.SENT_BY_AGENT
      : WorkflowVisitedDelivery.NOTIFIED;
    const kind = dto.kind as unknown as WorkflowVisitedKind;

    return withTransaction(this.connection, async (session) => {
      const watched = await this.loadWatchedContext(ctx, customerId, session);
      this.assertDeliveryMatchesMode(dto, watched.mode);
      this.assertNotDuplicated(watched.progress, dto.nodeCode, kind, delivery);

      const careLogId = new Types.ObjectId();
      const step = applyStep(
        watched.graph,
        this.progressState(watched),
        {
          toNode: dto.nodeCode,
          conditionCode: dto.conditionCode,
          kind,
          delivery,
          text: dto.text,
          scheduledAt: scheduledAt ?? undefined,
          careLogId: String(careLogId),
          byCredentialId: jwt.agentCredentialId,
          tokenName: jwt.agentCredentialName,
        },
        now,
      );
      if (!step.ok) throw this.stepInvalid(watched, dto.nodeCode, step.reason);
      const entry = step.progress.visited[step.progress.visited.length - 1];
      const visitedIndex = watched.progress.visited.length;

      await this.appendVisited(watched, entry, session);
      await this.createNoticeLog(
        ctx,
        watched,
        careLogId,
        dto.nodeCode,
        dto.text,
        now,
        session,
      );

      const notice = await this.notifyCareTeam({
        ctx,
        jwt,
        watched,
        dto,
        scheduledAt,
        isFuture,
        isAgentSent,
        visitedIndex,
        session,
      });

      await this.audit.record(
        {
          entityType: CrmAuditEntityType.CUSTOMER,
          entityId: watched.customer._id,
          customerId: watched.customer._id,
          action: CrmAuditAction.WORKFLOW_STEP_RECORDED,
          actor: { sub: String(ctx.actor.userId) },
          // Không ghi nội dung tin (văn bản tự do của AI): chỉ mã nút, loại và cách gửi.
          changes: [
            { field: 'workflow.nodeCode', from: null, to: dto.nodeCode },
            { field: 'workflow.kind', from: null, to: dto.kind },
            { field: 'workflow.delivery', from: null, to: entry.delivery },
          ],
          // Nguồn luôn là AI: route chỉ nhận JWT của Agent credential.
          source: 'AI',
        },
        session,
      );

      return {
        nodeCode: dto.nodeCode,
        kind: entry.kind,
        delivery: entry.delivery,
        currentNode: dto.nodeCode,
        careLogId: String(careLogId),
        notice,
        nextNodes: this.describeNextNodes(watched.graph, dto.nodeCode),
      };
    });
  }

  /**
   * Khách đang được theo dõi bằng workflow, cùng bản đồ thị, tiến độ đang mở và chế độ hiệu lực. Ném
   * `AGENT_CARE_NOT_ENABLED` (409) nếu chưa theo dõi, `AGENT_NOT_WORKFLOW_OWNER` (403) nếu token không thuộc chủ workflow.
   * Dùng chung cho `steps` và `appointments` (W7b) để hai route cùng một cổng chặn.
   */
  async loadWatchedContext(
    ctx: AccessContext,
    customerId: string,
    session: ClientSession,
  ): Promise<WatchedWorkflowContext> {
    const customer = await this.customers.findOne(ctx.scope, customerId, {
      session,
      projection: {
        fullName: 1,
        careTeam: 1,
        agentCare: 1,
        primaryAssigneeId: 1,
      },
    });
    if (!customer) throw customerNotFound();
    const care = normalizeAgentCare(customer.agentCare);
    if (!care.enabled || !care.workflowId || care.version === null) {
      throw this.notEnabled();
    }
    const customerOid = customer._id;
    const [header, versionRow, progress, primary] = await Promise.all([
      this.workflowModel
        .findById(care.workflowId)
        .select('ownerId')
        .session(session)
        .lean()
        .exec(),
      this.versionModel
        .findOne({ workflowId: oid(care.workflowId), version: care.version })
        .session(session)
        .lean()
        .exec(),
      this.progressModel
        .findOne({ customerId: customerOid, endedAt: null })
        .session(session)
        .lean()
        .exec(),
      customer.primaryAssigneeId
        ? this.userModel
            .findById(customer.primaryAssigneeId)
            .select('agentAutoCare')
            .session(session)
            .lean()
            .exec()
        : null,
    ]);
    if (!header || !versionRow || !progress) throw this.notEnabled();
    if (!header.ownerId.equals(ctx.actor.userId)) {
      throw new BusinessException(
        ErrorCode.AGENT_NOT_WORKFLOW_OWNER,
        'Token này không thuộc chủ của workflow đang chạy cho khách này',
        HttpStatus.FORBIDDEN,
      );
    }
    return {
      customer: {
        _id: customerOid,
        fullName: customer.fullName,
        careTeam: customer.careTeam ?? [],
        primaryAssigneeId: customer.primaryAssigneeId ?? null,
      },
      progress,
      workflowId: oid(care.workflowId),
      version: care.version,
      graph: {
        startNode: versionRow.startNode,
        nodes: versionRow.nodes,
        edges: versionRow.edges,
      },
      mode: computeEffectiveMode(care, primary?.agentAutoCare === true),
    };
  }

  /**
   * Ghi một lượt đi qua nút vào tiến độ. Điều kiện `currentNode` cũ làm khóa lạc quan: hai bước ghi đồng thời từ cùng
   * một nút thì chỉ một bên thắng, bên kia nhận 409 thay vì ghi đè lên nhau.
   */
  async appendVisited(
    watched: WatchedWorkflowContext,
    entry: VisitedEntry,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.progressModel
      .updateOne(
        {
          _id: watched.progress._id,
          endedAt: null,
          currentNode: watched.progress.currentNode,
        },
        {
          $set: { currentNode: entry.nodeCode },
          $push: {
            visited: {
              nodeCode: entry.nodeCode,
              at: entry.at,
              kind: entry.kind,
              delivery: entry.delivery,
              scheduledAt: entry.scheduledAt ?? null,
              appointmentId: entry.appointmentId
                ? oid(entry.appointmentId)
                : null,
              text: entry.text,
              conditionCode: entry.conditionCode ?? null,
              careLogId: entry.careLogId ? oid(entry.careLogId) : null,
              byCredentialId: entry.byCredentialId
                ? oid(entry.byCredentialId)
                : null,
              tokenName: entry.tokenName ?? null,
            },
          },
        },
        { session },
      )
      .exec();
    if (result.matchedCount === 0) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_STEP_INVALID,
        'Tiến độ của khách vừa thay đổi, hãy đọc lại workflow rồi ghi lại bước',
        HttpStatus.CONFLICT,
      );
    }
  }

  /**
   * Nhật ký `AGENT_NOTICE`: dấu vết "agent đã làm gì ở nút nào" trong dòng thời gian của khách. Cố ý KHÔNG chạm
   * `lastCareLogAt` (khách "lâu chưa chăm" không được reset bởi tin của AI) và `recomputeLastCareLogAt` cũng loại nhật ký này.
   */
  async createNoticeLog(
    ctx: AccessContext,
    watched: WatchedWorkflowContext,
    careLogId: Types.ObjectId,
    nodeCode: string,
    content: string,
    occurredAt: Date,
    session: ClientSession,
  ): Promise<void> {
    await this.careLogModel.create(
      [
        {
          _id: careLogId,
          customerId: watched.customer._id,
          authorId: ctx.actor.userId,
          authorName: ctx.actor.displayName,
          occurredAt,
          content,
          contactChannel: ContactChannel.OTHER,
          source: CareLogSource.AGENT_NOTICE,
          workflowRef: {
            workflowId: watched.workflowId,
            version: watched.version,
            nodeCode,
          },
        },
      ],
      { session },
    );
  }

  /** Thông báo cho TOÀN BỘ nhóm chăm sóc qua Dispatcher (gửi ngay) hoặc hẹn giờ bằng `reminders`; AUTO thì không gửi. */
  private async notifyCareTeam(input: {
    ctx: AccessContext;
    jwt: JwtPayload;
    watched: WatchedWorkflowContext;
    dto: RecordWorkflowStepDto;
    scheduledAt: Date | null;
    isFuture: boolean;
    isAgentSent: boolean;
    visitedIndex: number;
    session: ClientSession;
  }): Promise<WorkflowStepResponseDto['notice']> {
    const { watched, dto, scheduledAt, session } = input;
    if (input.isAgentSent) return { mode: 'NONE' };

    if (input.isFuture && scheduledAt) {
      const pending = await this.reminders.countPendingWorkflowNotices(
        watched.customer._id,
        session,
      );
      if (pending >= AI_REMINDER_MAX_PENDING_PER_ASSIGNEE) {
        throw new BusinessException(
          ErrorCode.AI_REMINDER_LIMIT_EXCEEDED,
          `Khách này đã có ${String(AI_REMINDER_MAX_PENDING_PER_ASSIGNEE)} thông báo workflow đang chờ gửi; chờ gửi xong mới hẹn thêm`,
          HttpStatus.CONFLICT,
          { limit: AI_REMINDER_MAX_PENDING_PER_ASSIGNEE },
        );
      }
      const reminder = await this.reminders.createWorkflowNotice(
        {
          customerId: watched.customer._id,
          progressId: watched.progress._id,
          workflowId: watched.workflowId,
          version: watched.version,
          nodeCode: dto.nodeCode,
          text: dto.text,
          fireAt: scheduledAt,
          createdById: input.ctx.actor.userId,
          createdByName: input.jwt.agentCredentialName ?? 'Trợ lý AI',
        },
        session,
      );
      return {
        mode: 'SCHEDULED',
        reminderId: String(reminder._id),
        fireAt: scheduledAt.toISOString(),
      };
    }

    const timeLabel = buildNoticeTimeLabel(null);
    const recipients = watched.customer.careTeam.map((m) => m.userId);
    if (recipients.length > 0) {
      await this.notifications.dispatch(
        [
          {
            type: NotificationType.WORKFLOW_NOTICE,
            recipientIds: recipients,
            inApp: {
              title: 'Đến lượt chăm khách theo workflow',
              body: `Nhắn khách ${watched.customer.fullName} ${timeLabel}: ${dto.text}`,
            },
            vars: {
              customerName: watched.customer.fullName,
              noticeTimeLabel: timeLabel,
            },
            data: {
              customerId: watched.customer._id,
              workflow: {
                customerName: watched.customer.fullName,
                nodeCode: dto.nodeCode,
                version: watched.version,
                scheduledAt: null,
                text: dto.text,
              },
              deepLink: buildWorkflowNodeDeepLink(
                String(watched.customer._id),
                dto.nodeCode,
                watched.version,
              ),
            },
            // Mỗi lượt đi qua nút một khóa riêng (theo vị trí trong `visited`): tin gửi lại không nhân đôi, nút lặp vẫn có tin mới.
            dedupeKey: `WORKFLOW_NOTICE:${String(watched.progress._id)}:${String(input.visitedIndex)}`,
          },
        ],
        session,
      );
    }
    return { mode: 'IMMEDIATE' };
  }

  private parseScheduledAt(
    dto: RecordWorkflowStepDto,
    now: Date,
    isAgentSent: boolean,
  ): Date | null {
    if (!dto.scheduledAt) return null;
    const value = new Date(dto.scheduledAt);
    if (Number.isNaN(value.getTime())) {
      throw invalidField('scheduledAt không hợp lệ', 'scheduledAt');
    }
    if (isAgentSent) {
      // Đã nhắn rồi thì chỉ có thể là giờ trong quá khứ: giờ tương lai là nhầm giữa "đã nhắn" và "sẽ nhắn".
      if (value.getTime() > now.getTime()) {
        throw invalidField(
          'scheduledAt của tin agent đã nhắn không được ở tương lai',
          'scheduledAt',
        );
      }
      return value;
    }
    // Giờ không còn ở tương lai thì coi như nhắn ngay; giờ xa quá tầm bị chặn như nhắc việc của AI.
    return value.getTime() <= now.getTime()
      ? value
      : parseRemindAtWithinHorizon(dto.scheduledAt, now, 'scheduledAt');
  }

  /**
   * `delivery` phải khớp chế độ hiệu lực của khách (tài liệu 03, mục 3.7): báo "đã nhắn khách" khi khách đang ở chế độ
   * thông báo là sai (nhân viên sẽ tưởng khách đã được nhắn). `REMINDER` chỉ dùng ở chế độ thông báo.
   */
  private assertDeliveryMatchesMode(
    dto: RecordWorkflowStepDto,
    mode: WorkflowEffectiveMode,
  ): void {
    if (dto.delivery === WorkflowStepDelivery.SENT_BY_AGENT) {
      if (dto.kind === WorkflowStepKind.REMINDER) {
        throw this.modeMismatch(
          'Bước REMINDER chỉ dùng được ở chế độ thông báo',
        );
      }
      if (!isAutoCareAvailable()) {
        throw new BusinessException(
          ErrorCode.AGENT_AUTO_UNAVAILABLE,
          'Tính năng agent tự nhắn khách chưa khả dụng',
          HttpStatus.CONFLICT,
        );
      }
      if (mode !== WorkflowEffectiveMode.AUTO) {
        throw this.modeMismatch(
          'Khách đang ở chế độ thông báo nên không báo được "đã nhắn khách"',
        );
      }
      return;
    }
    if (mode !== WorkflowEffectiveMode.NOTIFY) {
      throw this.modeMismatch(
        'Khách đang ở chế độ tự động nên không dùng NOTIFY_STAFF',
      );
    }
  }

  /**
   * Gửi lại đúng bước vừa ghi (cùng nút, cùng loại, cùng cách gửi) mà thiếu `Idempotency-Key` thì 409, không ghi đôi.
   * Kiểm TRƯỚC `nextNodes`: sau bước đầu, nút hiện tại đã dời nên bước gửi lại sẽ bị báo "không đi tới được" gây hiểu nhầm.
   */
  private assertNotDuplicated(
    progress: WatchedWorkflowContext['progress'],
    nodeCode: string,
    kind: WorkflowVisitedKind,
    delivery: WorkflowVisitedDelivery,
  ): void {
    const last = progress.visited[progress.visited.length - 1];
    if (
      last &&
      last.nodeCode === nodeCode &&
      last.kind === kind &&
      last.delivery === delivery
    ) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_STEP_DUPLICATED,
        'Bước này vừa được ghi nhận rồi',
        HttpStatus.CONFLICT,
        { nodeCode },
      );
    }
  }

  /** Engine chỉ cần `currentNode` để chọn cạnh; không nạp lại cả lịch sử. */
  progressState(watched: WatchedWorkflowContext): ProgressState {
    return { currentNode: watched.progress.currentNode, visited: [] };
  }

  private describeNextNodes(graph: WorkflowGraph, currentNode: string) {
    return nextNodes(graph, { currentNode }).map(({ edge, node }) => ({
      nodeCode: node.code,
      title: node.title,
      kind: node.kind,
      ...(edge.condition?.code && { conditionCode: edge.condition.code }),
    }));
  }

  /** 409 `WORKFLOW_STEP_INVALID` kèm các nút đi tiếp được, để agent tự sửa mà không phải đọc lại. */
  stepInvalid(
    watched: WatchedWorkflowContext,
    nodeCode: string,
    reason: 'NODE_NOT_FOUND' | 'EDGE_NOT_FOUND',
  ): BusinessException {
    return new BusinessException(
      ErrorCode.WORKFLOW_STEP_INVALID,
      reason === 'NODE_NOT_FOUND'
        ? 'Nút đích không có trong workflow'
        : 'Từ nút hiện tại không đi được tới nút này (hoặc mã điều kiện không khớp)',
      HttpStatus.CONFLICT,
      {
        nodeCode,
        currentNode: watched.progress.currentNode,
        nextNodes: nextNodes(watched.graph, this.progressState(watched)).map(
          ({ node }) => node.code,
        ),
      },
    );
  }

  private modeMismatch(message: string): BusinessException {
    return new BusinessException(
      ErrorCode.AGENT_MODE_MISMATCH,
      message,
      HttpStatus.CONFLICT,
    );
  }

  private notEnabled(): BusinessException {
    return new BusinessException(
      ErrorCode.AGENT_CARE_NOT_ENABLED,
      'Khách chưa được theo dõi bằng workflow',
      HttpStatus.CONFLICT,
    );
  }
}

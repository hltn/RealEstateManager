import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import {
  formatVnDateTime,
  formatVnShortDateTime,
} from '../../../common/utils/timezone.util';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { NotificationDispatcher } from '../../notifications/notification-dispatcher.service';
import { NotificationType } from '../../notifications/notification.constants';
import { APPOINTMENT_TYPE_LABELS } from '../appointments/appointment.constants';
import { assertProjectInputConsistent } from '../appointments/appointment.rules';
import { AppointmentsWriteService } from '../appointments/appointments-write.service';
import {
  CrmAuditAction,
  CrmAuditEntityType,
} from '../audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../audit-logs/crm-audit-log.service';
import { CrmRateLimitService } from '../common/security/crm-rate-limit.service';
import { CustomerAccessService } from '../customers/access/customer-access.service';
import { insufficientRole } from '../customers/customer.errors';
import {
  CreateWorkflowAppointmentDto,
  WorkflowAppointmentResponseDto,
} from './dtos/workflow-appointment.dto';
import {
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from './workflow.constants';
import { applyStep, findNode } from './workflow-engine';
import { buildWorkflowNodeDeepLink } from './workflow-notice';
import {
  WatchedWorkflowContext,
  WorkflowStepsService,
} from './workflow-steps.service';

const oid = (id: string): Types.ObjectId => new Types.ObjectId(id);

/**
 * Agent (token của CHỦ workflow, scope `WRITE_APPOINTMENT`) tạo lịch hẹn gặp khách ở nút `MEETING` (tài liệu 03, mục 3.7).
 * Không đụng `POST /crm/appointments` thô: route này tự kiểm khách đang theo dõi, nút đúng loại và nằm trong `nextNodes`,
 * rồi gọi `AppointmentsWriteService` để giữ NGUYÊN luật lịch hẹn hiện có (người thực hiện thuộc nhóm chăm sóc, không hẹn
 * quá khứ, nhắc việc, audit). Lịch hẹn + tiến độ + nhật ký + thông báo + audit nằm trong MỘT transaction.
 * Không phụ thuộc chế độ NOTIFY/AUTO: đây là ghi dữ liệu CRM, không nhắn khách.
 */
@Injectable()
export class WorkflowAppointmentsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly access: CustomerAccessService,
    private readonly steps: WorkflowStepsService,
    private readonly appointments: AppointmentsWriteService,
    private readonly audit: CrmAuditLogService,
    private readonly notifications: NotificationDispatcher,
    private readonly rateLimit: CrmRateLimitService,
  ) {}

  async createAppointment(
    jwt: JwtPayload,
    customerId: string,
    dto: CreateWorkflowAppointmentDto,
  ): Promise<WorkflowAppointmentResponseDto> {
    // Chỉ token AI (người dùng thường tạo lịch hẹn bằng `POST /crm/appointments`).
    const credentialId = jwt.agentCredentialId;
    if (!credentialId) throw insufficientRole();
    // Kiểm đầu vào thuần trước khi tốn hạn mức hay mở transaction.
    assertProjectInputConsistent(dto.projectId, dto.projectCode);
    const ctx = await this.access.resolve(jwt);
    // Hạn mức theo token, tính trong `runCrmIdempotent` nên gửi lặp cùng khóa không tốn thêm.
    await this.rateLimit.consume(credentialId, 'AI_WORKFLOW_APPOINTMENT');

    const now = new Date();
    return withTransaction(this.connection, async (session) => {
      const watched = await this.steps.loadWatchedContext(
        ctx,
        customerId,
        session,
      );
      this.assertMeetingNodeReachable(watched, dto.nodeCode);
      this.steps.assertNotDuplicated(
        watched.progress,
        dto.nodeCode,
        WorkflowVisitedKind.APPOINTMENT,
        WorkflowVisitedDelivery.NONE,
      );

      // Mặc định người thực hiện là người chăm chính (luật mặc định của lịch hẹn lại ưu tiên chính người đặt lịch, mà
      // người đặt ở đây là TÀI KHOẢN chủ token chứ không phải người đang chăm khách).
      const assigneeIds = dto.assigneeIds?.length
        ? dto.assigneeIds.map(oid)
        : watched.customer.primaryAssigneeId
          ? [watched.customer.primaryAssigneeId]
          : undefined;
      const { appointment } = await this.appointments.createInSession(
        ctx,
        {
          customerId: watched.customer._id,
          type: dto.type,
          startAt: new Date(dto.startAt),
          endAt: dto.endAt ? new Date(dto.endAt) : null,
          title: dto.title,
          location: dto.location,
          note: dto.note,
          assigneeIds,
          remindBeforeMinutes: dto.remindBeforeMinutes,
          projectId: dto.projectId ? oid(dto.projectId) : null,
          projectCode: dto.projectCode ?? null,
          // Nguồn AI nằm ngay trên lịch (không suy từ audit mỗi lần đọc danh sách để khỏi truy vấn thêm).
          aiSource: {
            credentialId: oid(credentialId),
            tokenName: jwt.agentCredentialName ?? '',
            workflowId: watched.workflowId,
            version: watched.version,
            nodeCode: dto.nodeCode,
          },
        },
        'AI',
        session,
      );

      const careLogId = new Types.ObjectId();
      const content = `[${dto.nodeCode}] Agent đã tạo lịch hẹn lúc ${formatVnDateTime(appointment.startAt)} (${APPOINTMENT_TYPE_LABELS[appointment.type]})`;
      const step = applyStep(
        watched.graph,
        this.steps.progressState(watched),
        {
          toNode: dto.nodeCode,
          conditionCode: dto.conditionCode,
          kind: WorkflowVisitedKind.APPOINTMENT,
          delivery: WorkflowVisitedDelivery.NONE,
          text: content,
          scheduledAt: appointment.startAt,
          appointmentId: String(appointment._id),
          careLogId: String(careLogId),
          byCredentialId: jwt.agentCredentialId,
          tokenName: jwt.agentCredentialName,
        },
        now,
      );
      if (!step.ok) {
        throw this.steps.stepInvalid(watched, dto.nodeCode, step.reason);
      }
      const entry = step.progress.visited[step.progress.visited.length - 1];

      await this.steps.appendVisited(watched, entry, session);
      await this.steps.createNoticeLog(
        ctx,
        watched,
        careLogId,
        dto.nodeCode,
        content,
        now,
        session,
      );
      const notice = await this.notifyCareTeam(
        watched,
        appointment._id,
        appointment.type,
        appointment.startAt,
        dto.nodeCode,
        session,
      );

      await this.audit.record(
        {
          entityType: CrmAuditEntityType.CUSTOMER,
          entityId: watched.customer._id,
          customerId: watched.customer._id,
          action: CrmAuditAction.WORKFLOW_STEP_RECORDED,
          actor: { sub: String(ctx.actor.userId) },
          changes: [
            { field: 'workflow.nodeCode', from: null, to: dto.nodeCode },
            { field: 'workflow.kind', from: null, to: entry.kind },
            {
              field: 'workflow.appointmentId',
              from: null,
              to: String(appointment._id),
            },
          ],
          source: 'AI',
        },
        session,
      );

      const assignees = appointment.assigneeIds ?? [];
      return {
        nodeCode: dto.nodeCode,
        kind: WorkflowVisitedKind.APPOINTMENT,
        delivery: WorkflowVisitedDelivery.NONE,
        currentNode: dto.nodeCode,
        appointmentId: String(appointment._id),
        startAt: appointment.startAt.toISOString(),
        endAt: appointment.endAt ? appointment.endAt.toISOString() : null,
        assigneeIds: assignees.map(String),
        careLogId: String(careLogId),
        notice,
        nextNodes: this.steps.describeNextNodes(watched.graph, dto.nodeCode),
      };
    });
  }

  /**
   * Nút đích phải là `MEETING` VÀ đi tới được từ nút hiện tại. Kiểm loại nút trước để báo đúng lý do (agent gọi nhầm
   * route cho nút nhắn tin), còn khả năng đi tới do `applyStep` kiểm sau đó.
   */
  private assertMeetingNodeReachable(
    watched: WatchedWorkflowContext,
    nodeCode: string,
  ): void {
    const node = findNode(watched.graph, nodeCode);
    if (!node)
      throw this.steps.stepInvalid(watched, nodeCode, 'NODE_NOT_FOUND');
    if (node.kind !== 'MEETING') {
      throw new BusinessException(
        ErrorCode.WORKFLOW_STEP_INVALID,
        'Nút này không phải nút hẹn gặp (MEETING); dùng workflow/steps cho nút nhắn tin',
        HttpStatus.CONFLICT,
        { nodeCode, nodeKind: node.kind, reason: 'NOT_MEETING_NODE' },
      );
    }
  }

  /**
   * Báo cho TOÀN BỘ nhóm chăm sóc qua Dispatcher. Hệ thống chưa có thông báo "lịch hẹn mới" nào (nhân viên tự tạo lịch
   * thì không cần báo chính mình), nên đây là loại riêng, không bắn đôi với `APPOINTMENT_DUE` (nhắc đến giờ hẹn, tạo
   * bởi `reminders.syncAppointment` trong `createInSession`). `dedupeKey` theo id lịch nên chạy lại không nhân đôi.
   */
  private async notifyCareTeam(
    watched: WatchedWorkflowContext,
    appointmentId: Types.ObjectId,
    type: keyof typeof APPOINTMENT_TYPE_LABELS,
    startAt: Date,
    nodeCode: string,
    session: Parameters<NotificationDispatcher['dispatch']>[1],
  ): Promise<WorkflowAppointmentResponseDto['notice']> {
    const recipients = watched.customer.careTeam.map((m) => m.userId);
    if (recipients.length === 0) return { mode: 'NONE' };
    const typeLabel = APPOINTMENT_TYPE_LABELS[type];
    await this.notifications.dispatch(
      [
        {
          type: NotificationType.AGENT_APPOINTMENT_CREATED,
          recipientIds: recipients,
          inApp: {
            title: 'Agent vừa tạo lịch hẹn',
            body: `Agent đã đặt lịch ${typeLabel} với khách ${watched.customer.fullName} lúc ${formatVnDateTime(startAt)}`,
          },
          vars: {
            appointmentTypeLabel: typeLabel,
            customerName: watched.customer.fullName,
            appointmentTimeLabel: formatVnShortDateTime(startAt),
          },
          data: {
            customerId: watched.customer._id,
            appointmentId,
            deepLink: buildWorkflowNodeDeepLink(
              String(watched.customer._id),
              nodeCode,
              watched.version,
            ),
          },
          dedupeKey: `AGENT_APPOINTMENT_CREATED:${String(appointmentId)}`,
        },
      ],
      session,
    );
    return { mode: 'IMMEDIATE' };
  }
}

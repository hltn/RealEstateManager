import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { User, UserDocument } from '../../users/schemas/user.schema';
import {
  CrmAuditAction,
  CrmAuditChange,
  CrmAuditEntityType,
  CrmAuditSource,
} from '../audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../audit-logs/crm-audit-log.service';
import {
  AccessContext,
  CustomerAccessService,
} from '../customers/access/customer-access.service';
import {
  customerNotFound,
  resolveClientSource,
} from '../customers/customer.errors';
import { CustomersRepository } from '../customers/customers.repository';
import {
  AgentCareState,
  computeEffectiveMode,
  normalizeAgentCare,
} from './agent-care';
import {
  CustomerWorkflowProgressResponseDto,
  CustomerWorkflowViewDto,
  SetAgentCareDto,
  SwitchWorkflowVersionDto,
} from './dtos/customer-workflow.dto';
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
  WorkflowProgressEndedReason,
  WorkflowStatus,
  WorkflowVersionStatus,
} from './workflow.constants';
import { nextNodes } from './workflow-engine';
import type { ProgressState, WorkflowGraph } from './workflow.types';
import { WorkflowsService } from './workflows.service';

/** Số tiến độ đã đóng trả kèm màn khách (đủ để tra "trước đây chạy bản nào", không kéo cả lịch sử). */
const CLOSED_PROGRESS_LIMIT = 20;

const NOT_PRIMARY_MESSAGE =
  'Chỉ người chăm sóc chính của khách mới bật/tắt và chọn workflow cho khách này.';

const oid = (id: string | Types.ObjectId): Types.ObjectId =>
  new Types.ObjectId(String(id));

/** Dòng tiến độ đọc ra (lean). */
type ProgressLean = CustomerWorkflowProgress & { _id: Types.ObjectId };

/** Việc cần làm với tiến độ khi `agentCare` đổi: đóng dòng đang mở (nếu có) và/hoặc mở dòng mới. */
interface ProgressPlan {
  close?: WorkflowProgressEndedReason;
  open?: { workflowId: Types.ObjectId; version: number };
}

/** Kết quả tính thay đổi: `agentCare` mới và việc cần làm với tiến độ. */
interface AgentCareChange {
  next: AgentCareState;
  progress: ProgressPlan;
}

const sameCare = (a: AgentCareState, b: AgentCareState): boolean =>
  a.enabled === b.enabled &&
  a.workflowId === b.workflowId &&
  a.version === b.version &&
  a.autoSend === b.autoSend;

/**
 * Theo dõi bằng workflow trên MỘT khách (tài liệu 03, mục 3.3). Gồm: bật/tắt theo dõi, chọn/đổi workflow, chuyển bản
 * (chỉ phụ trách chính), và màn tổng hợp đọc được bởi mọi người xem được khách. Luật đổi trạng thái là bản chuyển
 * của `computeAgentCareChange` ở prototype `stnd-crm-unified` để Admin App dùng cùng quy ước.
 */
@Injectable()
export class CustomerWorkflowService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(CareWorkflow.name)
    private readonly workflowModel: Model<CareWorkflowDocument>,
    @InjectModel(CareWorkflowVersion.name)
    private readonly versionModel: Model<CareWorkflowVersionDocument>,
    @InjectModel(CustomerWorkflowProgress.name)
    private readonly progressModel: Model<CustomerWorkflowProgressDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly access: CustomerAccessService,
    private readonly customers: CustomersRepository,
    private readonly audit: CrmAuditLogService,
    private readonly workflows: WorkflowsService,
  ) {}

  /** `GET /crm/customers/:id/workflow`: ai xem được khách đều đọc được (kể cả agent có scope READ). */
  async getView(
    jwt: JwtPayload,
    customerId: string,
  ): Promise<CustomerWorkflowViewDto> {
    const ctx = await this.access.resolve(jwt);
    const customer = await this.customers.findOne(ctx.scope, customerId, {
      projection: { agentCare: 1, primaryAssigneeId: 1 },
    });
    if (!customer) throw customerNotFound();

    const care = normalizeAgentCare(customer.agentCare);
    const primaryId = customer.primaryAssigneeId ?? null;
    const customerOid = oid(customerId);
    // Số truy vấn cố định, không phụ thuộc số bản/số bước: header + bản + tiến độ mở + tiến độ đóng + người chăm chính.
    const [header, versionRow, running, closed, primary] = await Promise.all([
      care.workflowId
        ? this.workflowModel.findById(care.workflowId).lean().exec()
        : null,
      care.workflowId && care.version !== null
        ? this.versionModel
            .findOne({
              workflowId: oid(care.workflowId),
              version: care.version,
            })
            .lean()
            .exec()
        : null,
      this.progressModel
        .findOne({ customerId: customerOid, endedAt: null })
        .lean()
        .exec(),
      this.progressModel
        .find({ customerId: customerOid, endedAt: { $ne: null } })
        .sort({ endedAt: -1, _id: -1 })
        .limit(CLOSED_PROGRESS_LIMIT)
        .lean()
        .exec(),
      primaryId
        ? this.userModel
            .findById(primaryId)
            .select('agentAutoCare')
            .lean()
            .exec()
        : null,
    ]);

    const isRunning = care.enabled && header && versionRow && running;
    const state = !care.enabled ? 'OFF' : isRunning ? 'RUNNING' : 'NO_WORKFLOW';
    const progress = isRunning ? running : null;
    const canEdit = primaryId !== null && primaryId.equals(ctx.actor.userId);
    const graph: WorkflowGraph | null = versionRow
      ? {
          startNode: versionRow.startNode,
          nodes: versionRow.nodes,
          edges: versionRow.edges,
        }
      : null;
    const progressState: ProgressState | null = progress
      ? {
          currentNode: progress.currentNode,
          visited: [],
        }
      : null;
    const latest = header?.currentVersion ?? null;

    return {
      agentCare: { ...care, workflowName: header?.name ?? null },
      state: { kind: state },
      workflow: header ? this.workflows.toResponse(header) : null,
      version: versionRow ? this.workflows.toVersionDetail(versionRow) : null,
      progress: progress ? this.toProgressDto(progress) : null,
      nextNodes:
        graph && progressState
          ? nextNodes(graph, progressState).map(({ edge, node }) => ({
              edge: edge as unknown as Record<string, unknown>,
              node: node as unknown as Record<string, unknown>,
            }))
          : [],
      effectiveMode: computeEffectiveMode(
        care,
        primary?.agentAutoCare === true,
      ),
      hasNewerVersion:
        header !== null &&
        care.version !== null &&
        (latest ?? 0) > care.version,
      latestVersion: latest !== null && latest > 0 ? latest : null,
      canEdit,
      canAct: header !== null && header.ownerId.equals(ctx.actor.userId),
      readOnlyReason: canEdit ? null : NOT_PRIMARY_MESSAGE,
      closedProgress: closed.map((row) => this.toProgressDto(row)),
    };
  }

  /** `PUT /crm/customers/:id/agent-care`. Một transaction: khách + tiến độ + audit. */
  async setAgentCare(
    jwt: JwtPayload,
    customerId: string,
    dto: SetAgentCareDto,
    clientType?: string,
  ): Promise<CustomerWorkflowViewDto> {
    const ctx = await this.access.resolve(jwt);
    const { auditSource } = resolveClientSource(clientType);
    await withTransaction(this.connection, (session) =>
      this.applyAgentCareInSession(ctx, customerId, dto, auditSource, session),
    );
    return this.getView(jwt, customerId);
  }

  /**
   * `POST /crm/customers/:id/agent-care/switch-version`: chuyển khách sang bản đã công bố khác (mặc định mới nhất)
   * của workflow đang dùng. Đang bật thì đóng tiến độ cũ `REPLACED` và mở dòng mới ở nút bắt đầu của bản đó.
   */
  async switchVersion(
    jwt: JwtPayload,
    customerId: string,
    dto: SwitchWorkflowVersionDto,
    clientType?: string,
  ): Promise<CustomerWorkflowViewDto> {
    const ctx = await this.access.resolve(jwt);
    const { auditSource } = resolveClientSource(clientType);
    await withTransaction(this.connection, async (session) => {
      const customer = await this.loadPrimaryOwnedCustomer(
        ctx,
        customerId,
        session,
      );
      const care = normalizeAgentCare(customer.agentCare);
      if (care.workflowId === null) {
        throw new BusinessException(
          ErrorCode.WORKFLOW_REQUIRED,
          'Khách chưa được gán workflow',
          HttpStatus.CONFLICT,
        );
      }
      const header = await this.findOwnedHeader(
        ctx.actor.userId,
        care.workflowId,
        session,
      );
      const target = dto.version ?? header.currentVersion ?? null;
      const published =
        target === null
          ? null
          : await this.versionModel
              .findOne({
                workflowId: header._id,
                version: target,
                status: WorkflowVersionStatus.PUBLISHED,
              })
              .select('version')
              .session(session)
              .lean()
              .exec();
      if (!published) {
        throw new BusinessException(
          ErrorCode.WORKFLOW_VERSION_NOT_FOUND,
          'Không có bản đã công bố này',
          HttpStatus.NOT_FOUND,
        );
      }
      if (published.version === care.version) return;
      await this.commit(
        ctx,
        customerId,
        care,
        {
          next: { ...care, version: published.version },
          progress: care.enabled
            ? {
                close: WorkflowProgressEndedReason.REPLACED,
                open: { workflowId: header._id, version: published.version },
              }
            : {},
        },
        auditSource,
        session,
      );
    });
    return this.getView(jwt, customerId);
  }

  /**
   * Áp một thay đổi `agentCare` trong transaction có sẵn (dùng cho API đơn lẻ và thao tác hàng loạt). Chỉ người chăm
   * chính của khách được gọi: Quản trị, Quản lý và người chăm phụ bị từ chối. Không có gì đổi thì không ghi.
   */
  async applyAgentCareInSession(
    ctx: AccessContext,
    customerId: string,
    input: SetAgentCareDto,
    source: CrmAuditSource,
    session: ClientSession,
  ): Promise<void> {
    const customer = await this.loadPrimaryOwnedCustomer(
      ctx,
      customerId,
      session,
    );
    const care = normalizeAgentCare(customer.agentCare);
    const change = await this.computeChange(ctx, care, input, session);
    if (!change) return;
    await this.commit(ctx, customerId, care, change, source, session);
  }

  /** Khách trong phạm vi và người gọi là phụ trách chính; ngược lại 404 hoặc 403 `AGENT_CARE_NOT_PRIMARY`. */
  private async loadPrimaryOwnedCustomer(
    ctx: AccessContext,
    customerId: string,
    session: ClientSession,
  ) {
    const customer = await this.customers.findOne(ctx.scope, customerId, {
      session,
      projection: { agentCare: 1, primaryAssigneeId: 1, fullName: 1 },
    });
    if (!customer) throw customerNotFound();
    if (
      !customer.primaryAssigneeId ||
      !customer.primaryAssigneeId.equals(ctx.actor.userId)
    ) {
      throw new BusinessException(
        ErrorCode.AGENT_CARE_NOT_PRIMARY,
        NOT_PRIMARY_MESSAGE,
        HttpStatus.FORBIDDEN,
      );
    }
    return customer;
  }

  /**
   * Kiểm workflow có gán cho khách được không: chưa lưu trữ (trừ khi khách đang dùng chính nó) và đã có bản công bố.
   * Tách ra để thao tác hàng loạt kiểm MỘT lần cho cả lô thay vì lặp lỗi giống hệt ở từng khách.
   */
  private assertAssignable(
    header: { status: WorkflowStatus; currentVersion?: number | null },
    isCurrent: boolean,
  ): void {
    if (header.status === WorkflowStatus.ARCHIVED && !isCurrent) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_ARCHIVED,
        'Workflow đã lưu trữ, không gán cho khách được',
        HttpStatus.CONFLICT,
      );
    }
    if (header.currentVersion === null || header.currentVersion === undefined) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_NOT_PUBLISHED,
        'Workflow chưa có bản công bố. Hãy công bố trước khi gán cho khách',
        HttpStatus.CONFLICT,
      );
    }
  }

  /**
   * Kiểm một lần cho cả lô (hàng loạt): workflow phải là của người gọi và gán được. Không đạt thì lỗi cho cả lô,
   * không để 200 khách cùng báo một lỗi.
   */
  async assertOwnAssignableWorkflow(
    ctx: AccessContext,
    workflowId: string,
  ): Promise<void> {
    const header = await this.workflowModel
      .findOne({ _id: oid(workflowId), ownerId: ctx.actor.userId })
      .lean()
      .exec();
    if (!header) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_NOT_FOUND,
        'Không tìm thấy workflow',
        HttpStatus.NOT_FOUND,
      );
    }
    this.assertAssignable(header, false);
  }

  /** Workflow của người gọi, hoặc 404 (không phân biệt "không có" với "của người khác"). */
  private async findOwnedHeader(
    ownerId: Types.ObjectId,
    workflowId: string | Types.ObjectId,
    session: ClientSession,
  ) {
    const header = await this.workflowModel
      .findOne({ _id: oid(workflowId), ownerId })
      .session(session)
      .lean()
      .exec();
    if (!header) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_NOT_FOUND,
        'Không tìm thấy workflow',
        HttpStatus.NOT_FOUND,
      );
    }
    return header;
  }

  /**
   * Tính `agentCare` mới và việc cần làm với tiến độ; `null` khi không có gì đổi. Quy ước (giữ đúng prototype):
   * - chọn workflow khác lúc đang bật: đóng tiến độ cũ `REPLACED`, mở dòng mới ở nút bắt đầu của bản công bố mới nhất;
   * - chọn lại đúng workflow đang dùng: giữ nguyên bản đang chạy (đổi bản chỉ qua `switchVersion`), để không tự đổi
   *   bản dưới chân người chăm chính;
   * - tắt: đóng tiến độ `DISABLED`, giữ workflow đã chọn để bật lại nhanh, tự gửi tắt theo;
   * - bỏ workflow (`workflowId: null`) lúc đang bật thì tắt luôn; bật mà chưa có workflow thì 409 `WORKFLOW_REQUIRED`.
   */
  private async computeChange(
    ctx: AccessContext,
    care: AgentCareState,
    input: SetAgentCareDto,
    session: ClientSession,
  ): Promise<AgentCareChange | null> {
    let workflowId = care.workflowId;
    let version = care.version;
    if (input.workflowId !== undefined) {
      if (input.workflowId === null) {
        workflowId = null;
        version = null;
      } else {
        const chosen = await this.findOwnedHeader(
          ctx.actor.userId,
          input.workflowId,
          session,
        );
        const chosenId = String(chosen._id);
        // Workflow đã lưu trữ chỉ được giữ nếu chính là workflow khách đang dùng.
        this.assertAssignable(chosen, chosenId === care.workflowId);
        if (chosenId !== care.workflowId) {
          workflowId = chosenId;
          version = chosen.currentVersion;
        }
      }
    }
    let isEnabled = input.enabled ?? care.enabled;
    if (workflowId === null) {
      if (input.enabled === true) {
        throw new BusinessException(
          ErrorCode.WORKFLOW_REQUIRED,
          'Hãy chọn workflow trước khi bật chăm sóc theo workflow',
          HttpStatus.CONFLICT,
        );
      }
      isEnabled = false;
    }
    const next: AgentCareState = {
      enabled: isEnabled,
      workflowId,
      version,
      autoSend: isEnabled ? (input.autoSend ?? care.autoSend) : false,
    };
    if (sameCare(next, care)) return null;

    if (care.enabled && !next.enabled) {
      return {
        next,
        progress: { close: WorkflowProgressEndedReason.DISABLED },
      };
    }
    const isTargetChanged =
      next.workflowId !== care.workflowId || next.version !== care.version;
    if (next.enabled && (!care.enabled || isTargetChanged)) {
      return {
        next,
        progress: {
          close: WorkflowProgressEndedReason.REPLACED,
          open: { workflowId: oid(next.workflowId!), version: next.version! },
        },
      };
    }
    return { next, progress: {} };
  }

  /** Ghi `agentCare` lên khách, đóng/mở tiến độ và audit, cùng một session. */
  private async commit(
    ctx: AccessContext,
    customerId: string,
    before: AgentCareState,
    change: AgentCareChange,
    source: CrmAuditSource,
    session: ClientSession,
  ): Promise<void> {
    const now = new Date();
    const customerOid = oid(customerId);
    const { close, open } = change.progress;
    if (close) {
      await this.progressModel
        .updateOne(
          { customerId: customerOid, endedAt: null },
          { $set: { endedAt: now, endedReason: close } },
          { session },
        )
        .exec();
    }
    if (open) {
      const target = await this.versionModel
        .findOne({ workflowId: open.workflowId, version: open.version })
        .select('startNode')
        .session(session)
        .lean()
        .exec();
      if (!target) {
        throw new BusinessException(
          ErrorCode.WORKFLOW_VERSION_NOT_FOUND,
          'Không tìm thấy bản workflow để gắn cho khách',
          HttpStatus.NOT_FOUND,
        );
      }
      await this.progressModel.create(
        [
          {
            customerId: customerOid,
            workflowId: open.workflowId,
            version: open.version,
            assignedBy: ctx.actor.userId,
            currentNode: target.startNode,
            visited: [],
            endedAt: null,
            endedReason: null,
          },
        ],
        { session },
      );
    }
    // Không tăng `__v` và không đổi `lastUpdatedAt`: bật theo dõi không phải sửa hồ sơ, nên không được làm hỏng
    // khóa lạc quan của người đang mở form sửa khách và không đẩy khách lên đầu danh sách "mới cập nhật".
    const isMatched = await this.customers.updateOne(
      ctx.scope,
      customerId,
      {},
      {
        $set: {
          agentCare: {
            enabled: change.next.enabled,
            workflowId: change.next.workflowId
              ? oid(change.next.workflowId)
              : null,
            version: change.next.version,
            autoSend: change.next.autoSend,
          },
        },
      },
      { session },
    );
    if (!isMatched) throw customerNotFound();
    await this.audit.record(
      {
        entityType: CrmAuditEntityType.CUSTOMER,
        entityId: customerOid,
        customerId: customerOid,
        action: CrmAuditAction.AGENT_CARE_CHANGED,
        actor: { sub: String(ctx.actor.userId) },
        changes: this.diff(before, change.next),
        source,
      },
      session,
    );
  }

  private diff(
    before: AgentCareState,
    after: AgentCareState,
  ): CrmAuditChange[] {
    const fields = ['enabled', 'workflowId', 'version', 'autoSend'] as const;
    return fields
      .filter((field) => before[field] !== after[field])
      .map((field) => ({
        field: `agentCare.${field}`,
        from: before[field],
        to: after[field],
      }));
  }

  private toProgressDto(
    row: ProgressLean,
  ): CustomerWorkflowProgressResponseDto {
    return {
      id: String(row._id),
      customerId: String(row.customerId),
      workflowId: String(row.workflowId),
      version: row.version,
      currentNode: row.currentNode,
      visited: (row.visited ?? []).map((entry) => ({
        nodeCode: entry.nodeCode,
        at: entry.at.toISOString(),
        kind: entry.kind,
        delivery: entry.delivery,
        ...(entry.scheduledAt && {
          scheduledAt: entry.scheduledAt.toISOString(),
        }),
        ...(entry.appointmentId && {
          appointmentId: String(entry.appointmentId),
        }),
        text: entry.text,
        ...(entry.conditionCode && { conditionCode: entry.conditionCode }),
        ...(entry.careLogId && { careLogId: String(entry.careLogId) }),
        ...(entry.byCredentialId && {
          byCredentialId: String(entry.byCredentialId),
        }),
        ...(entry.tokenName && { tokenName: entry.tokenName }),
      })),
      startedAt: row.createdAt.toISOString(),
      endedAt: row.endedAt ? row.endedAt.toISOString() : null,
      endedReason: row.endedReason ?? null,
    };
  }
}

import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { PaginationMetaDto } from '../../../common/dto/paginated-response.dto';
import {
  buildPaginationMeta,
  normalizePagination,
} from '../../../common/utils/pagination.util';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { NotificationType } from '../../notifications/notification.constants';
import { NotificationDispatcher } from '../../notifications/notification-dispatcher.service';
import { invalidField } from '../appointments/appointment.rules';
import { customerScopeStages } from '../appointments/customer-scope-stages.util';
import {
  CrmAuditAction,
  CrmAuditEntityType,
} from '../audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../audit-logs/crm-audit-log.service';
import { CrmRateLimitService } from '../common/security/crm-rate-limit.service';
import {
  AccessContext,
  CustomerAccessService,
} from '../customers/access/customer-access.service';
import {
  customerNotFound,
  insufficientRole,
  versionConflict,
} from '../customers/customer.errors';
import { CustomerRefsService } from '../customers/customer-refs.service';
import { CustomerStatusChangeService } from '../customers/customer-status-change.service';
import { CustomersRepository } from '../customers/customers.repository';
import {
  AGENT_PROPOSAL_MAX_PENDING_PER_KIND,
  AGENT_PROPOSAL_TTL_MS,
  AgentProposalKind,
  AgentProposalStatus,
} from './agent-proposal.constants';
import {
  proposalLimitExceeded,
  proposalNotFound,
} from './agent-proposal.errors';
import {
  AgentProposalLean,
  toAgentProposalResponse,
} from './agent-proposal.mapper';
import {
  summarizeProposal,
  validateProposalPayload,
} from './agent-proposal-payload.util';
import {
  AgentProposalResponseDto,
  CreateAgentProposalDto,
  ListAgentProposalsQueryDto,
} from './dtos/agent-proposal.dto';
import {
  AgentProposal,
  AgentProposalDocument,
} from './schemas/agent-proposal.schema';

const oid = (id: string): Types.ObjectId => new Types.ObjectId(id);

type ProposalRow = AgentProposalLean & {
  customer: Array<{ fullName?: string }>;
};

/**
 * Đề xuất thay đổi của trợ lý AI (MCP Giai đoạn 3): tạo (chỉ Agent credential), danh sách và chi tiết (theo phạm vi KHÁCH
 * của người gọi, giống nhật ký/lịch hẹn). Xác nhận/từ chối nằm ở `AgentProposalDecisionsService`.
 */
@Injectable()
export class AgentProposalsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(AgentProposal.name)
    private readonly proposalModel: Model<AgentProposalDocument>,
    private readonly access: CustomerAccessService,
    private readonly customers: CustomersRepository,
    private readonly refs: CustomerRefsService,
    private readonly statusChange: CustomerStatusChangeService,
    private readonly audit: CrmAuditLogService,
    private readonly notifications: NotificationDispatcher,
    private readonly rateLimit: CrmRateLimitService,
  ) {}

  /**
   * Gọi BÊN TRONG `runCrmIdempotent`: gửi lại cùng `Idempotency-Key` trả kết quả đã lưu mà không vào đây nữa, nên lượt
   * gửi lặp không tốn hạn mức và không tạo đề xuất thứ hai. Không đổi dữ liệu khách/lịch: chỉ ghi một bản ghi chờ duyệt.
   */
  async create(
    jwt: JwtPayload,
    dto: CreateAgentProposalDto,
  ): Promise<AgentProposalResponseDto> {
    // Endpoint dành riêng cho AI: người dùng thường tự sửa trực tiếp, không có lý do để đi vòng qua hàng đợi này.
    if (!jwt.agentCredentialId) throw insufficientRole();
    const agentCredentialId = oid(jwt.agentCredentialId);
    const ctx = await this.access.resolve(jwt);
    await this.rateLimit.consume(jwt.agentCredentialId, 'AI_PROPOSAL_CREATE');

    const now = new Date();
    const validated = await validateProposalPayload(
      dto.kind,
      dto.customerId,
      dto.payload,
      now,
    );
    const { payload, statusLabel } = await this.normalizeStatusTarget(
      dto.kind,
      validated.payload,
    );
    const summary = summarizeProposal(dto.kind, payload, { statusLabel });
    const customerId = oid(dto.customerId);

    const { created, customerName } = await withTransaction(
      this.connection,
      async (session) => {
        const customer = await this.customers.findOne(
          ctx.scope,
          dto.customerId,
          {
            session,
            projection: { fullName: 1, __v: 1, primaryAssigneeId: 1 },
          },
        );
        if (!customer) throw customerNotFound();
        // Phiên bản cũ thì đề xuất đã lỗi thời ngay từ đầu: báo cho AI đọc lại khách thay vì xếp hàng một đề xuất chắc chắn hỏng.
        if (
          dto.kind !== AgentProposalKind.APPOINTMENT &&
          payload.version !== customer.__v
        ) {
          throw versionConflict(customer.__v);
        }

        const pending = await this.proposalModel
          .countDocuments({
            customerId,
            kind: dto.kind,
            status: AgentProposalStatus.PENDING,
            expiresAt: { $gt: now },
          })
          .session(session)
          .exec();
        if (pending >= AGENT_PROPOSAL_MAX_PENDING_PER_KIND) {
          throw proposalLimitExceeded();
        }

        const [row] = await this.proposalModel.create(
          [
            {
              kind: dto.kind,
              customerId,
              payload,
              summary,
              reason: dto.reason,
              status: AgentProposalStatus.PENDING,
              proposedById: ctx.actor.userId,
              proposedByName: ctx.actor.displayName,
              agentCredentialId,
              expiresAt: new Date(now.getTime() + AGENT_PROPOSAL_TTL_MS),
            },
          ],
          { session },
        );
        await this.audit.record(
          {
            entityType: CrmAuditEntityType.AGENT_PROPOSAL,
            entityId: row._id,
            customerId: dto.customerId,
            action: CrmAuditAction.PROPOSAL_CREATED,
            actor: { sub: String(ctx.actor.userId) },
            changes: [
              { field: 'kind', from: null, to: dto.kind },
              { field: 'summary', from: null, to: summary },
              { field: 'payload', from: null, to: payload },
            ],
            reason: dto.reason,
            // Nguồn luôn là AI: endpoint chỉ nhận JWT của Agent credential, không suy từ header.
            source: 'AI',
          },
          session,
        );
        // Chỉ báo người chăm sóc chính (không báo cả nhóm: AI có thể đề xuất nhiều). Không có người chính thì thôi:
        // đề xuất vẫn nằm trong danh sách chờ.
        if (customer.primaryAssigneeId) {
          await this.notifications.dispatch(
            [
              {
                type: NotificationType.FOLLOW_UP_DUE,
                recipientIds: [customer.primaryAssigneeId],
                excludeUserIds: [ctx.actor.userId],
                inApp: {
                  title: 'Gợi ý từ trợ lý AI',
                  body: `AI đề xuất cho khách ${customer.fullName}: ${summary}. Mở hồ sơ khách để xác nhận hoặc từ chối`,
                },
                data: {
                  customerId: customerId,
                  deepLink: `/crm/customers/${dto.customerId}`,
                },
                dedupeKey: `AGENT_PROPOSAL:${String(row._id)}`,
              },
            ],
            session,
          );
        }
        return { created: row.toObject(), customerName: customer.fullName };
      },
    );
    return toAgentProposalResponse(created, customerName, now);
  }

  async list(
    jwt: JwtPayload,
    query: ListAgentProposalsQueryDto,
  ): Promise<{ data: AgentProposalResponseDto[]; meta: PaginationMetaDto }> {
    const ctx = await this.access.resolve(jwt);
    const now = new Date();
    const { page, limit, skip } = normalizePagination(query.page, query.limit);
    const match: Record<string, unknown> = {
      ...(query.customerId && { customerId: oid(query.customerId) }),
      ...(query.kind && { kind: query.kind }),
      ...this.statusFilter(query.status, now),
    };
    const [result] = await this.proposalModel
      .aggregate<{ rows: ProposalRow[]; total: Array<{ count: number }> }>([
        { $match: match },
        ...customerScopeStages(this.customers, ctx, { fullName: 1 }),
        { $sort: { createdAt: -1, _id: -1 } },
        {
          $facet: {
            rows: [{ $skip: skip }, { $limit: limit }],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .exec();
    const total = result?.total[0]?.count ?? 0;
    return {
      data: (result?.rows ?? []).map((row) =>
        toAgentProposalResponse(row, row.customer[0]?.fullName ?? '', now),
      ),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async get(jwt: JwtPayload, id: string): Promise<AgentProposalResponseDto> {
    const ctx = await this.access.resolve(jwt);
    const { proposal, customerName } = await this.findVisible(ctx, id);
    return toAgentProposalResponse(proposal, customerName, new Date());
  }

  /**
   * Đề xuất của một khách trong phạm vi `ctx`; ngoài phạm vi hoặc không tồn tại đều là 404 (không phân biệt).
   * Dùng chung cho chi tiết, xác nhận và từ chối.
   */
  async findVisible(
    ctx: AccessContext,
    id: string,
  ): Promise<{ proposal: AgentProposalLean; customerName: string }> {
    const [row] = await this.proposalModel
      .aggregate<ProposalRow>([
        { $match: { _id: oid(id) } },
        ...customerScopeStages(this.customers, ctx, { fullName: 1 }),
        { $limit: 1 },
      ])
      .exec();
    if (!row) throw proposalNotFound();
    return { proposal: row, customerName: row.customer[0]?.fullName ?? '' };
  }

  /**
   * Bộ lọc theo trạng thái HIỆU LỰC (xem `effectiveStatus`): `PENDING` quá hạn thuộc `EXPIRED`, không thuộc `PENDING`.
   */
  private statusFilter(
    status: AgentProposalStatus | undefined,
    now: Date,
  ): Record<string, unknown> {
    if (!status) return {};
    if (status === AgentProposalStatus.PENDING) {
      return { status, expiresAt: { $gt: now } };
    }
    if (status === AgentProposalStatus.EXPIRED) {
      return {
        $or: [
          { status: AgentProposalStatus.EXPIRED },
          {
            status: AgentProposalStatus.PENDING,
            expiresAt: { $lte: now },
          },
        ],
      };
    }
    return { status };
  }

  /**
   * `CUSTOMER_STATUS`: dịch tình trạng đích về `{ statusId, statusCode }` đầy đủ (người nhận hiển thị không cần tra lại)
   * và báo 400 nếu tình trạng không tồn tại. Các loại khác giữ nguyên payload.
   */
  private async normalizeStatusTarget(
    kind: AgentProposalKind,
    payload: Record<string, unknown>,
  ): Promise<{ payload: Record<string, unknown>; statusLabel?: string }> {
    if (kind !== AgentProposalKind.CUSTOMER_STATUS) return { payload };
    const targetId = await this.statusChange.resolveTargetId(
      payload,
      'payload.statusCode',
    );
    const status = (
      await this.refs.resolve({ statusIds: [targetId] })
    ).statuses.get(String(targetId));
    if (!status) {
      throw invalidField('Tình trạng đích không tồn tại', 'payload.statusCode');
    }
    return {
      payload: { ...payload, statusId: status.id, statusCode: status.code },
      statusLabel: status.label,
    };
  }
}

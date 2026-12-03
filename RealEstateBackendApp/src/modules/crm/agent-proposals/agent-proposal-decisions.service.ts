import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { assertProjectInputConsistent } from '../appointments/appointment.rules';
import { CreateAppointmentDto } from '../appointments/dtos/appointment.dto';
import {
  AppointmentsWriteService,
  toCreateAppointmentInput,
} from '../appointments/appointments-write.service';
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
import { CustomerCriteriaService } from '../customers/customer-criteria.service';
import { CustomerStatusChangeService } from '../customers/customer-status-change.service';
import {
  insufficientRole,
  resolveClientSource,
} from '../customers/customer.errors';
import { UpdateCriteriaDto } from '../customers/dtos/customer-request.dto';
import {
  AgentProposalKind,
  AgentProposalResultEntity,
  AgentProposalStatus,
} from './agent-proposal.constants';
import {
  proposalExpired,
  proposalNotFound,
  proposalNotPending,
} from './agent-proposal.errors';
import {
  AgentProposalLean,
  effectiveStatus,
  toAgentProposalResponse,
} from './agent-proposal.mapper';
import { AgentProposalsService } from './agent-proposals.service';
import {
  AgentProposalResponseDto,
  RejectAgentProposalDto,
} from './dtos/agent-proposal.dto';
import {
  AgentProposal,
  AgentProposalDocument,
  AgentProposalResultRef,
} from './schemas/agent-proposal.schema';

/** Chỉ lỗi "luật/trạng thái" (400/404/409/422) của việc thực thi làm đề xuất `FAILED`; 401/403/5xx thì để nguyên đề xuất. */
const FAILURE_STATUSES: readonly number[] = [
  HttpStatus.BAD_REQUEST,
  HttpStatus.NOT_FOUND,
  HttpStatus.CONFLICT,
  HttpStatus.UNPROCESSABLE_ENTITY,
];

/**
 * Bọc lỗi nghiệp vụ phát sinh khi THỰC THI thay đổi (chỉ ở bước đó) để phân biệt với 409 của chính việc giành quyền xác
 * nhận (`AGENT_PROPOSAL_*`): chỉ lỗi thực thi mới đánh dấu đề xuất `FAILED`. Lỗi Mongo tạm thời KHÔNG bị bọc nên
 * `withTransaction` vẫn thử lại được.
 */
class ExecutionFailure extends Error {
  constructor(readonly original: BusinessException) {
    super(original.message);
  }
}

const FAILURE_MESSAGE_MAX_LENGTH = 300;

/**
 * Người dùng xác nhận/từ chối đề xuất của AI. Xác nhận GỌI LẠI đúng service của route người dùng (đổi tình trạng, cập
 * nhật tiêu chí, tạo lịch hẹn) bằng danh tính NGƯỜI XÁC NHẬN, nên quyền, validate, chuyển trạng thái và audit áp dụng y
 * như họ tự thao tác; người tạo lịch hẹn là người xác nhận. Chỉ người dùng thật: JWT của Agent credential bị từ chối.
 */
@Injectable()
export class AgentProposalDecisionsService {
  private readonly logger = new Logger(AgentProposalDecisionsService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(AgentProposal.name)
    private readonly proposalModel: Model<AgentProposalDocument>,
    private readonly access: CustomerAccessService,
    private readonly proposals: AgentProposalsService,
    private readonly statusChange: CustomerStatusChangeService,
    private readonly criteria: CustomerCriteriaService,
    private readonly appointments: AppointmentsWriteService,
    private readonly audit: CrmAuditLogService,
  ) {}

  /**
   * Việc giành quyền (PENDING -> CONFIRMED), thực thi, ghi `resultRef` và audit chạy trong MỘT transaction: hai người
   * bấm cùng lúc thì người thua gặp xung đột ghi, được thử lại, thấy đã `CONFIRMED` và trả kết quả đã có (không thực
   * thi lần hai). Thực thi lỗi luật thì transaction hoàn tác và đề xuất được đánh dấu `FAILED` ở transaction riêng.
   */
  async confirm(
    jwt: JwtPayload,
    id: string,
    clientType?: string,
  ): Promise<AgentProposalResponseDto> {
    if (jwt.agentCredentialId) throw insufficientRole();
    const ctx = await this.access.resolve(jwt);
    const { auditSource } = resolveClientSource(clientType);
    const { proposal, customerName } = await this.proposals.findVisible(
      ctx,
      id,
    );
    const now = new Date();
    if (proposal.status === AgentProposalStatus.CONFIRMED) {
      return toAgentProposalResponse(proposal, customerName, now);
    }
    await this.assertPending(proposal, now);

    try {
      const confirmed = await withTransaction(
        this.connection,
        async (session) => {
          const claimed = await this.claim(
            proposal._id,
            AgentProposalStatus.CONFIRMED,
            ctx,
            now,
            {},
            session,
          );
          if (!claimed) {
            const current = await this.currentOf(proposal._id, session);
            if (current.status === AgentProposalStatus.CONFIRMED) {
              return current;
            }
            throw this.conflictFor(current, now);
          }
          const resultRef = await this.execute(
            ctx,
            claimed,
            auditSource,
            session,
          );
          await this.proposalModel
            .updateOne(
              { _id: claimed._id },
              { $set: { resultRef } },
              { session },
            )
            .exec();
          await this.audit.record(
            {
              entityType: CrmAuditEntityType.AGENT_PROPOSAL,
              entityId: claimed._id,
              customerId: String(claimed.customerId),
              action: CrmAuditAction.PROPOSAL_CONFIRMED,
              actor: { sub: String(ctx.actor.userId) },
              changes: [
                {
                  field: 'status',
                  from: AgentProposalStatus.PENDING,
                  to: AgentProposalStatus.CONFIRMED,
                },
                {
                  field: 'resultRef',
                  from: null,
                  to: {
                    entityType: resultRef.entityType,
                    entityId: String(resultRef.entityId),
                  },
                },
              ],
              reason: null,
              source: auditSource,
            },
            session,
          );
          return { ...claimed, resultRef };
        },
      );
      return toAgentProposalResponse(confirmed, customerName, now);
    } catch (error) {
      if (error instanceof ExecutionFailure) {
        await this.markFailed(ctx, proposal, error.original, auditSource);
        throw error.original;
      }
      throw error;
    }
  }

  /** Từ chối: người nào thấy khách cũng từ chối được; lý do tùy chọn. Từ chối lại đề xuất đã `REJECTED` là no-op. */
  async reject(
    jwt: JwtPayload,
    id: string,
    dto: RejectAgentProposalDto,
    clientType?: string,
  ): Promise<AgentProposalResponseDto> {
    if (jwt.agentCredentialId) throw insufficientRole();
    const ctx = await this.access.resolve(jwt);
    const { auditSource } = resolveClientSource(clientType);
    const { proposal, customerName } = await this.proposals.findVisible(
      ctx,
      id,
    );
    const now = new Date();
    if (proposal.status === AgentProposalStatus.REJECTED) {
      return toAgentProposalResponse(proposal, customerName, now);
    }
    await this.assertPending(proposal, now);

    const rejected = await withTransaction(this.connection, async (session) => {
      const claimed = await this.claim(
        proposal._id,
        AgentProposalStatus.REJECTED,
        ctx,
        now,
        { decisionReason: dto.reason ?? null },
        session,
      );
      if (!claimed) {
        const current = await this.currentOf(proposal._id, session);
        if (current.status === AgentProposalStatus.REJECTED) return current;
        throw this.conflictFor(current, now);
      }
      await this.audit.record(
        {
          entityType: CrmAuditEntityType.AGENT_PROPOSAL,
          entityId: claimed._id,
          customerId: String(claimed.customerId),
          action: CrmAuditAction.PROPOSAL_REJECTED,
          actor: { sub: String(ctx.actor.userId) },
          changes: [
            {
              field: 'status',
              from: AgentProposalStatus.PENDING,
              to: AgentProposalStatus.REJECTED,
            },
          ],
          reason: dto.reason ?? null,
          source: auditSource,
        },
        session,
      );
      return claimed;
    });
    return toAgentProposalResponse(rejected, customerName, now);
  }

  /**
   * Trạng thái hiện tại không còn xử lý được thì báo lỗi đúng loại. Đề xuất `PENDING` quá hạn được ghi `EXPIRED` ngay
   * lúc bị chạm tới (một ghi có điều kiện, không cần transaction) rồi báo 409 `AGENT_PROPOSAL_EXPIRED`.
   */
  private async assertPending(
    proposal: AgentProposalLean,
    now: Date,
  ): Promise<void> {
    const status = effectiveStatus(proposal, now);
    if (status === AgentProposalStatus.PENDING) return;
    if (status === AgentProposalStatus.EXPIRED) {
      if (proposal.status === AgentProposalStatus.PENDING) {
        await this.proposalModel
          .updateOne(
            {
              _id: proposal._id,
              status: AgentProposalStatus.PENDING,
              expiresAt: { $lte: now },
            },
            { $set: { status: AgentProposalStatus.EXPIRED } },
          )
          .exec();
      }
      throw proposalExpired();
    }
    throw proposalNotPending(status);
  }

  /** Giành quyền quyết định đề xuất: chỉ khi vẫn `PENDING` và còn hạn. Trả `null` nếu người khác đã giành trước. */
  private claim(
    proposalId: Types.ObjectId,
    to: AgentProposalStatus.CONFIRMED | AgentProposalStatus.REJECTED,
    ctx: AccessContext,
    now: Date,
    extra: Record<string, unknown>,
    session: ClientSession,
  ): Promise<AgentProposalLean | null> {
    return this.proposalModel
      .findOneAndUpdate(
        {
          _id: proposalId,
          status: AgentProposalStatus.PENDING,
          expiresAt: { $gt: now },
        },
        {
          $set: {
            status: to,
            decidedById: ctx.actor.userId,
            decidedByName: ctx.actor.displayName,
            decidedAt: new Date(),
            ...extra,
          },
        },
        { returnDocument: 'after', session },
      )
      .lean<AgentProposalLean>()
      .exec();
  }

  private async currentOf(
    proposalId: Types.ObjectId,
    session: ClientSession,
  ): Promise<AgentProposalLean> {
    const current = await this.proposalModel
      .findById(proposalId)
      .session(session)
      .lean<AgentProposalLean>()
      .exec();
    if (!current) throw proposalNotFound();
    return current;
  }

  private conflictFor(
    current: AgentProposalLean,
    now: Date,
  ): BusinessException {
    const status = effectiveStatus(current, now);
    return status === AgentProposalStatus.EXPIRED
      ? proposalExpired()
      : proposalNotPending(status);
  }

  /**
   * Áp thay đổi bằng service của route người dùng, cùng `session`. `auditExtra` ghi `proposalId` + tên AI vào dòng audit
   * của khách/lịch hẹn để người đọc lịch sử biết thay đổi này xuất phát từ đề xuất nào. Lỗi luật bị bọc `ExecutionFailure`.
   */
  private async execute(
    ctx: AccessContext,
    proposal: AgentProposalLean,
    auditSource: CrmAuditSource,
    session: ClientSession,
  ): Promise<AgentProposalResultRef> {
    const customerId = String(proposal.customerId);
    const auditExtra: CrmAuditChange[] = [
      { field: 'proposalId', from: null, to: String(proposal._id) },
      { field: 'proposedBy', from: null, to: proposal.proposedByName },
    ];
    try {
      switch (proposal.kind) {
        case AgentProposalKind.CUSTOMER_STATUS: {
          const payload = proposal.payload as {
            statusId?: string;
            statusCode?: string;
            version: number;
            reason?: string;
          };
          const targetId = await this.statusChange.resolveTargetId(
            payload,
            'payload.statusCode',
          );
          await this.statusChange.applyChange(
            ctx,
            customerId,
            targetId,
            {
              version: payload.version,
              reason: payload.reason ?? proposal.reason,
              auditExtra,
            },
            auditSource,
            session,
          );
          return {
            entityType: AgentProposalResultEntity.CUSTOMER,
            entityId: proposal.customerId,
          };
        }
        case AgentProposalKind.CUSTOMER_CRITERIA:
          await this.criteria.updateCriteriaInSession(
            ctx,
            customerId,
            proposal.payload as unknown as UpdateCriteriaDto,
            auditSource,
            session,
            auditExtra,
          );
          return {
            entityType: AgentProposalResultEntity.CUSTOMER,
            entityId: proposal.customerId,
          };
        case AgentProposalKind.APPOINTMENT: {
          const dto = {
            ...proposal.payload,
            customerId,
          } as unknown as CreateAppointmentDto;
          assertProjectInputConsistent(dto.projectId, dto.projectCode);
          // Người tạo lịch là NGƯỜI XÁC NHẬN (`ctx.actor`): chỉ họ hoặc Admin sửa/hủy lịch này về sau (FR-32).
          const { appointment } = await this.appointments.createInSession(
            ctx,
            toCreateAppointmentInput(dto, auditExtra),
            auditSource,
            session,
          );
          return {
            entityType: AgentProposalResultEntity.APPOINTMENT,
            entityId: appointment._id,
          };
        }
      }
    } catch (error) {
      if (
        error instanceof BusinessException &&
        FAILURE_STATUSES.includes(error.getStatus())
      ) {
        throw new ExecutionFailure(error);
      }
      throw error;
    }
  }

  /**
   * Đánh dấu `FAILED` (ghi có điều kiện `PENDING` nên không đè kết quả của người khác) + audit `PROPOSAL_FAILED`, ở transaction
   * riêng vì transaction thực thi đã hoàn tác. Lỗi ở bước này chỉ ghi log: người gọi vẫn nhận lỗi gốc của việc thực thi.
   */
  private async markFailed(
    ctx: AccessContext,
    proposal: AgentProposalLean,
    failure: BusinessException,
    auditSource: CrmAuditSource,
  ): Promise<void> {
    try {
      await withTransaction(this.connection, async (session) => {
        const failed = await this.proposalModel
          .findOneAndUpdate(
            { _id: proposal._id, status: AgentProposalStatus.PENDING },
            {
              $set: {
                status: AgentProposalStatus.FAILED,
                failureCode: String(failure.errorCode),
                failureMessage: failure.message.slice(
                  0,
                  FAILURE_MESSAGE_MAX_LENGTH,
                ),
                decidedById: ctx.actor.userId,
                decidedByName: ctx.actor.displayName,
                decidedAt: new Date(),
              },
            },
            { returnDocument: 'after', session },
          )
          .lean()
          .exec();
        if (!failed) return;
        await this.audit.record(
          {
            entityType: CrmAuditEntityType.AGENT_PROPOSAL,
            entityId: proposal._id,
            customerId: String(proposal.customerId),
            action: CrmAuditAction.PROPOSAL_FAILED,
            actor: { sub: String(ctx.actor.userId) },
            changes: [
              {
                field: 'status',
                from: AgentProposalStatus.PENDING,
                to: AgentProposalStatus.FAILED,
              },
              { field: 'failureCode', from: null, to: failure.errorCode },
            ],
            reason: failure.message.slice(0, FAILURE_MESSAGE_MAX_LENGTH),
            source: auditSource,
          },
          session,
        );
      });
    } catch (error) {
      this.logger.warn(
        `Không đánh dấu được đề xuất ${String(proposal._id)} là FAILED: ${(error as Error).message}`,
      );
    }
  }
}

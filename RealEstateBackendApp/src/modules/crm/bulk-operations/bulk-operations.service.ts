import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { CrmAuditSource } from '../audit-logs/crm-audit.constants';
import { planAddMembers } from '../care-teams/care-team.rules';
import { CareTeamService } from '../care-teams/care-team.service';
import { CrmRateLimitService } from '../common/security/crm-rate-limit.service';
import {
  AccessContext,
  CustomerAccessService,
} from '../customers/access/customer-access.service';
import { isAdminOrManager } from '../customers/access/customer-scope';
import {
  insufficientRole,
  resolveClientSource,
} from '../customers/customer.errors';
import { CustomerStatusChangeService } from '../customers/customer-status-change.service';
import { CustomerDeletionService } from '../customers/customer-deletion.service';
import { CustomerOwnerTeamService } from '../customers/customer-owner-team.service';
import { CustomerWorkflowService } from '../workflows/customer-workflow.service';
import { BulkTaggingService } from './bulk-tagging.service';
import {
  BulkOperationDto,
  BulkOperationPayloadDto,
  BulkOperationResponseDto,
  BulkOperationType,
} from './dtos/bulk-operation.dto';

const BULK_STATUS_REASON = 'Thao tác hàng loạt';

const oid = (id: string): Types.ObjectId => new Types.ObjectId(id);

const validationFailed = (message: string, details?: Record<string, unknown>) =>
  new BusinessException(
    ErrorCode.VALIDATION_FAILED,
    message,
    HttpStatus.BAD_REQUEST,
    details,
  );

/** Mã lỗi trả cho từng khách thất bại: lỗi nghiệp vụ giữ nguyên mã; lỗi không lường trước ẩn thành `INTERNAL_ERROR`. */
const toErrorCode = (error: unknown): string => {
  if (error instanceof BusinessException) return String(error.errorCode);
  if (error instanceof HttpException) {
    return error.getStatus() === Number(HttpStatus.FORBIDDEN)
      ? ErrorCode.INSUFFICIENT_ROLE
      : ErrorCode.VALIDATION_FAILED;
  }
  return ErrorCode.INTERNAL_ERROR;
};

/**
 * Thao tác hàng loạt (`POST /crm/customer-bulk-operations`, tài liệu 05 mục 2.3): ≤ 200 khách, xử lý đồng bộ,
 * MỖI KHÁCH MỘT transaction riêng (cùng audit) nên khách lỗi không kéo khách khác rollback; kết quả báo từng khách
 * thành công/thất bại. Khách ngoài phạm vi người gọi (hoặc không tồn tại/đã xóa) đều báo `CUSTOMER_NOT_FOUND`,
 * không lộ sự tồn tại. Mỗi khách đi qua đúng đường nghiệp vụ của thao tác đơn lẻ (cùng quy tắc, cùng audit).
 */
@Injectable()
export class BulkOperationsService {
  private readonly logger = new Logger(BulkOperationsService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly access: CustomerAccessService,
    private readonly statusChanges: CustomerStatusChangeService,
    private readonly careTeam: CareTeamService,
    private readonly tagging: BulkTaggingService,
    private readonly deletion: CustomerDeletionService,
    private readonly rateLimit: CrmRateLimitService,
    private readonly ownerTeam: CustomerOwnerTeamService,
    private readonly customerWorkflow: CustomerWorkflowService,
  ) {}

  async run(
    jwt: JwtPayload,
    dto: BulkOperationDto,
    clientType?: string,
  ): Promise<BulkOperationResponseDto> {
    await this.rateLimit.consume(jwt.sub, 'BULK_OPERATION');
    const ctx = await this.access.resolve(jwt);
    const { auditSource } = resolveClientSource(clientType);
    const apply = await this.buildApplier(ctx, dto, auditSource);

    const result: BulkOperationResponseDto = { succeeded: [], failed: [] };
    for (const customerId of dto.customerIds) {
      try {
        await withTransaction(this.connection, (session) =>
          apply(customerId, session),
        );
        result.succeeded.push(customerId);
      } catch (error) {
        const errorCode = toErrorCode(error);
        if (errorCode === (ErrorCode.INTERNAL_ERROR as string)) {
          this.logger.error(
            `Thao tác hàng loạt ${dto.type} lỗi với một khách: ${(error as Error).message}`,
          );
        }
        result.failed.push({ customerId, errorCode });
      }
    }
    return result;
  }

  /** Kiểm quyền + payload theo loại thao tác (400/403 cho cả lô) rồi trả hàm xử lý MỘT khách trong transaction. */
  private async buildApplier(
    ctx: AccessContext,
    dto: BulkOperationDto,
    source: CrmAuditSource,
  ): Promise<(customerId: string, session: ClientSession) => Promise<unknown>> {
    const { payload } = dto;
    switch (dto.type) {
      case BulkOperationType.CHANGE_STATUS: {
        if (!payload.statusId && !payload.statusCode) {
          throw validationFailed(
            'CHANGE_STATUS cần payload.statusCode hoặc payload.statusId',
            { field: 'payload.statusCode' },
          );
        }
        // FR-40: nhận `statusCode` (ưu tiên) hoặc `statusId` (cũ); có cả hai mà không cùng bản ghi thì 400 cho cả lô.
        const targetId = await this.statusChanges.resolveTargetId(
          payload,
          'payload.statusCode',
        );
        return (customerId, session) =>
          this.statusChanges.applyChange(
            ctx,
            customerId,
            targetId,
            { reason: BULK_STATUS_REASON },
            source,
            session,
          );
      }
      case BulkOperationType.ASSIGN:
        return this.buildAssign(ctx, payload, source);
      case BulkOperationType.DELETE:
        return this.buildDelete(ctx, payload, source);
      case BulkOperationType.ASSIGN_WORKFLOW:
        return this.buildAssignWorkflow(ctx, payload, source);
      case BulkOperationType.SET_AGENT_CARE:
        return this.buildSetAgentCare(ctx, payload, source);
      default:
        return this.buildTagging(ctx, dto, source);
    }
  }

  /** ADD_TAGS / REMOVE_TAGS: cần `payload.tagIds`; thẻ gắn thêm phải còn tồn tại (400 cho cả lô). */
  private async buildTagging(
    ctx: AccessContext,
    dto: BulkOperationDto,
    source: CrmAuditSource,
  ) {
    const tagIds = (dto.payload.tagIds ?? []).map(oid);
    if (tagIds.length === 0) {
      throw validationFailed(`${dto.type} cần payload.tagIds`, {
        field: 'payload.tagIds',
      });
    }
    const mode = dto.type === BulkOperationType.ADD_TAGS ? 'ADD' : 'REMOVE';
    await this.tagging.prepare(mode, tagIds);
    return (customerId: string, session: ClientSession) =>
      this.tagging.applyToCustomer(
        ctx,
        customerId,
        mode,
        tagIds,
        source,
        session,
      );
  }

  /**
   * DELETE: một `reason` chung (bắt buộc, 400 cho cả lô). Từng khách đi qua `CustomerDeletionService.applyDelete` nên
   * quyền được kiểm RIÊNG từng khách (ngoài phạm vi xem -> `CUSTOMER_NOT_FOUND`; không phải Admin hoặc người tạo
   * khách -> `INSUFFICIENT_ROLE`; FR-31, không điều kiện trạng thái "Bỏ"); một khách lỗi không làm hỏng khách khác.
   */
  private buildDelete(
    ctx: AccessContext,
    payload: BulkOperationPayloadDto,
    source: CrmAuditSource,
  ) {
    if (!payload.reason) {
      throw validationFailed('DELETE cần payload.reason', {
        field: 'payload.reason',
      });
    }
    const { reason } = payload;
    return (customerId: string, session: ClientSession) =>
      this.deletion.applyDelete(ctx, customerId, reason, source, session);
  }

  private buildAssign(
    ctx: AccessContext,
    payload: BulkOperationPayloadDto,
    source: CrmAuditSource,
  ) {
    // Nhân viên không được phân người chăm sóc hàng loạt (ma trận 4.2).
    if (!isAdminOrManager(ctx.actor)) throw insufficientRole();
    // PRIMARY đã khóa (FR-11): hàng loạt chỉ thêm MEMBER, không đặt/đổi PRIMARY.
    if (payload.primaryUserId) {
      throw validationFailed('ASSIGN không đặt phụ trách chính hàng loạt', {
        field: 'payload.primaryUserId',
      });
    }
    const memberIds = (payload.memberIds ?? []).map(oid);
    if (memberIds.length === 0) {
      throw validationFailed('ASSIGN cần payload.memberIds', {
        field: 'payload.memberIds',
      });
    }
    return (customerId: string, session: ClientSession) =>
      this.careTeam.applyInSession(
        ctx,
        customerId,
        {
          // FR-31: cổng ngoài (Quản trị/Quản lý) ở trên; RIÊNG TỪNG KHÁCH phải là chủ khách (Admin, người tạo, Quản lý
          // nhóm chủ). Khách không đủ quyền vào `failed[]` với `INSUFFICIENT_ROLE` (403), khách khác không bị ảnh hưởng.
          authorize: async (_careTeam, customer, session) => {
            if (
              !(await this.ownerTeam.hasOwnerRights(
                ctx.actor,
                customer,
                session,
              ))
            ) {
              throw insufficientRole();
            }
          },
          // Khách `careTeam` rỗng: `planAddMembers` báo `PRIMARY_REQUIRED` riêng khách đó (đặt PRIMARY lần đầu dùng POST members).
          plan: (current, now) =>
            planAddMembers(
              current,
              { userIds: memberIds },
              ctx.actor.userId,
              now,
              { skipExisting: true },
            ),
          source,
          origin: 'BULK_ADD',
        },
        session,
      );
  }

  /**
   * ASSIGN_WORKFLOW (W6): gán workflow của CHÍNH người thao tác và bật theo dõi. Workflow kiểm một lần cho cả lô
   * (không phải của mình/đã lưu trữ/chưa công bố thì lỗi cả lô). Quyền kiểm RIÊNG từng khách: ai không phải phụ
   * trách chính của khách đó thì khách đó vào `failed[]` với `NOT_PRIMARY_ASSIGNEE`, kể cả Quản trị và Quản lý.
   */
  private async buildAssignWorkflow(
    ctx: AccessContext,
    payload: BulkOperationPayloadDto,
    source: CrmAuditSource,
  ) {
    if (!payload.workflowId) {
      throw validationFailed('ASSIGN_WORKFLOW cần payload.workflowId', {
        field: 'payload.workflowId',
      });
    }
    const { workflowId } = payload;
    await this.customerWorkflow.assertOwnAssignableWorkflow(ctx, workflowId);
    return (customerId: string, session: ClientSession) =>
      this.applyAgentCare(
        ctx,
        customerId,
        { workflowId, enabled: true },
        source,
        session,
      );
  }

  /**
   * SET_AGENT_CARE (W6): bật/tắt theo dõi. Bật cho khách chưa có workflow thì khách đó báo `NO_WORKFLOW` (bỏ qua,
   * không tự chọn workflow thay người dùng). Tắt luôn được. Quyền phụ trách chính kiểm riêng từng khách.
   */
  private buildSetAgentCare(
    ctx: AccessContext,
    payload: BulkOperationPayloadDto,
    source: CrmAuditSource,
  ) {
    if (typeof payload.enabled !== 'boolean') {
      throw validationFailed('SET_AGENT_CARE cần payload.enabled', {
        field: 'payload.enabled',
      });
    }
    const isEnabled = payload.enabled;
    return (customerId: string, session: ClientSession) =>
      this.applyAgentCare(
        ctx,
        customerId,
        { enabled: isEnabled },
        source,
        session,
      );
  }

  /** Một khách: dịch mã lỗi của thao tác đơn lẻ sang mã báo cáo hàng loạt mà Admin App hiển thị như "bỏ qua". */
  private async applyAgentCare(
    ctx: AccessContext,
    customerId: string,
    input: { enabled: boolean; workflowId?: string },
    source: CrmAuditSource,
    session: ClientSession,
  ): Promise<void> {
    try {
      await this.customerWorkflow.applyAgentCareInSession(
        ctx,
        customerId,
        input,
        source,
        session,
      );
    } catch (error) {
      if (error instanceof BusinessException) {
        const skipCode = {
          [ErrorCode.AGENT_CARE_NOT_PRIMARY]: ErrorCode.NOT_PRIMARY_ASSIGNEE,
          [ErrorCode.WORKFLOW_REQUIRED]: ErrorCode.NO_WORKFLOW,
        }[String(error.errorCode)];
        if (skipCode) {
          throw new BusinessException(
            skipCode,
            error.message,
            error.getStatus(),
          );
        }
      }
      throw error;
    }
  }
}

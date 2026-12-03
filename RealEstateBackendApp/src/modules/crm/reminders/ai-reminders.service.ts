import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { UserStatus } from '../../../common/enums/user-status.enum';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { hasCrmRole } from '../../../common/utils/user-roles.util';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { User, UserDocument } from '../../users/schemas/user.schema';
import { invalidField } from '../appointments/appointment.rules';
import {
  CrmAuditAction,
  CrmAuditEntityType,
} from '../audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../audit-logs/crm-audit-log.service';
import { CrmRateLimitService } from '../common/security/crm-rate-limit.service';
import { CustomerAccessService } from '../customers/access/customer-access.service';
import { CustomerOwnerTeamService } from '../customers/customer-owner-team.service';
import {
  customerNotFound,
  insufficientRole,
} from '../customers/customer.errors';
import { CustomersRepository } from '../customers/customers.repository';
import {
  CreateReminderDto,
  ReminderResponseDto,
} from './dtos/create-reminder.dto';
import {
  AI_REMINDER_MAX_HORIZON_DAYS,
  AI_REMINDER_MAX_PENDING_PER_ASSIGNEE,
  AiReminderAssigneeRejectReason as Reject,
} from './reminder.constants';
import { RemindersWriterService } from './reminders-writer.service';

const DAY_MS = 24 * 60 * 60 * 1000;

const REJECT_MESSAGES: Record<Reject, string> = {
  [Reject.NOT_FOUND]: 'Không tìm thấy người nhận nhắc',
  [Reject.NOT_IN_CARE_TEAM]:
    'Người nhận không thuộc nhóm chăm sóc của khách (hoặc Quản lý nhóm chủ)',
  [Reject.NOT_ACTIVE]: 'Người nhận đã bị khóa hoặc đã xóa',
  [Reject.NOT_CRM_ROLE]: 'Người nhận không có vai trò CRM',
  [Reject.SERVICE_ACCOUNT]: 'Không thể nhắc tài khoản dịch vụ (AI)',
};

/**
 * Tạo nhắc việc cho nhân viên do trợ lý AI đề xuất (Giai đoạn 1: AI chỉ NHẮC nhân viên, không ghi nhật ký, không sửa
 * khách). Chỉ nhận JWT đổi từ Agent credential; việc gửi thật sự do `ReminderDispatchService` qua `NotificationDispatcher`
 * khi đến `remindAt`, không có đường gửi riêng ở đây.
 */
@Injectable()
export class AiRemindersService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly access: CustomerAccessService,
    private readonly customers: CustomersRepository,
    private readonly ownerTeam: CustomerOwnerTeamService,
    private readonly writer: RemindersWriterService,
    private readonly audit: CrmAuditLogService,
    private readonly rateLimit: CrmRateLimitService,
  ) {}

  /**
   * Gọi BÊN TRONG `runCrmIdempotent`: gửi lại cùng `Idempotency-Key` trả kết quả đã lưu mà không vào đây nữa, nên lượt
   * gửi lặp không tốn hạn mức và không tạo nhắc thứ hai.
   */
  async create(
    jwt: JwtPayload,
    dto: CreateReminderDto,
  ): Promise<ReminderResponseDto> {
    // Endpoint dành riêng cho AI; người dùng thường không có luồng này nên bị chặn thay vì nhận thêm một đường tạo nhắc.
    if (!jwt.agentCredentialId) throw insufficientRole();
    const ctx = await this.access.resolve(jwt);
    // Hạn mức theo credential (không theo user dịch vụ, vì nhiều credential có thể dùng chung một user).
    await this.rateLimit.consume(jwt.agentCredentialId, 'AI_REMINDER_CREATE');

    const now = new Date();
    const remindAt = this.parseRemindAt(dto.remindAt, now);
    const customerId = new Types.ObjectId(dto.customerId);
    const assigneeId = new Types.ObjectId(dto.assigneeUserId);

    const created = await withTransaction(this.connection, async (session) => {
      const customer = await this.customers.findOne(ctx.scope, dto.customerId, {
        session,
        projection: { fullName: 1, careTeam: 1, createdBy: 1, teamIds: 1 },
      });
      if (!customer) throw customerNotFound();

      await this.assertAssigneeEligible(customer, assigneeId, session);

      const pending = await this.writer.countPendingAi(
        customerId,
        assigneeId,
        session,
      );
      if (pending >= AI_REMINDER_MAX_PENDING_PER_ASSIGNEE) {
        throw new BusinessException(
          ErrorCode.AI_REMINDER_LIMIT_EXCEEDED,
          `AI đã có ${AI_REMINDER_MAX_PENDING_PER_ASSIGNEE} nhắc đang chờ gửi cho người này về khách này`,
          HttpStatus.CONFLICT,
          { limit: AI_REMINDER_MAX_PENDING_PER_ASSIGNEE },
        );
      }

      const reminder = await this.writer.createAiReminder(
        {
          customerId,
          assigneeId,
          message: dto.message,
          remindAt,
          createdById: ctx.actor.userId,
          createdByName: ctx.actor.displayName,
        },
        now,
        session,
      );
      await this.audit.record(
        {
          entityType: CrmAuditEntityType.REMINDER,
          entityId: reminder._id,
          customerId: dto.customerId,
          action: CrmAuditAction.REMINDER_CREATED,
          actor: { sub: String(ctx.actor.userId) },
          changes: [
            { field: 'assigneeUserId', from: null, to: dto.assigneeUserId },
            { field: 'remindAt', from: null, to: remindAt.toISOString() },
            { field: 'message', from: null, to: dto.message },
          ],
          reason: null,
          // Nguồn luôn là AI: endpoint chỉ nhận JWT của Agent credential, không suy từ header.
          source: 'AI',
        },
        session,
      );
      return reminder;
    });

    return {
      id: String(created._id),
      customerId: dto.customerId,
      assigneeUserId: dto.assigneeUserId,
      remindAt: remindAt.toISOString(),
      status: created.status,
      source: created.source,
      message: dto.message,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /** Giờ nhắc phải ở tương lai và trong tầm `AI_REMINDER_MAX_HORIZON_DAYS` ngày (chặn nhắc xa vô hạn). */
  private parseRemindAt(value: string, now: Date): Date {
    const remindAt = new Date(value);
    if (Number.isNaN(remindAt.getTime())) {
      throw invalidField('remindAt không hợp lệ', 'remindAt');
    }
    if (remindAt.getTime() <= now.getTime()) {
      throw invalidField('remindAt phải ở tương lai', 'remindAt');
    }
    const horizon = now.getTime() + AI_REMINDER_MAX_HORIZON_DAYS * DAY_MS;
    if (remindAt.getTime() > horizon) {
      throw invalidField(
        `remindAt không được quá ${AI_REMINDER_MAX_HORIZON_DAYS} ngày kể từ bây giờ`,
        'remindAt',
      );
    }
    return remindAt;
  }

  /**
   * Người nhận hợp lệ = tài khoản thật (không phải dịch vụ), ACTIVE, có vai trò CRM, và thuộc `careTeam` của khách hoặc là
   * Manager nhóm chủ. Cố ý KHÔNG nhận "người tạo khách" làm ngoại lệ như lịch hẹn, và Admin ngoài nhóm bị từ chối.
   * Tối đa vài truy vấn cố định (users; thêm teams/users của nhóm chủ chỉ khi người nhận ngoài `careTeam`), không vòng lặp.
   */
  private async assertAssigneeEligible(
    customer: {
      careTeam?: Array<{ userId: Types.ObjectId }>;
      createdBy?: Types.ObjectId | null;
      teamIds?: Types.ObjectId[];
    },
    assigneeId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const user = await this.userModel
      .findById(assigneeId)
      .select('roles status deletedAt isServiceAccount')
      .session(session)
      .lean()
      .exec();
    if (!user) throw this.reject(Reject.NOT_FOUND, assigneeId);
    if (user.isServiceAccount === true) {
      throw this.reject(Reject.SERVICE_ACCOUNT, assigneeId);
    }
    if (user.status !== UserStatus.ACTIVE || user.deletedAt) {
      throw this.reject(Reject.NOT_ACTIVE, assigneeId);
    }
    if (!hasCrmRole(user.roles ?? [])) {
      throw this.reject(Reject.NOT_CRM_ROLE, assigneeId);
    }
    const isInCareTeam = (customer.careTeam ?? []).some((member) =>
      member.userId.equals(assigneeId),
    );
    if (isInCareTeam) return;
    const { ownerManagers } = await this.ownerTeam.buildOwnerRefs(
      customer,
      session,
    );
    if (!ownerManagers.some((ref) => ref.userId === String(assigneeId))) {
      throw this.reject(Reject.NOT_IN_CARE_TEAM, assigneeId);
    }
  }

  private reject(reason: Reject, userId: Types.ObjectId): BusinessException {
    return new BusinessException(
      ErrorCode.USER_NOT_ASSIGNABLE,
      REJECT_MESSAGES[reason],
      HttpStatus.BAD_REQUEST,
      { userIds: [String(userId)], reason },
    );
  }
}

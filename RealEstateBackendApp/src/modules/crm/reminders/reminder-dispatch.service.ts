import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { UserStatus } from '../../../common/enums/user-status.enum';
import {
  formatVnDateTime,
  formatVnShortDateTime,
} from '../../../common/utils/timezone.util';
import { uniqueObjectIds } from '../../../common/utils/object-id.util';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import {
  NotificationPriority,
  NotificationType,
} from '../../notifications/notification.constants';
import {
  NotificationDispatcher,
  NotificationRequest,
} from '../../notifications/notification-dispatcher.service';
import { User, UserDocument } from '../../users/schemas/user.schema';
import {
  APPOINTMENT_TYPE_LABELS,
  AppointmentStatus,
} from '../appointments/appointment.constants';
import { getAssigneeIds } from '../appointments/appointment-assignee';
import {
  Appointment,
  AppointmentDocument,
} from '../appointments/schemas/appointment.schema';
import { CareLog, CareLogDocument } from '../care-logs/schemas/care-log.schema';
import { CustomerOwnerTeamService } from '../customers/customer-owner-team.service';
import { CustomersRepository } from '../customers/customers.repository';
import {
  CustomerWorkflowProgress,
  CustomerWorkflowProgressDocument,
} from '../workflows/schemas/customer-workflow-progress.schema';
import {
  buildNoticeTimeLabel,
  buildWorkflowNodeDeepLink,
} from '../workflows/workflow-notice';
import {
  PersonaField,
  PersonaFieldDocument,
} from '../persona/schemas/persona-field.schema';
import {
  REMINDER_BATCH_LIMIT,
  REMINDER_LOCK_TTL_MS,
  REMINDER_MAX_ATTEMPTS,
  ReminderStatus,
  ReminderType,
} from './reminder.constants';
import { Reminder, ReminderDocument } from './schemas/reminder.schema';

export interface DispatchResult {
  /** Nhắc việc đã nhận xử lý trong lượt này. */
  claimed: number;
  /** Đã ghi thông báo và đánh dấu SENT. */
  sent: number;
  /** Không còn hiệu lực (lịch đã dời/hủy/hoàn thành, khách bị xóa, không còn ai để nhắc...). */
  canceled: number;
  /** Lỗi tạm (thử lại ở nhịp sau) hoặc bỏ cuộc sau `REMINDER_MAX_ATTEMPTS` lần. */
  failed: number;
}

type ReminderLean = Reminder & { _id: Types.ObjectId };

/** Kết quả đánh giá một nhắc việc trong transaction. */
type Decision =
  | { action: 'SEND'; notifications: NotificationRequest[] }
  | { action: 'CANCEL' };

/** Nhắc việc không còn thuộc về lần nhận này (đã bị hủy/nhận lại): bỏ qua im lặng, không phải lỗi. */
class ClaimLostError extends Error {}

/**
 * `createdBy` và `teamIds` để `CustomerOwnerTeamService.buildOwnerRefs` dựng được người tạo khách và Manager nhóm chủ
 * (`teamIds` là dự phòng khách cũ thiếu `createdBy`) cho nhắc giờ hẹn (FR-33; Architecture 5.13.2 hàng 7).
 */
const CUSTOMER_PROJECTION =
  'fullName careTeam primaryAssigneeId lastCareLogAt createdAt createdBy teamIds';

type DispatchCustomer = {
  _id: Types.ObjectId;
  fullName: string;
  careTeam?: Array<{ userId: Types.ObjectId }>;
  primaryAssigneeId?: Types.ObjectId | null;
  lastCareLogAt?: Date | null;
  createdBy?: Types.ObjectId | null;
  teamIds?: Types.ObjectId[];
};

/**
 * Gửi nhắc việc đến hạn thành thông báo trong ứng dụng (tài liệu 04 mục 6.4). Đúng hạn và không trùng:
 * - NHẬN: `findOneAndUpdate` nguyên tử PENDING (đã đến `fireAt`) -> PROCESSING, nên nhiều instance/nhiều nhịp chồng nhau
 *   chỉ một bên nhận được một nhắc; nhắc kẹt ở PROCESSING quá `REMINDER_LOCK_TTL_MS` (instance chết) được nhận lại;
 * - GỬI: trong MỘT transaction, đọc lại lịch hẹn/nhật ký/khách (đã dời, hủy, xóa, gỡ khỏi nhóm?), ghi thông báo
 *   (`dedupeKey` duy nhất theo người nhận nên retry không nhân đôi) và chốt trạng thái có điều kiện theo lần nhận;
 *   hủy/dời lịch đồng thời ghi cùng document nhắc nên một bên xung đột và chạy lại thấy trạng thái mới;
 * - NGƯỜI NHẬN: nhắc việc kế tiếp, khách lâu chưa chăm, dịp đặc biệt gửi cho MỌI thành viên nhóm chăm sóc HIỆN TẠI có
 *   tài khoản `ACTIVE` (FR-19; QT8: người đã rời nhóm không nhận; FR-18: người bị khóa không nhận; không còn ai thì
 *   hủy), phụ trách chính nhận `HIGH`, thành viên khác `NORMAL`. Nhắc giờ hẹn (`APPOINTMENT_DUE`) chỉ gửi cho
 *   ĐÚNG những người được chọn làm người thực hiện (`assigneeIds`) mà còn nằm trong tập hợp lệ HIỆN TẠI của khách
 *   (thành viên `careTeam` `ACTIVE`, Manager `ACTIVE` nhóm chủ, người tạo khách `ACTIVE` có vai trò CRM; FR-33);
 *   thành viên `careTeam` không được chọn thì KHÔNG nhận; không còn ai thì hủy;
 * - LỖI: thử lại ở nhịp sau, tối đa `REMINDER_MAX_ATTEMPTS` lần rồi FAILED.
 * Trước khi M7 có push, "gửi" chỉ là ghi hộp thông báo (`pushStatus = SKIPPED`).
 */
@Injectable()
export class ReminderDispatchService {
  private readonly logger = new Logger(ReminderDispatchService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Reminder.name)
    private readonly reminderModel: Model<ReminderDocument>,
    @InjectModel(Appointment.name)
    private readonly appointmentModel: Model<AppointmentDocument>,
    @InjectModel(CareLog.name)
    private readonly careLogModel: Model<CareLogDocument>,
    @InjectModel(PersonaField.name)
    private readonly personaFieldModel: Model<PersonaFieldDocument>,
    private readonly customers: CustomersRepository,
    private readonly notifications: NotificationDispatcher,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly ownerTeam: CustomerOwnerTeamService,
    @InjectModel(CustomerWorkflowProgress.name)
    private readonly progressModel: Model<CustomerWorkflowProgressDocument>,
  ) {}

  async dispatchDue(now = new Date()): Promise<DispatchResult> {
    const result: DispatchResult = {
      claimed: 0,
      sent: 0,
      canceled: 0,
      failed: 0,
    };
    while (result.claimed < REMINDER_BATCH_LIMIT) {
      const reminder = await this.claimNext(now);
      if (!reminder) break;
      result.claimed += 1;
      const outcome = await this.process(reminder, now);
      result[outcome] += 1;
    }
    return result;
  }

  /** Nhận nguyên tử nhắc đến hạn sớm nhất (hoặc nhắc kẹt quá hạn khóa); `lockedAt` là dấu của lần nhận này. */
  private claimNext(now: Date): Promise<ReminderLean | null> {
    return this.reminderModel
      .findOneAndUpdate(
        {
          $or: [
            { status: ReminderStatus.PENDING, fireAt: { $lte: now } },
            {
              status: ReminderStatus.PROCESSING,
              lockedAt: { $lt: new Date(now.getTime() - REMINDER_LOCK_TTL_MS) },
            },
          ],
        },
        {
          $set: { status: ReminderStatus.PROCESSING, lockedAt: now },
          $inc: { attempts: 1 },
        },
        { sort: { fireAt: 1 }, returnDocument: 'after', timestamps: false },
      )
      .lean()
      .exec();
  }

  private async process(
    reminder: ReminderLean,
    now: Date,
  ): Promise<'sent' | 'canceled' | 'failed'> {
    try {
      return await withTransaction(this.connection, async (session) => {
        // Đọc lại nhắc trong transaction: còn đúng lần nhận này thì mới xử lý.
        const current = await this.reminderModel
          .findOne({
            _id: reminder._id,
            status: ReminderStatus.PROCESSING,
            lockedAt: reminder.lockedAt,
          })
          .session(session)
          .lean()
          .exec();
        if (!current) throw new ClaimLostError();

        const decision = await this.evaluate(current, now, session);
        const finished =
          decision.action === 'SEND'
            ? { status: ReminderStatus.SENT, sentAt: now, finishedAt: now }
            : { status: ReminderStatus.CANCELED, finishedAt: now };
        const marked = await this.reminderModel
          .updateOne(
            {
              _id: reminder._id,
              status: ReminderStatus.PROCESSING,
              lockedAt: reminder.lockedAt,
            },
            { $set: finished },
            { session, timestamps: false },
          )
          .exec();
        if (marked.matchedCount !== 1) throw new ClaimLostError();

        if (decision.action === 'CANCEL') return 'canceled' as const;
        await this.notifications.dispatch(decision.notifications, session);
        return 'sent' as const;
      });
    } catch (error) {
      if (error instanceof ClaimLostError) return 'canceled';
      return this.handleFailure(reminder, error as Error, now);
    }
  }

  /** Lỗi tạm: nhả về PENDING để nhịp sau thử lại; quá số lần cho phép thì FAILED (kết thúc, chờ TTL dọn). */
  private async handleFailure(
    reminder: ReminderLean,
    error: Error,
    now: Date,
  ): Promise<'failed'> {
    const isExhausted = reminder.attempts >= REMINDER_MAX_ATTEMPTS;
    this.logger.error(
      `Gửi nhắc việc ${String(reminder._id)} (${reminder.type}) lần ${reminder.attempts} thất bại${isExhausted ? ', bỏ cuộc' : ''}: ${error.message}`,
    );
    await this.reminderModel
      .updateOne(
        {
          _id: reminder._id,
          status: ReminderStatus.PROCESSING,
          lockedAt: reminder.lockedAt,
        },
        {
          $set: isExhausted
            ? { status: ReminderStatus.FAILED, finishedAt: now }
            : { status: ReminderStatus.PENDING, lockedAt: null },
        },
        { timestamps: false },
      )
      .exec()
      .catch(() => undefined);
    return 'failed';
  }

  /** Quyết định gửi hay hủy, dựng thông báo cho đúng người nhận hiện tại. Chỉ đọc (trong transaction). */
  private async evaluate(
    reminder: ReminderLean,
    now: Date,
    session: ClientSession,
  ): Promise<Decision> {
    const rawCustomer = (await this.customers.findForSystemJobById(
      reminder.customerId,
      CUSTOMER_PROJECTION,
      session,
    )) as DispatchCustomer | null;
    if (!rawCustomer) return { action: 'CANCEL' };
    // FR-18/19: người bị khóa/xóa không nằm trong tập người nhận; lọc từ đầu để "không còn ai để nhắc" thì hủy
    // (không đánh dấu SENT khi Dispatcher sẽ loại hết người nhận).
    const customer = await this.withActiveCareTeam(rawCustomer, session);

    switch (reminder.type) {
      case ReminderType.APPOINTMENT:
        return this.evaluateAppointment(reminder, customer, now, session);
      case ReminderType.FOLLOW_UP:
        return this.evaluateFollowUp(reminder, customer, session);
      case ReminderType.OCCASION:
        return this.evaluateOccasion(reminder, customer, session);
      case ReminderType.STALE_CUSTOMER:
        return this.evaluateStale(reminder, customer);
      case ReminderType.CUSTOM:
        return this.evaluateCustom(reminder, customer, session);
      case ReminderType.WORKFLOW_NOTICE:
        return this.evaluateWorkflowNotice(reminder, customer, session);
    }
  }

  /**
   * Bản sao khách mà `careTeam` chỉ còn thành viên có tài khoản `ACTIVE` và chưa xóa. Một truy vấn `users` theo lô
   * (không N+1), chỉ chạy khi nhóm không rỗng. `primaryAssigneeId` giữ nguyên (PRIMARY bị khóa vẫn là PRIMARY trên
   * bản ghi, FR-18) nhưng vì không còn trong `careTeam` nên `buildDecision` không chọn người đó làm người nhận.
   */
  private async withActiveCareTeam(
    customer: DispatchCustomer,
    session: ClientSession,
  ): Promise<DispatchCustomer> {
    const members = customer.careTeam ?? [];
    if (members.length === 0) return customer;
    const rows = await this.userModel
      .find({
        _id: { $in: members.map((member) => member.userId) },
        status: UserStatus.ACTIVE,
        deletedAt: null,
      })
      .select('_id')
      .session(session)
      .lean()
      .exec();
    const activeIds = new Set(rows.map((row) => String(row._id)));
    return {
      ...customer,
      careTeam: members.filter((member) =>
        activeIds.has(String(member.userId)),
      ),
    };
  }

  private async evaluateAppointment(
    reminder: ReminderLean,
    customer: DispatchCustomer,
    now: Date,
    session: ClientSession,
  ): Promise<Decision> {
    const appointment = await this.appointmentModel
      .findOne({
        _id: reminder.refId,
        deletedAt: null,
        status: AppointmentStatus.SCHEDULED,
      })
      .session(session)
      .lean()
      .exec();
    // Lịch đã dời (giờ khác mốc mà nhắc này nói tới), đã bắt đầu, hủy, hoàn thành hay xóa => nhắc này vô nghĩa.
    if (
      !appointment ||
      !reminder.dueAt ||
      appointment.startAt.getTime() !== reminder.dueAt.getTime() ||
      appointment.startAt.getTime() <= now.getTime()
    ) {
      return { action: 'CANCEL' };
    }
    // FR-33: người nhận = người thực hiện (còn trong tập hợp lệ HIỆN TẠI), không phải cả `careTeam`.
    const recipientIds = await this.resolveAppointmentRecipients(
      customer,
      getAssigneeIds(appointment),
      session,
    );
    return this.buildDecision(
      reminder,
      customer,
      {
        type: NotificationType.APPOINTMENT_DUE,
        title: 'Sắp đến giờ hẹn',
        body: `${APPOINTMENT_TYPE_LABELS[appointment.type]} với khách ${customer.fullName} lúc ${formatVnDateTime(appointment.startAt)}`,
        appointmentId: appointment._id,
        // Chỉ `APPOINTMENT_DUE` thuộc `PUSH_CATALOG` nên chỉ loại này có push; giờ hẹn dạng `HH:mm dd/MM`.
        vars: {
          appointmentTypeLabel: APPOINTMENT_TYPE_LABELS[appointment.type],
          customerName: customer.fullName,
          appointmentTimeLabel: formatVnShortDateTime(appointment.startAt),
        },
      },
      recipientIds,
    );
  }

  /**
   * Người nhận nhắc giờ hẹn (FR-33): các `assigneeIds` của lịch giao với tập hợp lệ HIỆN TẠI của khách, tính lúc gửi:
   * thành viên `careTeam` (`customer.careTeam` đã lọc `ACTIVE`, chưa xóa ở `withActiveCareTeam`), hoặc Manager `ACTIVE`
   * của nhóm chủ, hoặc người tạo khách `ACTIVE` có vai trò CRM (hai nhóm sau lấy từ `CustomerOwnerTeamService`, MỘT
   * hàm dựng ứng viên dùng chung với `resolveAssignees` và trường `ownerManagers`/`creator`, không viết lại luật).
   * Người đã bị gỡ khỏi tập, bị khóa hoặc xóa thì không nhận dù còn tên trong `assigneeIds` (FR-18, FR-19). Chỉ đọc thêm
   * `users`/`teams` khi có người thực hiện nằm ngoài `careTeam`. Trả mảng rỗng khi không còn ai (nơi gọi hủy nhắc).
   */
  private async resolveAppointmentRecipients(
    customer: DispatchCustomer,
    assigneeIds: Types.ObjectId[],
    session: ClientSession,
  ): Promise<Types.ObjectId[]> {
    const wanted = uniqueObjectIds(assigneeIds);
    if (wanted.length === 0) return [];
    const inCareTeam = new Set(
      (customer.careTeam ?? []).map((member) => String(member.userId)),
    );
    if (wanted.every((id) => inCareTeam.has(String(id)))) return wanted;

    const { ownerManagers, creator } = await this.ownerTeam.buildOwnerRefs(
      customer,
      session,
    );
    const eligible = new Set(inCareTeam);
    for (const ref of [...ownerManagers, ...(creator ? [creator] : [])]) {
      eligible.add(ref.userId);
    }
    return wanted.filter((id) => eligible.has(String(id)));
  }

  private async evaluateFollowUp(
    reminder: ReminderLean,
    customer: DispatchCustomer,
    session: ClientSession,
  ): Promise<Decision> {
    const log = await this.careLogModel
      .findOne({ _id: reminder.refId, deletedAt: null })
      .session(session)
      .lean()
      .exec();
    // Chỉ nhắc khi đây vẫn là nhật ký MỚI NHẤT của khách (có nhật ký mới hơn = đã chăm sóc xong), hạn chưa đổi,
    // và chưa có lịch hẹn đi kèm.
    if (
      !log?.nextAction?.dueAt ||
      !reminder.dueAt ||
      log.nextAction.dueAt.getTime() !== reminder.dueAt.getTime() ||
      log.nextAction.appointmentId ||
      !customer.lastCareLogAt ||
      log.occurredAt.getTime() !== customer.lastCareLogAt.getTime()
    ) {
      return { action: 'CANCEL' };
    }
    return this.buildDecision(reminder, customer, {
      type: NotificationType.FOLLOW_UP_DUE,
      title: 'Đến hạn chăm sóc tiếp theo',
      body: `Đến hạn chăm sóc tiếp theo với khách ${customer.fullName}`,
    });
  }

  private async evaluateOccasion(
    reminder: ReminderLean,
    customer: DispatchCustomer,
    session: ClientSession,
  ): Promise<Decision> {
    const payload = reminder.payload;
    const field = payload?.fieldKey
      ? await this.personaFieldModel
          .findOne({ key: payload.fieldKey })
          .select('label occasionLabel')
          .session(session)
          .lean()
          .exec()
      : null;
    const label = (
      field?.occasionLabel ??
      field?.label ??
      'Dịp đặc biệt'
    ).toLowerCase();
    const when =
      payload?.leadDays === 0
        ? 'Hôm nay'
        : payload?.leadDays === 1
          ? 'Ngày mai'
          : `${payload?.leadDays ?? ''} ngày nữa`.trim();
    return this.buildDecision(reminder, customer, {
      type: NotificationType.CUSTOMER_OCCASION,
      title: 'Dịp đặc biệt của khách',
      body: `${when} là ${label} của khách ${customer.fullName}`,
    });
  }

  private evaluateStale(
    reminder: ReminderLean,
    customer: DispatchCustomer,
  ): Decision {
    return this.buildDecision(reminder, customer, {
      type: NotificationType.STALE_CUSTOMER,
      title: 'Khách lâu chưa chăm sóc',
      body: `Khách ${customer.fullName} đã lâu chưa được chăm sóc`,
    });
  }

  /**
   * Nhắc việc tự do do trợ lý AI tạo (`ReminderType.CUSTOM`): gửi cho ĐÚNG người được chỉ định, nhưng chỉ khi lúc gửi
   * người đó vẫn còn trong tập người chăm sóc HIỆN TẠI (thành viên `careTeam` ACTIVE hoặc Manager ACTIVE nhóm chủ;
   * QT8/FR-18/FR-19). Khác `APPOINTMENT_DUE`, KHÔNG nhận người tạo khách làm ngoại lệ vì luật tạo nhắc không cho.
   * Dùng lại `FOLLOW_UP_DUE` (loại đã có nhãn trong Admin App) nên không thêm loại thông báo mới; nguồn AI hiện ở
   * tiêu đề + nội dung (tên tài khoản AI chép lúc tạo). Vẫn đi qua `NotificationDispatcher`, không có đường gửi riêng.
   */
  private async evaluateCustom(
    reminder: ReminderLean,
    customer: DispatchCustomer,
    session: ClientSession,
  ): Promise<Decision> {
    if (!reminder.assigneeId || !reminder.message) {
      return { action: 'CANCEL' };
    }
    const isInCareTeam = (customer.careTeam ?? []).some((member) =>
      member.userId.equals(reminder.assigneeId),
    );
    if (!isInCareTeam) {
      const { ownerManagers } = await this.ownerTeam.buildOwnerRefs(
        customer,
        session,
      );
      const isOwnerManager = ownerManagers.some(
        (ref) => ref.userId === String(reminder.assigneeId),
      );
      if (!isOwnerManager) return { action: 'CANCEL' };
    }
    const author = reminder.createdByName ?? 'Trợ lý AI';
    return this.buildDecision(
      reminder,
      customer,
      {
        type: NotificationType.FOLLOW_UP_DUE,
        title: 'Trợ lý AI nhắc việc',
        body: `${author} nhắc về khách ${customer.fullName}: ${reminder.message}`,
      },
      [reminder.assigneeId],
    );
  }

  /**
   * Thông báo workflow hẹn giờ (`WORKFLOW_NOTICE`): gửi cho cả nhóm chăm sóc HIỆN TẠI đúng giờ nhắn khách. Chỉ gửi khi
   * tiến độ đã ghi nhận bước này vẫn còn mở; khách đã tắt theo dõi, đổi workflow/bản hay đổi phụ trách chính thì tiến độ
   * đã đóng, nội dung hẹn giờ không còn đúng nên hủy. Nội dung cần nhắn chỉ nằm ở hộp thông báo, không vào push.
   */
  private async evaluateWorkflowNotice(
    reminder: ReminderLean,
    customer: DispatchCustomer,
    session: ClientSession,
  ): Promise<Decision> {
    if (!reminder.workflow || !reminder.message || !reminder.refId) {
      return { action: 'CANCEL' };
    }
    const isStillOpen = await this.progressModel
      .exists({
        _id: reminder.refId,
        customerId: reminder.customerId,
        endedAt: null,
      })
      .session(session);
    if (!isStillOpen) return { action: 'CANCEL' };
    const { nodeCode, version } = reminder.workflow;
    const noticeTime = reminder.dueAt ?? reminder.fireAt;
    return this.buildDecision(reminder, customer, {
      type: NotificationType.WORKFLOW_NOTICE,
      title: 'Đến lượt chăm khách theo workflow',
      body: `Nhắn khách ${customer.fullName} lúc ${formatVnDateTime(noticeTime)}: ${reminder.message}`,
      vars: {
        customerName: customer.fullName,
        noticeTimeLabel: buildNoticeTimeLabel(noticeTime),
      },
      workflow: {
        customerName: customer.fullName,
        nodeCode,
        version,
        scheduledAt: noticeTime,
        text: reminder.message,
      },
    });
  }

  /**
   * Người nhận mặc định = MỌI thành viên `careTeam` còn ACTIVE (đã lọc ở `withActiveCareTeam`; FR-19: PRIMARY lẫn
   * MEMBER đều nhận, không phụ thuộc người ghi nhật ký; người đã rời nhóm không nhận); dùng cho `FOLLOW_UP`,
   * `OCCASION`, `STALE_CUSTOMER`. `recipientIds` (chỉ `APPOINTMENT_DUE`, FR-33) thay danh sách đó bằng đúng người thực
   * hiện còn trong tập hợp lệ. Không còn ai thì hủy (không có người để nhắc). Phụ trách chính nhận `HIGH`, còn lại
   * `NORMAL`.
   */
  private buildDecision(
    reminder: ReminderLean,
    customer: DispatchCustomer,
    content: {
      type: NotificationType;
      title: string;
      body: string;
      appointmentId?: Types.ObjectId;
      vars?: NotificationRequest['vars'];
      workflow?: NotificationRequest['data']['workflow'];
    },
    recipientIds?: readonly Types.ObjectId[],
  ): Decision {
    // Khử trùng theo id phòng careTeam có bản ghi lặp.
    const wanted = new Map<string, Types.ObjectId>();
    const source =
      recipientIds ?? (customer.careTeam ?? []).map((member) => member.userId);
    for (const userId of source) {
      wanted.set(String(userId), userId);
    }
    if (wanted.size === 0) return { action: 'CANCEL' };
    const primaryId = customer.primaryAssigneeId ?? null;

    const deepLink = content.appointmentId
      ? `/crm/customers/${String(customer._id)}?appointmentId=${String(content.appointmentId)}`
      : content.workflow
        ? buildWorkflowNodeDeepLink(
            String(customer._id),
            content.workflow.nodeCode,
            content.workflow.version,
          )
        : `/crm/customers/${String(customer._id)}`;
    return {
      action: 'SEND',
      notifications: [...wanted.values()].map((userId) => ({
        type: content.type,
        recipientIds: [userId],
        inApp: {
          title: content.title,
          body: content.body,
          priority:
            primaryId && userId.equals(primaryId)
              ? NotificationPriority.HIGH
              : NotificationPriority.NORMAL,
        },
        ...(content.vars && { vars: content.vars }),
        data: {
          customerId: customer._id,
          ...(content.appointmentId && {
            appointmentId: content.appointmentId,
          }),
          ...(content.workflow && { workflow: content.workflow }),
          deepLink,
        },
        dedupeKey: reminder.dedupeKey,
      })),
    };
  }
}

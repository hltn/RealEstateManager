/** Loại nhắc việc (tài liệu 04 mục 3.5 `reminders`). */
export enum ReminderType {
  APPOINTMENT = 'APPOINTMENT',
  FOLLOW_UP = 'FOLLOW_UP',
  OCCASION = 'OCCASION',
  STALE_CUSTOMER = 'STALE_CUSTOMER',
  /** Nhắc việc tự do do trợ lý AI tạo cho một nhân viên (Giai đoạn 1: AI chỉ nhắc nhân viên). */
  CUSTOM = 'CUSTOM',
  /** Thông báo workflow CSKH hẹn giờ (W7): AI nhắc cả nhóm chăm sóc nhắn khách đúng `scheduledAt`. */
  WORKFLOW_NOTICE = 'WORKFLOW_NOTICE',
}

/** Nguồn tạo nhắc việc: hệ thống tự lập (mặc định, mọi nhắc cũ) hoặc trợ lý AI qua Agent credential. */
export enum ReminderSource {
  SYSTEM = 'SYSTEM',
  AI = 'AI',
}

export enum ReminderStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  SENT = 'SENT',
  CANCELED = 'CANCELED',
  FAILED = 'FAILED',
}

/** Bản ghi nhắc việc đã kết thúc (SENT/CANCELED/FAILED) tự xóa sau 90 ngày (dữ liệu kỹ thuật/tạm). */
export const REMINDER_TTL_SECONDS = 90 * 24 * 60 * 60;
/** Nhắc việc đang ở PROCESSING quá lâu (instance chết giữa chừng) thì được nhận lại. */
export const REMINDER_LOCK_TTL_MS = 5 * 60 * 1000;
/** Quá số lần xử lý lỗi này thì bỏ cuộc (FAILED) thay vì thử mãi. */
export const REMINDER_MAX_ATTEMPTS = 5;
/** Trần số nhắc việc xử lý mỗi nhịp 1 phút (phần còn lại để nhịp sau). */
export const REMINDER_BATCH_LIMIT = 500;

/** Độ dài tối đa nội dung nhắc do AI tạo (văn bản thuần, hiển thị nguyên văn trong thông báo). */
export const AI_REMINDER_MESSAGE_MAX_LENGTH = 300;
/** Chỉ cho hẹn nhắc trong tối đa chừng này ngày tới (chặn AI xếp nhắc xa vô hạn). */
export const AI_REMINDER_MAX_HORIZON_DAYS = 90;
/** Trần số nhắc AI đang chờ (PENDING/PROCESSING) cho cùng một người nhận về cùng một khách. */
export const AI_REMINDER_MAX_PENDING_PER_ASSIGNEE = 3;

/** Lý do người nhận không hợp lệ (đi vào `details.reason` của `USER_NOT_ASSIGNABLE`). */
export enum AiReminderAssigneeRejectReason {
  NOT_FOUND = 'NOT_FOUND',
  NOT_IN_CARE_TEAM = 'NOT_IN_CARE_TEAM',
  NOT_ACTIVE = 'NOT_ACTIVE',
  NOT_CRM_ROLE = 'NOT_CRM_ROLE',
}

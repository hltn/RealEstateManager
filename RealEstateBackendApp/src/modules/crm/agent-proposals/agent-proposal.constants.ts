/** Loại thay đổi AI được phép ĐỀ XUẤT (MCP Giai đoạn 3). Mỗi loại ánh xạ đúng một DTO của route người dùng hiện có. */
export enum AgentProposalKind {
  /** Đổi tình trạng khách (payload = `ChangeStatusDto`). */
  CUSTOMER_STATUS = 'CUSTOMER_STATUS',
  /** Cập nhật 1-4 tiêu chí của khách (payload = `UpdateCriteriaDto`). */
  CUSTOMER_CRITERIA = 'CUSTOMER_CRITERIA',
  /** Tạo lịch hẹn cho khách (payload = `CreateAppointmentDto` không có `customerId`: lấy từ đề xuất). */
  APPOINTMENT = 'APPOINTMENT',
}

/**
 * Vòng đời đề xuất: `PENDING` -> `CONFIRMED` | `REJECTED` | `EXPIRED` | `FAILED`. Trạng thái cuối không đổi nữa.
 * `EXPIRED` được suy ra khi đọc (xem `effectiveStatus`) và chỉ ghi xuống DB khi có người xác nhận/từ chối chạm tới.
 */
export enum AgentProposalStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
  FAILED = 'FAILED',
}

/** Loại thực thể mà đề xuất đã tạo/sửa khi được xác nhận (`resultRef`). */
export enum AgentProposalResultEntity {
  CUSTOMER = 'CUSTOMER',
  APPOINTMENT = 'APPOINTMENT',
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Đề xuất không được xử lý trong chừng này thời gian thì hết hạn (đủ dài cho cuối tuần, đủ ngắn để không cũ). */
export const AGENT_PROPOSAL_TTL_MS = 7 * DAY_MS;
/** Trần số đề xuất ĐANG CHỜ cho cùng một (khách, loại): chặn AI dồn hàng đợi của nhân viên. */
export const AGENT_PROPOSAL_MAX_PENDING_PER_KIND = 3;
/** Lý do của AI (hiển thị nguyên văn cho nhân viên) và lý do của người quyết định. */
export const AGENT_PROPOSAL_REASON_MAX_LENGTH = 500;
/** Đề xuất tự xóa sau chừng này giây (dữ liệu kỹ thuật; dấu vết lâu dài nằm ở `crm_audit_logs`). */
export const AGENT_PROPOSAL_RETENTION_SECONDS = 180 * 24 * 60 * 60;
/** Mô tả ngắn một dòng của đề xuất, sinh ở backend để màn hình không phải tự dịch payload. */
export const AGENT_PROPOSAL_SUMMARY_MAX_LENGTH = 300;

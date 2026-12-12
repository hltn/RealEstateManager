/** Nhãn tiếng Việt dùng chung cho các màn workflow (cây, danh sách chữ, panel chi tiết, màn khách). */
import type { EffectiveMode, NodeKind, ProgressEndedReason, VisitedDelivery, VisitedKind } from './types';

export const NODE_KIND_LABELS: Record<NodeKind, string> = {
  TASK: 'Việc',
  CALL: 'Cuộc gọi',
  DECISION: 'Rẽ nhánh',
  GOAL: 'Mục tiêu',
  END: 'Kết thúc',
  REST: 'Nghỉ / chờ',
  MEETING: 'Cuộc gặp',
};

export const VISITED_KIND_LABELS: Record<VisitedKind, string> = {
  REMINDER: 'Nhắc việc',
  CARE_MESSAGE: 'Tin chăm sóc',
  APPOINTMENT: 'Lịch hẹn',
};

export const VISITED_DELIVERY_LABELS: Record<VisitedDelivery, string> = {
  NOTIFIED: 'Đã nhắc nhân viên',
  SENT_BY_AGENT: 'Agent đã gửi',
  NONE: 'Không gửi',
};

export const PROGRESS_ENDED_REASON_LABELS: Record<ProgressEndedReason, string> = {
  REPLACED: 'Đã chuyển sang bản/workflow khác',
  DISABLED: 'Đã tắt theo dõi',
  PRIMARY_CHANGED: 'Đổi người chăm sóc chính',
};

/** Trạng thái của một nút so với tiến độ của khách (chỉ có khi có tiến độ). */
export type NodeStatus = 'CURRENT' | 'NEXT' | 'VISITED' | 'IDLE';

export const NODE_STATUS_LABELS: Record<NodeStatus, string> = {
  CURRENT: 'Đang ở đây',
  NEXT: 'Bước kế tiếp',
  VISITED: 'Đã đi qua',
  IDLE: 'Chưa tới',
};

/** Chế độ chạy hiệu lực: v1 luôn NOTIFY vì chưa có kênh gửi thật (Zalo) nên agent chỉ nhắc nhân viên. */
export const EFFECTIVE_MODE_LABELS: Record<EffectiveMode, string> = {
  NOTIFY: 'NOTIFY: agent nhắc nhân viên, không nhắn khách',
  AUTO: 'AUTO: agent tự nhắn khách',
};

/** Lý do khách bị bỏ qua trong thao tác hàng loạt (hiện ở báo cáo từng khách). */
export const BULK_SKIP_REASON_LABELS: Record<string, string> = {
  NOT_PRIMARY_ASSIGNEE: 'bạn không phải người chăm chính',
  NO_WORKFLOW: 'khách chưa có workflow',
  CUSTOMER_NOT_FOUND: 'không tìm thấy khách hoặc ngoài phạm vi của bạn',
};

/** Mã lỗi lạ (backend thêm sau) vẫn đọc được thay vì để trống. */
export const describeBulkSkipReason = (reason: string): string => BULK_SKIP_REASON_LABELS[reason] ?? `không thực hiện được (${reason})`;

/** Rút gọn tên dài cho chỗ chật (chip trong bảng/thẻ); tên đầy đủ vẫn nằm ở `title`. */
export const shortenWorkflowName = (name: string, maxLength = 18): string => (name.length > maxLength ? `${name.slice(0, maxLength - 1).trimEnd()}…` : name);

/** Lý do đặt cạnh phần bị khóa của người không phải phụ trách chính: nói rõ vì sao và agent nào đang (không) chăm khách. */
export const NOT_PRIMARY_EXPLANATION = 'Chỉ người chăm chính của khách mới bật/đổi workflow; agent của bạn không chăm khách này.';

/** Số khách tối đa mỗi lần gán workflow / bật tắt watch hàng loạt (giới hạn của backend `POST /crm/customer-bulk-operations`). */
export const MAX_BULK_SIZE = 200;

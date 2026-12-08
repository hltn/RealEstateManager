/** Nhãn tiếng Việt dùng chung cho các màn workflow (cây, danh sách chữ, panel chi tiết, màn khách). */
import type { NodeKind, ProgressEndedReason, VisitedDelivery, VisitedKind } from './types';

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

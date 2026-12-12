/**
 * Hộp thông báo trong app (05 §2.10): nhãn loại thông báo và quy đổi `deepLink` của backend sang route của Web Admin.
 * Hàm thuần. Nội dung thông báo không chứa SĐT/CCCD (backend đảm bảo); KHÔNG ghi log nội dung ở client.
 */

import { buildCustomerWorkflowPath } from '@crm/workflows/links';
import type { WorkflowNoticeInfo } from '@crm/types/crm';

export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  CUSTOMER_ASSIGNED: 'Được phân khách',
  APPOINTMENT_DUE: 'Lịch hẹn',
  FOLLOW_UP_DUE: 'Việc cần làm',
  CARE_LOG_ADDED: 'Nhật ký mới',
  STALE_CUSTOMER: 'Khách lâu chưa chăm sóc',
  CUSTOMER_OCCASION: 'Dịp đặc biệt',
  WORKFLOW_NOTICE: 'Agent nhắc nhắn khách',
  // Backend có thêm loại này (agent đặt lịch hẹn gặp ở nút MEETING); deepLink của backend trỏ tới đúng nút trên sơ đồ nên đi qua nhánh CUSTOMER_WORKFLOW_PATH.
  AGENT_APPOINTMENT_CREATED: 'Agent tạo lịch hẹn',
  CARE_TEAM_JOIN_REQUESTED: 'Đề nghị tham gia',
  CARE_TEAM_JOIN_RESOLVED: 'Kết quả đề nghị',
  IMPORT_COMPLETED: 'Nhập file xong',
  EXPORT_READY: 'File xuất sẵn sàng',
  SECURITY_ALERT: 'Cảnh báo bảo mật',
};

export const getNotificationTypeLabel = (type: string): string => NOTIFICATION_TYPE_LABELS[type] ?? 'Thông báo';

/**
 * Loại thông báo của luồng xin tham gia nhóm đã bị gỡ (v1.0.5): chỉ để đọc lại lịch sử.
 * CỐ Ý ẩn liên kết của CẢ HAI loại (REQUESTED lẫn RESOLVED): luồng đã bỏ nên không còn màn/hành động nào để mở, kể cả khi `customerId` còn hợp lệ.
 * Đừng "sửa" cho RESOLVED điều hướng sang hồ sơ khách.
 */
const LEGACY_JOIN_TYPES: ReadonlySet<string> = new Set(['CARE_TEAM_JOIN_REQUESTED', 'CARE_TEAM_JOIN_RESOLVED']);

const CUSTOMER_PATH = /^\/crm\/customers\/([A-Za-z0-9]+)\/?$/;
// Cho phép dấu gạch ngang vì dữ liệu mẫu của prototype dùng mã kiểu CUST-020 (backend thật dùng ObjectId, vẫn khớp).
const CUSTOMER_WORKFLOW_PATH = /^\/crm\/customers\/([A-Za-z0-9-]+)\/workflow\/?$/;

/**
 * `deepLink` của backend -> đường dẫn Web Admin (hoặc null nếu không có màn tương ứng):
 * - `/crm/customers/:id` -> giữ nguyên; `/crm/appointments...` -> màn lịch hẹn.
 * - v1.0.5: backend đã bỏ luồng xin tham gia nhóm; thông báo cũ (`CARE_TEAM_JOIN_*`) vẫn hiện nhãn + nội dung nhưng KHÔNG có liên kết/nút (luôn null).
 * - `/crm/audit-logs...` (cảnh báo bảo mật) -> chưa có màn ở Web Admin: không điều hướng.
 */
export const resolveNotificationPath = (notification: { type?: string; deepLink: string; customerId?: string; appointmentId?: string; workflowNotice?: Pick<WorkflowNoticeInfo, 'nodeCode' | 'version'> }): string | null => {
  if (notification.type !== undefined && LEGACY_JOIN_TYPES.has(notification.type)) return null;
  // Nhắc theo workflow: mở thẳng nút của khách (kèm phiên bản để link cũ vẫn đúng khi workflow có bản mới).
  if (notification.type === 'WORKFLOW_NOTICE' && notification.workflowNotice && notification.customerId) {
    return buildCustomerWorkflowPath(notification.customerId, notification.workflowNotice.nodeCode, notification.workflowNotice.version);
  }
  const [link, query] = notification.deepLink.split('?');
  if (CUSTOMER_WORKFLOW_PATH.test(link)) return query ? `${link}?${query}` : link;
  if (CUSTOMER_PATH.test(link)) return link;
  if (link.startsWith('/crm/appointments')) return '/crm/appointments';
  if (notification.customerId && link.startsWith('/crm/')) return `/crm/customers/${notification.customerId}`;
  if (notification.appointmentId) return '/crm/appointments';
  return null;
};

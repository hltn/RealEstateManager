/**
 * Phần thuần của thông báo `WORKFLOW_NOTICE` (W7), dùng chung cho lúc gửi ngay (`WorkflowStepsService`) và lúc gửi hẹn
 * giờ (`ReminderDispatchService`) để hai đường ra cùng một nhãn giờ và cùng một đường dẫn.
 */
import { formatVnShortDateTime } from '../../../common/utils/timezone.util';

/**
 * Nhãn giờ nhắn khách dùng cho biến push `noticeTimeLabel`: "lúc 09:00 ngày 12/12", hoặc "ngay bây giờ" khi nhắn ngay.
 * Chỉ chứa giờ, không chứa nội dung tin nhắn (nội dung là văn bản tự do của AI nên không được vào push).
 */
export const buildNoticeTimeLabel = (scheduledAt: Date | null): string => {
  if (!scheduledAt) return 'ngay bây giờ';
  const [time, day] = formatVnShortDateTime(scheduledAt).split(' ');
  return `lúc ${time} ngày ${day}`;
};

/**
 * Đường dẫn sâu tới nút trong màn workflow của khách. Chỉ ghép từ id và mã nút đã được backend kiểm (mã nút khớp
 * `NODE_CODE_PATTERN`), không lấy từ đầu vào người dùng chưa kiểm.
 */
export const buildWorkflowNodeDeepLink = (
  customerId: string,
  nodeCode: string,
  version: number,
): string =>
  `/crm/customers/${customerId}/workflow?node=${encodeURIComponent(nodeCode)}&version=${String(version)}`;

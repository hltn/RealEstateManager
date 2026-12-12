/**
 * Thông báo `WORKFLOW_NOTICE` (spec 03 mục 3.7): agent nhắc nhân viên nhắn khách theo workflow. Hàm thuần để chuông và màn Thông báo dùng chung.
 * `scheduledAt` là GIỜ NHẮN KHÁCH, không phải giờ lịch hẹn gặp khách; backend BỎ TRỐNG khi agent báo nhắn ngay (khác prototype luôn có giờ),
 * nên mọi hàm ở đây coi "không có giờ" là "đến giờ nhắn" thay vì in "Lúc  ngày ".
 */
import { formatVnDate, toVnTime } from '@crm/lib/dateTime';
import type { WorkflowNoticeInfo } from '@crm/workflows/types';

/** DUE = đã đến giờ nhắn (nhắc ngay); FUTURE = hẹn giờ, sẽ nhắc lúc `scheduledAt`. */
export type WorkflowNoticeTiming = 'DUE' | 'FUTURE';

/** Chỉ cần `scheduledAt`; khai báo qua Partial của cả thông báo để ai truyền nguyên `workflowNotice` cũng hợp lệ. */
type NoticeTime = Partial<WorkflowNoticeInfo>;

export const getWorkflowNoticeTiming = (notice: NoticeTime, now: Date = new Date()): WorkflowNoticeTiming =>
  notice.scheduledAt && Date.parse(notice.scheduledAt) > now.getTime() ? 'FUTURE' : 'DUE';

/** "09:00 ngày 12/12" (giờ Việt Nam, không năm: thông báo luôn trong tầm vài ngày). Chuỗi rỗng khi không có giờ hợp lệ. */
export const formatWorkflowNoticeWhen = (scheduledAt: string | undefined): string => {
  if (!scheduledAt) return '';
  const date = formatVnDate(scheduledAt).slice(0, 5);
  return date ? `${toVnTime(scheduledAt)} ngày ${date}` : '';
};

/** Dòng chính: "Lúc 09:00 ngày 12/12 nhắn khách Phan Thu Hà" (có hẹn giờ) hoặc "Nhắn khách Phan Thu Hà" (nhắn ngay). Nội dung cần nhắn hiện riêng ở dòng dưới. */
export const formatWorkflowNoticeHeadline = (notice: NoticeTime & Pick<WorkflowNoticeInfo, 'customerName'>): string => {
  const when = formatWorkflowNoticeWhen(notice.scheduledAt);
  return when ? `Lúc ${when} nhắn khách ${notice.customerName}` : `Nhắn khách ${notice.customerName}`;
};

/** Nhãn trạng thái thời gian: "Đến giờ nhắn" hoặc "Sẽ nhắc lúc 09:00 ngày 12/12". */
export const formatWorkflowNoticeTimingLabel = (notice: NoticeTime, now: Date = new Date()): string =>
  getWorkflowNoticeTiming(notice, now) === 'FUTURE' ? `Sẽ nhắc lúc ${formatWorkflowNoticeWhen(notice.scheduledAt)}` : 'Đến giờ nhắn';

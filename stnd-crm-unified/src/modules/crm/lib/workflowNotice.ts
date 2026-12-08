/**
 * Thông báo `WORKFLOW_NOTICE` (spec 03 mục 3.7): agent nhắc nhân viên nhắn khách theo workflow. Hàm thuần để chuông và màn Thông báo dùng chung.
 * `scheduledAt` là GIỜ NHẮN KHÁCH, không phải giờ lịch hẹn gặp khách.
 */
import { formatVnDate, toVnTime } from '@crm/lib/dateTime';
import type { WorkflowNoticeInfo } from '@crm/types/crm';

/** DUE = đã đến giờ nhắn (nhắc ngay); FUTURE = hẹn giờ, sẽ nhắc lúc `scheduledAt`. */
export type WorkflowNoticeTiming = 'DUE' | 'FUTURE';

export const getWorkflowNoticeTiming = (notice: Pick<WorkflowNoticeInfo, 'scheduledAt'>, now: Date = new Date()): WorkflowNoticeTiming =>
  Date.parse(notice.scheduledAt) > now.getTime() ? 'FUTURE' : 'DUE';

/** "09:00 ngày 12/12" (giờ Việt Nam, không năm: thông báo luôn trong tầm vài ngày). */
export const formatWorkflowNoticeWhen = (scheduledAt: string): string => {
  const date = formatVnDate(scheduledAt).slice(0, 5);
  return date ? `${toVnTime(scheduledAt)} ngày ${date}` : '';
};

/** Dòng chính: "Lúc 09:00 ngày 12/12 nhắn khách Phan Thu Hà". Nội dung cần nhắn hiện riêng ở dòng dưới. */
export const formatWorkflowNoticeHeadline = (notice: Pick<WorkflowNoticeInfo, 'scheduledAt' | 'customerName'>): string =>
  `Lúc ${formatWorkflowNoticeWhen(notice.scheduledAt)} nhắn khách ${notice.customerName}`;

/** Nhãn trạng thái thời gian: "Đến giờ nhắn" hoặc "Sẽ nhắc lúc 09:00 ngày 12/12". */
export const formatWorkflowNoticeTimingLabel = (notice: Pick<WorkflowNoticeInfo, 'scheduledAt'>, now: Date = new Date()): string =>
  getWorkflowNoticeTiming(notice, now) === 'FUTURE' ? `Sẽ nhắc lúc ${formatWorkflowNoticeWhen(notice.scheduledAt)}` : 'Đến giờ nhắn';

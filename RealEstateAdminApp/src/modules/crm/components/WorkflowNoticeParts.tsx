/**
 * Phần hiển thị chung của thông báo `WORKFLOW_NOTICE` (chuông ở header và màn Thông báo): nhãn loại + mã nút + trạng thái giờ nhắn,
 * dòng "Lúc 09:00 ngày 12/12 nhắn khách <tên>", nội dung cần nhắn và nút sao chép. Nút sao chép đứng NGOÀI nút mở thông báo của hàng
 * (không lồng nút trong nút).
 */
import { Check, Clock, Copy, MessageSquareText } from 'lucide-react';
import { useCopyToClipboard } from '@crm/hooks/useCopyToClipboard';
import { formatVnRelative } from '@crm/lib/dateTime';
import { getNotificationTypeLabel } from '@crm/lib/notifications';
import { formatWorkflowNoticeHeadline, formatWorkflowNoticeTimingLabel, getWorkflowNoticeTiming } from '@crm/lib/workflowNotice';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS } from '@crm/lib/uiClasses';
import type { NotificationItem } from '@crm/api';
import type { WorkflowNoticeInfo } from '@crm/workflows/types';

/** Thông báo workflow có đủ cấu trúc để hiện kiểu riêng; thiếu `workflowNotice` (dữ liệu cũ) rơi về hiển thị thường theo `title/body`. */
export const hasWorkflowNotice = (item: NotificationItem): item is NotificationItem & { workflowNotice: WorkflowNoticeInfo } =>
  item.type === 'WORKFLOW_NOTICE' && item.workflowNotice !== undefined;

/** Icon tròn riêng của loại thông báo (tông tím, khác các loại còn lại). */
export const WorkflowNoticeIcon = ({ size = 36 }: { size?: number }) => (
  <span aria-hidden="true" style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center rounded-full ${CHIP_TONE_CLASS.purple}`}>
    <MessageSquareText size={Math.round(size / 2)} />
  </span>
);

interface BodyProps {
  item: NotificationItem & { workflowNotice: WorkflowNoticeInfo };
  /** Gọn cho chuông: nội dung tối đa 2 dòng. */
  isCompact?: boolean;
}

export const WorkflowNoticeBody = ({ item, isCompact = false }: BodyProps) => {
  const notice = item.workflowNotice;
  const isFuture = getWorkflowNoticeTiming(notice) === 'FUTURE';
  return (
    <span className="min-w-0 flex-1 space-y-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.purple}`}>{getNotificationTypeLabel(item.type)}</span>
        <span data-testid="workflow-notice-node" className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.brand}`} title="Nút của workflow">
          Nút {notice.nodeCode}
        </span>
        <span data-testid="workflow-notice-timing" className={`${CHIP_SMALL_CLASS} inline-flex items-center gap-1 ${isFuture ? CHIP_TONE_CLASS.warning : CHIP_TONE_CLASS.success}`}>
          <Clock size={11} aria-hidden="true" />
          {formatWorkflowNoticeTimingLabel(notice)}
        </span>
      </span>
      <span className={`block text-theme-sm text-gray-800 dark:text-white/90 ${item.isRead ? '' : 'font-semibold'}`}>{formatWorkflowNoticeHeadline(notice)}</span>
      <span
        data-testid="workflow-notice-text"
        className={`block whitespace-pre-line rounded-lg border-l-2 border-theme-purple-500/40 bg-gray-50 px-2.5 py-1.5 text-theme-xs text-gray-600 dark:bg-white/[0.04] dark:text-gray-400 ${isCompact ? 'line-clamp-2' : ''}`}
      >
        {notice.text}
      </span>
      <time dateTime={item.createdAt} className="block text-theme-xs text-gray-500 dark:text-gray-400">
        {formatVnRelative(item.createdAt)}
      </time>
    </span>
  );
};

/** Nút sao chép nội dung cần nhắn khách. */
export const WorkflowNoticeCopyButton = ({ text, className = '' }: { text: string; className?: string }) => {
  const { isCopied, copy } = useCopyToClipboard();
  return (
    <button
      type="button"
      data-testid="workflow-notice-copy"
      aria-label="Sao chép nội dung cần nhắn"
      title={isCopied ? 'Đã sao chép' : 'Sao chép nội dung cần nhắn'}
      onClick={() => void copy(text)}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-white/5 ${className}`}
    >
      {isCopied ? <Check size={16} aria-hidden="true" className="text-success-600" /> : <Copy size={16} aria-hidden="true" />}
    </button>
  );
};

/**
 * Lịch sử các bước của một tiến độ (mới nhất trước): giờ đi qua, loại, giờ hẹn gửi, nội dung và token nào đã ghi.
 * Bấm mã nút để chọn nút đó trên sơ đồ.
 */
import { formatVnDateTime } from '@crm/lib/dateTime';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS, INSET_CLASS, MUTED_TEXT_CLASS } from '@crm/lib/uiClasses';
import { findNode } from '@crm/workflows/engine';
import type { CareWorkflowVersion, CustomerWorkflowProgress } from '@crm/workflows/types';
import { VISITED_DELIVERY_LABELS, VISITED_KIND_LABELS } from '@crm/workflows/workflowLabels';

interface StepHistoryProps {
  progress: CustomerWorkflowProgress;
  /** `null` khi không có đồ thị của bản này: vẫn liệt kê bước nhưng không tra được tên nút. */
  version: CareWorkflowVersion | null;
  selectedNode: string | null;
  onSelectNode: (code: string) => void;
}

export const StepHistory = ({ progress, version, selectedNode, onSelectNode }: StepHistoryProps) => {
  const entries = [...progress.visited].reverse();
  if (entries.length === 0) return <p className={MUTED_TEXT_CLASS}>Agent chưa đi bước nào trong tiến độ này.</p>;
  return (
    <ol aria-label="Lịch sử các bước" className="space-y-2">
      {entries.map((entry, index) => {
        const node = version ? findNode(version, entry.nodeCode) : undefined;
        const isSelected = entry.nodeCode === selectedNode;
        return (
          <li key={`${entry.nodeCode}-${entry.at}-${index}`} className={`${INSET_CLASS} space-y-1.5 p-3 ${isSelected ? 'ring-2 ring-brand-500/40' : ''}`}>
            <div className="flex flex-wrap items-center gap-1.5 text-theme-xs text-gray-500 dark:text-gray-400">
              <span>{formatVnDateTime(entry.at)}</span>
              <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.brand}`}>{VISITED_KIND_LABELS[entry.kind]}</span>
              <span className={`${CHIP_SMALL_CLASS} ${entry.delivery === 'SENT_BY_AGENT' ? CHIP_TONE_CLASS.purple : CHIP_TONE_CLASS.gray}`}>{VISITED_DELIVERY_LABELS[entry.delivery]}</span>
            </div>
            <button type="button" onClick={() => onSelectNode(entry.nodeCode)} aria-label={`Xem nút ${entry.nodeCode} trên sơ đồ`} className="text-left text-theme-sm font-medium text-gray-800 hover:text-brand-600 dark:text-white/90 dark:hover:text-brand-400">
              <span className="font-mono text-theme-xs text-gray-500 dark:text-gray-400">{entry.nodeCode}</span> {node?.title}
            </button>
            {entry.scheduledAt && <p className="text-theme-xs text-gray-500 dark:text-gray-400">Hẹn gửi lúc {formatVnDateTime(entry.scheduledAt)}</p>}
            {entry.text && <p className="whitespace-pre-line text-theme-sm text-gray-600 dark:text-gray-300">{entry.text}</p>}
            {entry.tokenName && <p className="text-theme-xs text-gray-500 dark:text-gray-400">Token ghi: {entry.tokenName}</p>}
          </li>
        );
      })}
    </ol>
  );
};

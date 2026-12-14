import { Suspense, lazy, useState } from 'react';
import { BUTTON_OUTLINE_CLASS, BUTTON_PRIMARY_CLASS, CARD_CLASS, CARD_TITLE_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, MUTED_TEXT_CLASS } from '@crm/lib/uiClasses';
import { formatVnDateTime } from '@crm/lib/dateTime';
import { useWorkflow } from '@crm/api';
import { WorkflowNodeDetail } from '@crm/workflows/WorkflowNodeDetail';

// Sơ đồ (React Flow + dagre) khá nặng và chỉ cần khi mở xem trước, nên tách chunk riêng: màn danh sách tải nhanh.
const WorkflowTree = lazy(() => import('@crm/workflows/WorkflowTree').then((module) => ({ default: module.WorkflowTree })));

interface Props {
  workflowId: string;
  /** Tên file vừa tải lên (chỉ có khi xem ngay sau khi tải). */
  fileName?: string | null;
  isBusy: boolean;
  onPublish: () => void;
  onClose: () => void;
}

type View = 'preview' | 'current';

const TreeSkeleton = () => <div aria-busy="true" aria-label="Đang tải sơ đồ" className="h-[420px] animate-pulse rounded-xl bg-gray-200 dark:bg-gray-800" />;

/**
 * Xem trước chỉ-đọc của workflow: sơ đồ, chi tiết nút, cảnh báo, danh sách các bản. Backend chỉ trả ĐỦ nút/cạnh cho hai bản
 * (bản xem trước chờ công bố và bản đang dùng), nên chỉ hai bản này chọn để vẽ; các bản cũ hơn xuất hiện ở danh sách bản (tóm tắt).
 */
export const WorkflowPreviewPanel = ({ workflowId, fileName, isBusy, onPublish, onClose }: Props) => {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const { data: detail } = useWorkflow(workflowId);

  if (!detail) return <div aria-busy="true" aria-label="Đang tải xem trước" className="h-40 animate-pulse rounded-2xl bg-gray-200 dark:bg-gray-800" />;

  const { preview, current } = detail;
  // Mặc định xem bản nháp đang chờ (việc người dùng cần quyết), không có thì bản đang dùng. Lựa chọn của người dùng bị bỏ nếu bản đó biến mất (vừa công bố).
  const chosen = (view === 'current' && current) || (view === 'preview' && preview) || preview || current;
  if (!chosen) return null;
  const isDraft = chosen.status === 'DRAFT';

  return (
    <section className={`${CARD_CLASS} space-y-4 p-4 sm:p-5`} aria-labelledby="wf-preview-title" data-testid="wf-preview">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="wf-preview-title" className={CARD_TITLE_CLASS}>
            Xem trước: {detail.workflow.name}
          </h2>
          <p className={`${MUTED_TEXT_CLASS} mt-0.5`}>
            Phiên bản {chosen.version} · {chosen.nodes.length} nút · {chosen.edges.length} cạnh{fileName ? ` · ${fileName}` : ''}
          </p>
          <span className={`${CHIP_SMALL_CLASS} ${isDraft ? CHIP_TONE_CLASS.warning : CHIP_TONE_CLASS.success} mt-1.5`}>{isDraft ? 'Bản nháp, chưa công bố' : 'Đã công bố, bất biến'}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {preview && current && (
            <select
              aria-label="Chọn phiên bản"
              value={chosen.status === 'DRAFT' ? 'preview' : 'current'}
              onChange={(event) => {
                setSelectedNode(null);
                setView(event.target.value as View);
              }}
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-theme-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
            >
              <option value="preview">v{preview.version} (nháp)</option>
              <option value="current">v{current.version} (đang dùng)</option>
            </select>
          )}
          {isDraft && (
            <button type="button" className={BUTTON_PRIMARY_CLASS} disabled={isBusy} onClick={onPublish}>
              Công bố
            </button>
          )}
          <button type="button" className={BUTTON_OUTLINE_CLASS} onClick={onClose}>
            Đóng xem trước
          </button>
        </div>
      </div>

      {chosen.warnings.length > 0 && (
        <div className="rounded-xl bg-warning-50 p-3 dark:bg-warning-500/10" data-testid="wf-warnings">
          <h3 className="text-theme-sm font-semibold text-warning-700 dark:text-warning-500">{chosen.warnings.length} cảnh báo (không chặn công bố)</h3>
          <ul className="mt-1.5 space-y-1">
            {chosen.warnings.map((warning, index) => (
              <li key={`${warning.path}-${index}`} className="text-theme-sm text-warning-700 dark:text-warning-500">
                <code className="mr-1.5 font-mono text-theme-xs">{warning.path || 'cả file'}</code>
                {warning.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Suspense fallback={<TreeSkeleton />}>
          <WorkflowTree version={chosen} selectedNode={selectedNode} onSelectNode={setSelectedNode} readOnly className="h-[480px]" />
        </Suspense>
        <WorkflowNodeDetail version={chosen} nodeCode={selectedNode} onSelectNode={setSelectedNode} onClose={() => setSelectedNode(null)} className="max-h-[480px] overflow-y-auto" />
      </div>

      <div data-testid="wf-versions">
        <h3 className="text-theme-sm font-semibold text-gray-800 dark:text-white/90">Các phiên bản ({detail.versions.length})</h3>
        <ul className="mt-1.5 divide-y divide-gray-100 dark:divide-gray-800">
          {detail.versions.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-theme-sm text-gray-700 dark:text-gray-300" data-testid="wf-version-row">
              <span className="font-semibold">v{item.version}</span>
              <span className={`${CHIP_SMALL_CLASS} ${item.status === 'DRAFT' ? CHIP_TONE_CLASS.warning : CHIP_TONE_CLASS.success}`}>{item.status === 'DRAFT' ? 'Nháp' : 'Đã công bố'}</span>
              <span className={MUTED_TEXT_CLASS}>
                {item.nodeCount} nút · {item.edgeCount} cạnh{item.warningCount > 0 ? ` · ${item.warningCount} cảnh báo` : ''} · {item.source.fileName}
              </span>
              <span className={MUTED_TEXT_CLASS}>{item.publishedAt ? `công bố ${formatVnDateTime(item.publishedAt)}` : `tải lên ${formatVnDateTime(item.createdAt)}`}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
};

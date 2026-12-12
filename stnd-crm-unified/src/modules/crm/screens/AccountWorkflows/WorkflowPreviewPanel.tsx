import { Suspense, lazy, useState } from 'react';
import { BUTTON_OUTLINE_CLASS, BUTTON_PRIMARY_CLASS, CARD_CLASS, CARD_TITLE_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, MUTED_TEXT_CLASS } from '@crm/lib/uiClasses';
import { useWorkflow, useWorkflowVersion } from '@crm/api/workflows';
import { WorkflowNodeDetail } from '@crm/workflows/WorkflowNodeDetail';

// Sơ đồ (React Flow + dagre) khá nặng và chỉ cần khi mở xem trước, nên tách chunk riêng: màn danh sách tải nhanh.
const WorkflowTree = lazy(() => import('@crm/workflows/WorkflowTree').then((module) => ({ default: module.WorkflowTree })));

interface Props {
  workflowId: string;
  version: number;
  /** Tên file vừa tải lên (chỉ có khi xem ngay sau khi tải). */
  fileName?: string | null;
  isBusy: boolean;
  onSelectVersion: (version: number) => void;
  onPublish: () => void;
  onClose: () => void;
}

const TreeSkeleton = () => <div aria-busy="true" aria-label="Đang tải sơ đồ" className="h-[420px] animate-pulse rounded-xl bg-gray-200 dark:bg-gray-800" />;

/** Xem trước chỉ-đọc của một bản workflow (nháp hoặc đã công bố): sơ đồ, chi tiết nút, cảnh báo. Không có chỗ sửa nút. */
export const WorkflowPreviewPanel = ({ workflowId, version, fileName, isBusy, onSelectVersion, onPublish, onClose }: Props) => {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const detail = useWorkflow(workflowId).data;
  const data = useWorkflowVersion(workflowId, version).data;

  if (!detail || !data) return null;
  const isDraft = data.status === 'DRAFT';
  const sorted = [...detail.versions].sort((a, b) => b.version - a.version);

  return (
    <section className={`${CARD_CLASS} space-y-4 p-4 sm:p-5`} aria-labelledby="wf-preview-title" data-testid="wf-preview">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="wf-preview-title" className={CARD_TITLE_CLASS}>
            Xem trước: {detail.workflow.name}
          </h2>
          <p className={`${MUTED_TEXT_CLASS} mt-0.5`}>
            Phiên bản {version} · {data.nodes.length} nút · {data.edges.length} cạnh{fileName ? ` · ${fileName}` : ''}
          </p>
          <span className={`${CHIP_SMALL_CLASS} ${isDraft ? CHIP_TONE_CLASS.warning : CHIP_TONE_CLASS.success} mt-1.5`}>
            {isDraft ? 'Bản nháp, chưa công bố' : 'Đã công bố, bất biến'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sorted.length > 1 && (
            <select
              aria-label="Chọn phiên bản"
              value={version}
              onChange={(event) => onSelectVersion(Number(event.target.value))}
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-theme-sm dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
            >
              {sorted.map((item) => (
                <option key={item.version} value={item.version}>
                  v{item.version} {item.status === 'DRAFT' ? '(nháp)' : ''}
                </option>
              ))}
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

      {data.warnings.length > 0 && (
        <div className="rounded-xl bg-warning-50 p-3 dark:bg-warning-500/10" data-testid="wf-warnings">
          <h3 className="text-theme-sm font-semibold text-warning-700 dark:text-warning-500">{data.warnings.length} cảnh báo (không chặn công bố)</h3>
          <ul className="mt-1.5 space-y-1">
            {data.warnings.map((warning, index) => (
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
          <WorkflowTree version={data} selectedNode={selectedNode} onSelectNode={setSelectedNode} readOnly className="h-[480px]" />
        </Suspense>
        <WorkflowNodeDetail version={data} nodeCode={selectedNode} onSelectNode={setSelectedNode} onClose={() => setSelectedNode(null)} className="max-h-[480px] overflow-y-auto" />
      </div>
    </section>
  );
};

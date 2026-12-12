/**
 * Chế độ xem dạng danh sách chữ của workflow (cùng props với `WorkflowTree`).
 *
 * Vì sao có: cây đồ thị với vài chục nút trở lên khó đọc trên màn hình nhỏ và không thân thiện với trình đọc màn hình;
 * danh sách này cho cùng thông tin theo thứ tự đọc (duyệt từ nút bắt đầu), gom theo giai đoạn, mỗi nút kèm các nhánh đi ra.
 */
import { useEffect, useMemo, useRef } from 'react';
import { findNode, outgoingEdges } from './engine';
import { buildNodeStates, orderNodesForReading, type WorkflowViewProps } from './treeState';
import type { WorkflowNode } from './types';
import { NODE_KIND_LABELS, NODE_STATUS_LABELS, type NodeStatus } from './workflowLabels';

const STATUS_PILL: Record<NodeStatus, string> = {
  CURRENT: 'bg-brand-500 text-white',
  NEXT: 'border border-dashed border-brand-400 text-brand-600 dark:text-brand-300',
  VISITED: 'bg-success-50 text-success-600 dark:bg-success-500/15 dark:text-success-500',
  IDLE: '',
};

const NO_STAGE = 'Chưa chia giai đoạn';

export const WorkflowTextList = ({ version, progress, selectedNode, onSelectNode, readOnly }: WorkflowViewProps) => {
  const states = useMemo(() => buildNodeStates(version, progress), [version, progress]);
  const groups = useMemo(() => {
    // Giữ thứ tự giai đoạn theo lần xuất hiện đầu tiên trong thứ tự đọc.
    const byStage = new Map<string, WorkflowNode[]>();
    orderNodesForReading(version).forEach((node) => {
      const stage = node.stage ?? NO_STAGE;
      byStage.set(stage, [...(byStage.get(stage) ?? []), node]);
    });
    return [...byStage.entries()];
  }, [version]);
  const hasProgress = Boolean(progress);
  const selectedRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    // Tìm nút ở thanh công cụ rồi nhảy tới đây: cuộn nút được chọn vào vùng nhìn (jsdom không có scrollIntoView nên kiểm tra trước).
    selectedRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedNode]);

  return (
    <div className="space-y-5" data-testid="wf-text-list">
      {readOnly ? <p className="text-theme-xs text-gray-500 dark:text-gray-400">Chỉ xem</p> : null}
      {groups.map(([stage, nodes]) => (
        <section key={stage} aria-label={stage}>
          <h3 className="mb-2 text-theme-sm font-semibold text-gray-700 dark:text-gray-200">{stage}</h3>
          <ul className="space-y-2">
            {nodes.map((node) => {
              const state = states.get(node.code);
              const status = state?.status ?? 'IDLE';
              const isSelected = selectedNode === node.code;
              const edges = outgoingEdges(version, node.code);
              return (
                <li
                  key={node.code}
                  ref={isSelected ? selectedRef : undefined}
                  data-status={status}
                  className={`rounded-lg border p-3 ${isSelected ? 'border-gray-900 ring-1 ring-gray-900 dark:border-white dark:ring-white' : 'border-gray-200 dark:border-gray-800'} ${
                    node.kind === 'MEETING' ? 'border-l-4 border-l-warning-500' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(node.code)}
                    aria-pressed={isSelected}
                    className="flex w-full flex-wrap items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                  >
                    <span className="text-theme-sm font-medium text-gray-800 dark:text-white/90">{node.title}</span>
                    <span className="font-mono text-theme-xs text-gray-400">{node.code}</span>
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600 dark:bg-gray-800 dark:text-gray-300">{NODE_KIND_LABELS[node.kind]}</span>
                    {node.code === version.startNode ? <span className="rounded bg-gray-900 px-1.5 py-0.5 text-[11px] text-white dark:bg-white dark:text-gray-900">Bắt đầu</span> : null}
                    {hasProgress && status !== 'IDLE' ? (
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${STATUS_PILL[status]}`}>
                        {NODE_STATUS_LABELS[status]}
                        {(state?.visitCount ?? 0) > 1 ? ` ×${state?.visitCount}` : ''}
                      </span>
                    ) : null}
                  </button>
                  {edges.length > 0 ? (
                    <ul className="mt-2 space-y-1 border-t border-gray-100 pt-2 dark:border-gray-800" aria-label={`Nhánh đi ra từ ${node.title}`}>
                      {edges.map((edge, index) => {
                        const target = findNode(version, edge.to);
                        return (
                          <li key={`${edge.to}-${index}`} className="flex flex-wrap items-baseline gap-x-1.5 text-theme-xs text-gray-600 dark:text-gray-300">
                            <span aria-hidden="true">→</span>
                            <span>{edge.label}</span>
                            {edge.condition?.code ? <span className="font-mono text-gray-400">({edge.condition.code})</span> : null}
                            <span aria-hidden="true">→</span>
                            <button type="button" onClick={() => onSelectNode(edge.to)} className="text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
                              {target?.title ?? edge.to}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
};

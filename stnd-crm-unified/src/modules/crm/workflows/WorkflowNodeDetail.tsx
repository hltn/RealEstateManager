/**
 * Panel chi tiết một nút của workflow: việc cần làm, mẫu tin (kèm chỗ trống), ghi chú, tình huống, điều kiện đi tiếp
 * và nội dung agent/nhân viên đã gửi/nhắc tại nút này (khi có tiến độ).
 * Chỉ hiển thị chữ thuần (không render HTML) nên nội dung từ file workflow luôn an toàn.
 */
import { formatVnDateTime } from '@crm/lib/dateTime';
import { buildNodeStates, type TreeGraph, type TreeProgress } from './treeState';
import { findNode, outgoingEdges, visitsAtNode } from './engine';
import { NODE_KIND_LABELS, NODE_STATUS_LABELS, VISITED_DELIVERY_LABELS, VISITED_KIND_LABELS } from './workflowLabels';

export interface WorkflowNodeDetailProps {
  version: TreeGraph;
  nodeCode: string | null;
  progress?: TreeProgress | null;
  /** Bấm nút đích của một điều kiện để nhảy sang nút đó. */
  onSelectNode?: (code: string) => void;
  onClose?: () => void;
  className?: string;
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-1.5">
    <h4 className="text-theme-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{title}</h4>
    {children}
  </section>
);

const formatAfter = (afterDays?: number, afterMinutes?: number): string | null => {
  if (afterDays !== undefined) return `sau ${afterDays} ngày`;
  if (afterMinutes !== undefined) return `sau ${afterMinutes} phút`;
  return null;
};

export const WorkflowNodeDetail = ({ version, nodeCode, progress, onSelectNode, onClose, className }: WorkflowNodeDetailProps) => {
  const node = nodeCode ? findNode(version, nodeCode) : undefined;
  if (!node) {
    return (
      <aside className={`rounded-lg border border-dashed border-gray-300 p-4 text-theme-sm text-gray-500 dark:border-gray-700 dark:text-gray-400 ${className ?? ''}`} data-testid="wf-node-detail-empty">
        Chọn một nút trên sơ đồ để xem chi tiết.
      </aside>
    );
  }

  const state = buildNodeStates(version, progress).get(node.code);
  const edges = outgoingEdges(version, node.code);
  const visits = visitsAtNode(progress ?? null, node.code);

  return (
    <aside className={`space-y-4 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900 ${className ?? ''}`} aria-label={`Chi tiết nút ${node.title}`} data-testid="wf-node-detail">
      <header className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-theme-md font-semibold text-gray-800 dark:text-white/90">{node.title}</h3>
          {onClose ? (
            <button type="button" onClick={onClose} aria-label="Đóng chi tiết nút" className="rounded px-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
              ×
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-theme-xs text-gray-500 dark:text-gray-400">
          <span className="font-mono">{node.code}</span>
          <span>· {NODE_KIND_LABELS[node.kind]}</span>
          {node.stage ? <span>· {node.stage}</span> : null}
          {node.channel ? <span>· Kênh: {node.channel}</span> : null}
          {node.dayOffset !== undefined ? <span>· Ngày {node.dayOffset}</span> : null}
          {node.code === version.startNode ? <span>· Nút bắt đầu</span> : null}
          {progress && state && state.status !== 'IDLE' ? (
            <span className="font-medium text-brand-600 dark:text-brand-300">
              · {NODE_STATUS_LABELS[state.status]}
              {state.visitCount > 1 ? ` (${state.visitCount} lần)` : ''}
            </span>
          ) : null}
        </div>
        {node.goal ? <p className="text-theme-sm text-gray-700 dark:text-gray-300">Mục tiêu: {node.goal}</p> : null}
      </header>

      {node.steps.length > 0 ? (
        <Section title="Việc cần làm">
          <ol className="list-decimal space-y-1 pl-5 text-theme-sm text-gray-700 dark:text-gray-300">
            {node.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </Section>
      ) : null}

      {node.templates.length > 0 ? (
        <Section title="Mẫu tin nhắn">
          <ul className="space-y-2">
            {node.templates.map((template) => (
              <li key={template.code} className="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-800/60">
                <p className="text-theme-xs font-medium text-gray-700 dark:text-gray-200">
                  <span className="font-mono text-gray-400">{template.code}</span>
                  {template.title ? ` · ${template.title}` : ''}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-theme-sm text-gray-800 dark:text-white/90">{template.text}</p>
                {template.placeholders.length > 0 ? (
                  <p className="mt-1.5 flex flex-wrap items-center gap-1 text-theme-xs text-gray-500 dark:text-gray-400">
                    Chỗ trống:
                    {template.placeholders.map((name) => (
                      <span key={name} className="rounded bg-white px-1.5 py-0.5 font-mono dark:bg-gray-900">{`{${name}}`}</span>
                    ))}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {node.notes ? (
        <Section title="Ghi chú">
          <p className="whitespace-pre-wrap text-theme-sm text-gray-700 dark:text-gray-300">{node.notes}</p>
        </Section>
      ) : null}

      {node.situations.length > 0 ? (
        <Section title="Tình huống thường gặp">
          <ul className="list-disc space-y-1 pl-5 text-theme-sm text-gray-700 dark:text-gray-300">
            {node.situations.map((situation, index) => (
              <li key={index}>{situation}</li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Đi tiếp khi">
        {edges.length === 0 ? (
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">Nút cuối, không có bước tiếp theo.</p>
        ) : (
          <ul className="space-y-1.5">
            {edges.map((edge, index) => {
              const target = findNode(version, edge.to);
              const after = formatAfter(edge.condition?.afterDays, edge.condition?.afterMinutes);
              return (
                <li key={`${edge.to}-${index}`} className="rounded-lg border border-gray-200 p-2 text-theme-sm dark:border-gray-800">
                  <p className="font-medium text-gray-800 dark:text-white/90">{edge.label}</p>
                  {edge.condition?.text && edge.condition.text !== edge.label ? <p className="text-theme-xs text-gray-600 dark:text-gray-300">{edge.condition.text}</p> : null}
                  <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-theme-xs text-gray-500 dark:text-gray-400">
                    {edge.condition?.code ? <span className="font-mono">{edge.condition.code}</span> : null}
                    {after ? <span>{after}</span> : null}
                    <span aria-hidden="true">→</span>
                    {onSelectNode ? (
                      <button type="button" onClick={() => onSelectNode(edge.to)} className="text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
                        {target?.title ?? edge.to}
                      </button>
                    ) : (
                      <span>{target?.title ?? edge.to}</span>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {progress ? (
        <Section title="Đã gửi / đã nhắc tại nút này">
          {visits.length === 0 ? (
            <p className="text-theme-sm text-gray-500 dark:text-gray-400">Chưa có lần nào.</p>
          ) : (
            <ul className="space-y-2">
              {visits.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-800/60" data-testid="wf-visit-entry">
                  <p className="flex flex-wrap items-center gap-x-2 text-theme-xs text-gray-500 dark:text-gray-400">
                    <span>{formatVnDateTime(entry.at)}</span>
                    <span>· {VISITED_KIND_LABELS[entry.kind]}</span>
                    <span>· {VISITED_DELIVERY_LABELS[entry.delivery]}</span>
                    {entry.tokenName ? <span>· {entry.tokenName}</span> : null}
                    {entry.conditionCode ? <span className="font-mono">· {entry.conditionCode}</span> : null}
                  </p>
                  {entry.text ? <p className="mt-1 whitespace-pre-wrap text-theme-sm text-gray-800 dark:text-white/90">{entry.text}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}
    </aside>
  );
};

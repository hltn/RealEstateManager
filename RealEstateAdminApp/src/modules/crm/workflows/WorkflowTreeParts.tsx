/**
 * Thẻ nút và cạnh tuỳ biến của `WorkflowTree` (React Flow). Giao diện thuần React, không `dangerouslySetInnerHTML`:
 * mọi chữ từ file workflow (tiêu đề, nhãn, mã) đi qua React nên tự thoát ký tự.
 *
 * Mỗi thẻ nút là một nút bấm có thể focus bằng Tab; Enter hoặc Space chọn nút (React Flow chỉ chọn nút bằng chuột/bàn phím trên vỏ ngoài
 * nên ta tự xử lý trên chính thẻ để cả hai cách chọn cùng đi qua `onSelect`).
 */
import { BaseEdge, EdgeLabelRenderer, Handle, Position, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { memo, type KeyboardEvent } from 'react';
import { NODE_HEIGHT, NODE_WIDTH, type LayoutDirection } from './layoutWorkflow';
import type { WorkflowNode } from './types';
import { NODE_KIND_LABELS, NODE_STATUS_LABELS, type NodeStatus } from './workflowLabels';

export interface TreeNodeData extends Record<string, unknown> {
  node: WorkflowNode;
  status: NodeStatus;
  visitCount: number;
  isStart: boolean;
  isSelected: boolean;
  direction: LayoutDirection;
  hasProgress: boolean;
  onSelect: (code: string) => void;
}
export type TreeFlowNode = Node<TreeNodeData, 'workflowNode'>;

export type TreeEdgeState = 'TRAVERSED' | 'NEXT' | 'IDLE';
export interface TreeEdgeData extends Record<string, unknown> {
  path: string;
  labelX: number;
  labelY: number;
  label: string;
  conditionCode: string | undefined;
  state: TreeEdgeState;
}
export type TreeFlowEdge = Edge<TreeEdgeData, 'workflowEdge'>;

/** Màu cạnh theo trạng thái (biến CSS của theme để đổi sáng/tối cùng ứng dụng). */
// oxlint-disable-next-line react/only-export-components -- bảng màu thuần dữ liệu đi cùng thành phần cạnh, tách file chỉ để đẹp lint là thừa
export const EDGE_COLORS: Record<TreeEdgeState, string> = {
  TRAVERSED: 'var(--color-brand-500)',
  NEXT: 'var(--color-brand-400)',
  IDLE: 'var(--color-gray-400)',
};

const STATUS_CLASS: Record<NodeStatus, string> = {
  CURRENT: 'border-2 border-brand-500 bg-brand-50 shadow-md ring-4 ring-brand-500/20 dark:bg-brand-500/15',
  NEXT: 'border-2 border-dashed border-brand-400 bg-white dark:bg-gray-900',
  VISITED: 'border border-success-300 bg-success-50 dark:border-success-500/40 dark:bg-success-500/10',
  IDLE: 'border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-900',
};

const KIND_BADGE_CLASS: Record<WorkflowNode['kind'], string> = {
  TASK: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
  CALL: 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300',
  DECISION: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
  GOAL: 'bg-success-50 text-success-600 dark:bg-success-500/15 dark:text-success-500',
  END: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
  REST: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
  MEETING: 'bg-warning-50 text-warning-600 dark:bg-warning-500/15 dark:text-warning-500',
};

const handlePositions = (direction: LayoutDirection) => (direction === 'TB' ? { target: Position.Top, source: Position.Bottom } : { target: Position.Left, source: Position.Right });

const HIDDEN_HANDLE_CLASS = '!pointer-events-none !h-px !w-px !border-0 !opacity-0';

const WorkflowTreeNodeView = ({ data }: NodeProps<TreeFlowNode>) => {
  const { node, status, visitCount, isStart, isSelected, direction, hasProgress, onSelect } = data;
  const isMeeting = node.kind === 'MEETING';
  const positions = handlePositions(direction);
  const statusText = hasProgress ? `, ${NODE_STATUS_LABELS[status]}${visitCount > 1 ? ` (${visitCount} lần)` : ''}` : '';

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(node.code);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={`${node.title}, mã ${node.code}, ${NODE_KIND_LABELS[node.kind]}${isStart ? ', nút bắt đầu' : ''}${statusText}`}
      data-testid={`wf-node-${node.code}`}
      data-status={status}
      onClick={() => onSelect(node.code)}
      onKeyDown={handleKeyDown}
      style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
      // `pointer-events-auto`: vỏ nút của React Flow đặt pointer-events none khi nút không kéo/chọn được, thẻ phải tự bật lại để nhận bấm.
      // Cuộc gặp trực tiếp bo tròn hẳn + viền trái màu cam để tách khỏi nút việc thường; nhãn chữ "Cuộc gặp" vẫn có nên không chỉ dựa vào màu.
      className={`pointer-events-auto relative flex cursor-pointer flex-col justify-between overflow-hidden px-3 py-2 text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 ${
        isMeeting ? 'rounded-2xl border-l-[6px] !border-l-warning-500' : 'rounded-lg'
      } ${STATUS_CLASS[status]} ${isSelected ? 'ring-2 ring-gray-900 ring-offset-2 dark:ring-white' : ''}`}
    >
      <Handle type="target" position={positions.target} isConnectable={false} className={HIDDEN_HANDLE_CLASS} />
      <div className="flex items-center gap-1.5">
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none ${KIND_BADGE_CLASS[node.kind]}`}>{NODE_KIND_LABELS[node.kind]}</span>
        {isStart ? <span className="shrink-0 rounded bg-gray-900 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white dark:bg-white dark:text-gray-900">Bắt đầu</span> : null}
        {hasProgress && status !== 'IDLE' ? (
          <span className="ml-auto shrink-0 text-[10px] font-medium text-gray-600 dark:text-gray-300">
            {status === 'VISITED' ? '✓ ' : ''}
            {NODE_STATUS_LABELS[status]}
            {visitCount > 1 ? ` ×${visitCount}` : ''}
          </span>
        ) : null}
      </div>
      <div className="flex items-start gap-1.5">
        {/* Mã nút N01.. cạnh tiêu đề: chip nền xanh chữ trắng đậm (cùng kiểu mốc trên trục thời gian của sơ đồ nguồn) để nổi bật; số thứ tự là thứ nhân viên tra trước tiên, mã nút cuối cho biết workflow có bao nhiêu nút. */}
        <span className="mt-px inline-flex min-w-[34px] shrink-0 items-center justify-center rounded-md border border-[#0b6577] bg-[#0e7a8c] px-1.5 py-[3px] font-mono text-[12px] font-bold leading-none text-white">{node.code}</span>
        <p className="line-clamp-2 text-theme-xs font-medium leading-snug text-gray-800 dark:text-white/90">{node.title}</p>
      </div>
      <Handle type="source" position={positions.source} isConnectable={false} className={HIDDEN_HANDLE_CLASS} />
    </div>
  );
};
export const WorkflowTreeNodeCard = memo(WorkflowTreeNodeView);

const WorkflowTreeEdgeView = ({ data, markerEnd }: EdgeProps<TreeFlowEdge>) => {
  if (!data) return null;
  const color = EDGE_COLORS[data.state];
  const isStrong = data.state !== 'IDLE';
  return (
    <>
      <BaseEdge path={data.path} markerEnd={markerEnd} style={{ stroke: color, strokeWidth: isStrong ? 2.2 : 1.4, strokeDasharray: data.state === 'NEXT' ? '6 4' : undefined }} />
      <EdgeLabelRenderer>
        <div
          // Nhãn là HTML để xuống dòng và có dòng mã điều kiện nhỏ phía dưới; `pointer-events-none` để không cản kéo/zoom nền.
          className="pointer-events-none absolute rounded border border-gray-200 bg-white/95 px-1.5 py-0.5 text-center dark:border-gray-700 dark:bg-gray-900/95"
          style={{ transform: `translate(-50%, -50%) translate(${data.labelX}px, ${data.labelY}px)`, maxWidth: 168, borderColor: isStrong ? color : undefined }}
        >
          <p className="text-[11px] leading-[14px] text-gray-700 dark:text-gray-200">{data.label}</p>
          {data.conditionCode ? <p className="font-mono text-[10px] leading-[13px] text-gray-400 dark:text-gray-500">{data.conditionCode}</p> : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
};
export const WorkflowTreeEdge = memo(WorkflowTreeEdgeView);

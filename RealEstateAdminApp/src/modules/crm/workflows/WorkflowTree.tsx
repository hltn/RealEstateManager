/**
 * Cây workflow chăm sóc: đồ thị tự xếp (dagre) vẽ bằng React Flow, có chế độ danh sách chữ thay thế.
 *
 * Quyết định thiết kế:
 * - Chỉ xem, không kéo/nối nút: đường cạnh do dagre tính nên kéo nút thì cạnh không đi theo. Nhân viên chỉ cần đọc và chọn nút.
 * - Thẻ nút tự lo phím (Tab tới, Enter/Space chọn) nên tắt `nodesFocusable` của React Flow để mỗi nút chỉ có một điểm dừng Tab.
 * - Thứ tự DOM của nút theo thứ tự đọc (duyệt từ nút bắt đầu) để Tab đi đúng mạch lộ trình chứ không theo thứ tự file.
 * - Hướng mặc định dọc (TB): lộ trình Simona dài, xếp ngang thành dải rất rộng, đọc dọc dễ cuộn hơn.
 */
import { MarkerType, Panel, ReactFlow, type ReactFlowInstance, ReactFlowProvider, Background, BackgroundVariant, useReactFlow, useViewport } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { layoutWorkflow, pointsToPath, type LayoutDirection } from './layoutWorkflow';
import { buildNodeStates, edgePairKey, nextEdgePairs, orderNodesForReading, searchNodes, traversedEdgePairs, type WorkflowViewProps } from './treeState';
import { EDGE_COLORS, WorkflowTreeEdge, WorkflowTreeNodeCard, type TreeEdgeState, type TreeFlowEdge, type TreeFlowNode } from './WorkflowTreeParts';
import { WorkflowTextList } from './WorkflowTextList';

export type WorkflowViewMode = 'GRAPH' | 'LIST';

export interface WorkflowTreeProps extends WorkflowViewProps {
  defaultView?: WorkflowViewMode;
  defaultDirection?: LayoutDirection;
  className?: string;
}

// Khai báo ngoài component để tham chiếu ổn định (React Flow cảnh báo và dựng lại nếu nodeTypes đổi mỗi lần render).
const nodeTypes = { workflowNode: WorkflowTreeNodeCard };
const edgeTypes = { workflowEdge: WorkflowTreeEdge };

/** Từ ngưỡng này chỉ dựng phần đang nhìn thấy để 200 nút cuộn/zoom vẫn mượt. */
const VIRTUALIZE_FROM = 120;
/** Dưới mức zoom này chữ trong nút không đọc được: khi mở lần đầu thì phóng vào nút đang ở thay vì thu cả sơ đồ. */
const READABLE_ZOOM = 0.35;
const FOCUS_ZOOM = 0.8;
const MIN_ZOOM = 0.03;
const MAX_ZOOM = 1.6;

const buttonClass =
  'rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-theme-xs font-medium text-gray-700 outline-none hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-brand-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800';

/**
 * Cụm phóng to/thu nhỏ ở góc dưới phải: [−] 55% [+]. Thay cho bản đồ thu nhỏ vì khung đó che vùng vẽ, còn nhân viên chỉ cần chỉnh cỡ chữ.
 * Số % đọc thẳng từ transform của React Flow nên đúng cả khi zoom bằng chuột/cảm ứng.
 */
const ZoomControl = () => {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const stepClass =
    'flex h-8 w-8 items-center justify-center rounded-lg text-lg leading-none text-gray-600 outline-none hover:bg-gray-100 focus-visible:ring-2 focus-visible:ring-brand-600 disabled:opacity-40 disabled:hover:bg-transparent dark:text-gray-300 dark:hover:bg-gray-800';
  return (
    <div className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white/95 px-1.5 py-1 shadow-theme-sm dark:border-gray-700 dark:bg-gray-900/95" role="group" aria-label="Phóng to, thu nhỏ">
      <button type="button" className={stepClass} onClick={() => void flow.zoomOut({ duration: 150 })} disabled={zoom <= MIN_ZOOM + 0.001} aria-label="Thu nhỏ">
        −
      </button>
      <span className="min-w-[3rem] text-center text-theme-xs tabular-nums text-gray-700 dark:text-gray-200" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <button type="button" className={stepClass} onClick={() => void flow.zoomIn({ duration: 150 })} disabled={zoom >= MAX_ZOOM - 0.001} aria-label="Phóng to">
        +
      </button>
    </div>
  );
};

const WorkflowTreeInner = ({ version, progress, selectedNode, onSelectNode, readOnly, defaultView = 'GRAPH', defaultDirection = 'TB', className }: WorkflowTreeProps) => {
  const [view, setView] = useState<WorkflowViewMode>(defaultView);
  const [direction, setDirection] = useState<LayoutDirection>(defaultDirection);
  const [query, setQuery] = useState('');
  const flow = useReactFlow();
  const searchId = useId();
  const graphRef = useRef<HTMLDivElement | null>(null);

  const layout = useMemo(() => layoutWorkflow(version, direction), [version, direction]);
  const states = useMemo(() => buildNodeStates(version, progress), [version, progress]);
  const hasProgress = Boolean(progress);
  const results = useMemo(() => searchNodes(version, query), [version, query]);

  const nodes = useMemo<TreeFlowNode[]>(() => {
    const placed = new Map(layout.nodes.map((node) => [node.code, node]));
    return orderNodesForReading(version).flatMap((node) => {
      const position = placed.get(node.code);
      if (!position) return [];
      const state = states.get(node.code);
      return [
        {
          id: node.code,
          type: 'workflowNode' as const,
          position: { x: position.x, y: position.y },
          initialWidth: position.width,
          initialHeight: position.height,
          draggable: false,
          selectable: false,
          connectable: false,
          data: {
            node,
            status: state?.status ?? 'IDLE',
            visitCount: state?.visitCount ?? 0,
            isStart: node.code === version.startNode,
            isSelected: selectedNode === node.code,
            direction,
            hasProgress,
            onSelect: onSelectNode,
          },
        },
      ];
    });
  }, [layout, version, states, selectedNode, direction, hasProgress, onSelectNode]);

  const edges = useMemo<TreeFlowEdge[]>(() => {
    const traversed = traversedEdgePairs(version, progress);
    const next = nextEdgePairs(version, progress);
    const byKey = new Map(version.edges.map((edge, index) => [`${edge.from}->${edge.to}#${index}`, edge]));
    return layout.edges.flatMap((placed) => {
      const edge = byKey.get(placed.key);
      if (!edge) return [];
      const pair = edgePairKey(edge.from, edge.to);
      // Cạnh vừa đi qua mà cũng là bước kế (vòng lặp) hiện là bước kế: đó là thứ người dùng sắp làm.
      const state: TreeEdgeState = next.has(pair) ? 'NEXT' : traversed.has(pair) ? 'TRAVERSED' : 'IDLE';
      return [
        {
          id: placed.key,
          type: 'workflowEdge' as const,
          source: edge.from,
          target: edge.to,
          selectable: false,
          focusable: false,
          markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLORS[state], width: 18, height: 18 },
          data: { path: pointsToPath(placed.points), labelX: placed.labelX, labelY: placed.labelY, label: edge.label, conditionCode: edge.condition?.code, state },
        },
      ];
    });
  }, [layout, version, progress]);

  const centerOnNode = useCallback(
    (code: string) => {
      const target = layout.nodes.find((node) => node.code === code);
      if (!target) return;
      void flow.setCenter(target.x + target.width / 2, target.y + target.height / 2, { zoom: 1, duration: 300 });
    },
    [flow, layout],
  );

  const pickResult = (code: string) => {
    onSelectNode(code);
    if (view === 'GRAPH') centerOnNode(code);
    setQuery('');
  };

  const handleSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && results[0]) {
      event.preventDefault();
      pickResult(results[0].code);
    } else if (event.key === 'Escape') {
      setQuery('');
    }
  };

  const currentNode = progress?.currentNode;

  // Mở lần đầu: sơ đồ nhỏ thì vừa khung; sơ đồ lớn (Simona dọc cao cả nghìn px) thì cả khung chỉ còn là nét li ti,
  // nên đưa tầm nhìn tới nút đang ở (hoặc nút bắt đầu) ở mức đọc được; nút "Vừa khung" vẫn xem toàn cảnh.
  const handleInit = useCallback(
    (instance: ReactFlowInstance<TreeFlowNode, TreeFlowEdge>) => {
      const box = graphRef.current;
      const fitZoom = box && layout.width > 0 && layout.height > 0 ? Math.min(box.clientWidth / layout.width, box.clientHeight / layout.height) : 1;
      // Có nút đang chọn lúc mở (vd link sâu `?node=`) thì ưu tiên đưa tầm nhìn tới đó, rồi mới tới nút đang ở / nút bắt đầu.
      const focus =
        layout.nodes.find((node) => node.code === selectedNode) ?? layout.nodes.find((node) => node.code === (progress?.currentNode ?? version.startNode));
      // Sơ đồ nhỏ thì vừa khung là đủ thấy mọi nút, kể cả nút được chọn.
      if (fitZoom >= READABLE_ZOOM || !focus) {
        void instance.fitView({ padding: 0.1 });
        return;
      }
      void instance.setCenter(focus.x + focus.width / 2, focus.y + focus.height / 2 + (box?.clientHeight ?? 0) / FOCUS_ZOOM / 4, { zoom: FOCUS_ZOOM });
    },
    [layout, progress?.currentNode, selectedNode, version.startNode],
  );

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className ?? ''}`}>
      <div className="flex flex-wrap items-start gap-2" role="toolbar" aria-label="Công cụ xem workflow">
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">
            Tìm nút theo mã hoặc tên
          </label>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleSearchKey}
            placeholder="Tìm nút theo mã hoặc tên"
            className="h-8 w-60 rounded-lg border border-gray-300 bg-white px-2.5 text-theme-xs text-gray-800 outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
          />
          {results.length > 0 ? (
            <ul className="absolute z-20 mt-1 max-h-60 w-72 overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-900" aria-label="Kết quả tìm nút">
              {results.map((node) => (
                <li key={node.code}>
                  <button type="button" onClick={() => pickResult(node.code)} className="flex w-full items-baseline gap-2 px-2.5 py-1.5 text-left text-theme-xs hover:bg-gray-50 dark:hover:bg-gray-800">
                    <span className="font-mono text-gray-400">{node.code}</span>
                    <span className="text-gray-800 dark:text-white/90">{node.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {view === 'GRAPH' ? (
          <>
            <button type="button" className={buttonClass} onClick={() => void flow.fitView({ padding: 0.1, duration: 300 })}>
              Vừa khung
            </button>
            {currentNode ? (
              <button type="button" className={buttonClass} onClick={() => centerOnNode(currentNode)}>
                Tới nút hiện tại
              </button>
            ) : null}
            <button type="button" className={buttonClass} onClick={() => setDirection((value) => (value === 'TB' ? 'LR' : 'TB'))}>
              Hướng: {direction === 'TB' ? 'dọc' : 'ngang'}
            </button>
          </>
        ) : null}
        <button type="button" className={`${buttonClass} ml-auto`} onClick={() => setView((value) => (value === 'GRAPH' ? 'LIST' : 'GRAPH'))} aria-pressed={view === 'LIST'}>
          {view === 'GRAPH' ? 'Xem dạng danh sách' : 'Xem dạng sơ đồ'}
        </button>
        {readOnly ? <span className="self-center rounded bg-gray-100 px-2 py-1 text-theme-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">Chỉ xem</span> : null}
      </div>

      {view === 'GRAPH' ? (
        <div ref={graphRef} className="min-h-[420px] flex-1 overflow-hidden rounded-lg border border-gray-200 dark:border-gray-800" data-testid="wf-graph" data-layout-ms={layout.elapsedMs.toFixed(1)}>
          <ReactFlow<TreeFlowNode, TreeFlowEdge>
            // Đổi hướng là xếp lại toàn bộ: dựng lại để `fitView` chạy lại cho khung mới.
            key={`${direction}-${version.nodes.length}`}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            onlyRenderVisibleElements={version.nodes.length >= VIRTUALIZE_FROM}
            onPaneClick={() => onSelectNode(null)}
            onInit={handleInit}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            aria-label="Sơ đồ workflow chăm sóc"
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
            <Panel position="bottom-left">
              <span className="rounded bg-white/90 px-2 py-1 text-[11px] text-gray-500 dark:bg-gray-900/90 dark:text-gray-400">
                {version.nodes.length} nút · {version.edges.length} nhánh
              </span>
            </Panel>
            <Panel position="bottom-right">
              <ZoomControl />
            </Panel>
          </ReactFlow>
        </div>
      ) : (
        <WorkflowTextList version={version} progress={progress} selectedNode={selectedNode} onSelectNode={onSelectNode} readOnly={readOnly} />
      )}
    </div>
  );
};

export const WorkflowTree = (props: WorkflowTreeProps) => (
  <ReactFlowProvider>
    <WorkflowTreeInner {...props} />
  </ReactFlowProvider>
);

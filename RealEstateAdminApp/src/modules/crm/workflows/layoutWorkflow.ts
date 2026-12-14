/**
 * Xếp vị trí cây workflow bằng dagre (hàm thuần, không dùng React) — tách khỏi component để đo thời gian và test độc lập.
 *
 * Vì sao dùng đường đi (`points`) của dagre thay vì để React Flow tự vẽ cạnh giữa hai handle: đồ thị workflow CÓ chu trình ("chưa nghe máy -> gọi lại"),
 * cạnh quay ngược mà vẽ thẳng giữa hai handle sẽ cắt xuyên qua các nút khác. Dagre đã tính đường vòng tránh nút (kể cả cạnh ngược và cạnh vòng về chính nó),
 * ta chỉ việc vẽ đúng đường đó. Vị trí nhãn cạnh cũng lấy từ dagre vì dagre đã chừa chỗ cho nhãn khi xếp hạng.
 */
import { graphlib, layout } from '@dagrejs/dagre';
import type { CareWorkflowVersion } from './types';

export type LayoutDirection = 'TB' | 'LR';

/** Kích thước một nút trên cây (px). Cố định để dagre và thẻ nút (CSS) khớp nhau. */
export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 76;

export interface LayoutPoint {
  x: number;
  y: number;
}
export interface LayoutNode {
  code: string;
  /** Góc trên-trái (React Flow đặt nút theo góc, dagre trả tâm). */
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LayoutEdge {
  /** Khóa duy nhất (có thể có nhiều cạnh cùng cặp nút). */
  key: string;
  from: string;
  to: string;
  points: LayoutPoint[];
  labelX: number;
  labelY: number;
  labelWidth: number;
}
export interface WorkflowLayout {
  direction: LayoutDirection;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
  /** Thời gian xếp (ms) — để đo hiệu năng với workflow lớn. */
  elapsedMs: number;
}

export type LayoutGraph = Pick<CareWorkflowVersion, 'startNode' | 'nodes' | 'edges'>;

const LABEL_MAX_WIDTH = 168;
const LABEL_CHAR_WIDTH = 6.3;
const LABEL_LINE_HEIGHT = 14;

/** Ước kích thước ô nhãn cạnh (nhãn có thể xuống dòng + một dòng mã điều kiện) để dagre chừa chỗ. */
export const estimateEdgeLabelSize = (label: string, conditionCode: string | undefined): { width: number; height: number } => {
  const textWidth = label.length * LABEL_CHAR_WIDTH;
  const codeWidth = (conditionCode?.length ?? 0) * 6;
  const width = Math.min(LABEL_MAX_WIDTH, Math.max(56, Math.max(textWidth, codeWidth) + 14));
  const lines = Math.max(1, Math.ceil(textWidth / (width - 14)));
  return { width, height: lines * LABEL_LINE_HEIGHT + (conditionCode ? 13 : 0) + 8 };
};

const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

export const layoutWorkflow = (graph: LayoutGraph, direction: LayoutDirection = 'TB'): WorkflowLayout => {
  const startedAt = now();
  const g = new graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: direction, nodesep: 36, ranksep: 56, edgesep: 20, marginx: 24, marginy: 24, ranker: 'network-simplex', acyclicer: 'greedy' });
  g.setDefaultEdgeLabel(() => ({}));
  const known = new Set(graph.nodes.map((node) => node.code));
  graph.nodes.forEach((node) => g.setNode(node.code, { width: NODE_WIDTH, height: NODE_HEIGHT }));
  const keyed = graph.edges
    .map((edge, index) => ({ edge, key: `${edge.from}->${edge.to}#${index}` }))
    .filter(({ edge }) => known.has(edge.from) && known.has(edge.to));
  keyed.forEach(({ edge, key }) => {
    const size = estimateEdgeLabelSize(edge.label, edge.condition?.code);
    g.setEdge(edge.from, edge.to, { width: size.width, height: size.height, labelpos: 'c' }, key);
  });
  layout(g);

  const nodes: LayoutNode[] = graph.nodes.map((node) => {
    const placed = g.node(node.code) as { x: number; y: number };
    return { code: node.code, x: placed.x - NODE_WIDTH / 2, y: placed.y - NODE_HEIGHT / 2, width: NODE_WIDTH, height: NODE_HEIGHT };
  });
  const edges: LayoutEdge[] = keyed.map(({ edge, key }) => {
    const placed = g.edge(edge.from, edge.to, key) as { points?: LayoutPoint[]; x?: number; y?: number; width?: number };
    const points = placed.points ?? [];
    const middle = points[Math.floor(points.length / 2)] ?? { x: 0, y: 0 };
    return { key, from: edge.from, to: edge.to, points, labelX: placed.x ?? middle.x, labelY: placed.y ?? middle.y, labelWidth: placed.width ?? 0 };
  });
  const bounds = g.graph() as { width?: number; height?: number };
  return { direction, nodes, edges, width: bounds.width ?? 0, height: bounds.height ?? 0, elapsedMs: now() - startedAt };
};

/**
 * Đường cong mượt đi qua các điểm của dagre: bẻ góc bằng đường bậc hai qua trung điểm các đoạn để cạnh không gãy khúc.
 * Với hai điểm (cạnh thẳng) trả đoạn thẳng.
 */
export const pointsToPath = (points: readonly LayoutPoint[]): string => {
  if (points.length < 2) return '';
  const [first, ...others] = points;
  let path = `M${first.x},${first.y}`;
  for (let index = 0; index < others.length - 1; index += 1) {
    const control = others[index];
    const next = others[index + 1];
    path += ` Q${control.x},${control.y} ${(control.x + next.x) / 2},${(control.y + next.y) / 2}`;
  }
  const last = others[others.length - 1];
  return `${path} L${last.x},${last.y}`;
};

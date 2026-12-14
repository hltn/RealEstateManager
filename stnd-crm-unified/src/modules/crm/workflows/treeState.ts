/**
 * Trạng thái hiển thị của cây workflow (hàm thuần): nút nào đã qua / đang ở / bước kế, cạnh nào đã đi, thứ tự đọc, tìm nút.
 * Tách khỏi component để cây đồ thị và danh sách chữ dùng chung đúng một cách tính, và để test không cần dựng DOM.
 */
import { currentNodeSet, nextNodeSet, visitCounts, visitedNodeSet } from './engine';
import type { CareWorkflowVersion, CustomerWorkflowProgress, WorkflowNode } from './types';
import type { NodeStatus } from './workflowLabels';

export type TreeGraph = Pick<CareWorkflowVersion, 'startNode' | 'nodes' | 'edges'>;
export type TreeProgress = Pick<CustomerWorkflowProgress, 'currentNode' | 'visited'>;

/** Props chung của cây đồ thị và danh sách chữ để hai chế độ xem thay nhau mà không đổi cách gọi. */
export interface WorkflowViewProps {
  version: TreeGraph;
  /** Có tiến độ thì tô nút đã qua / đang ở / bước kế; không có (xem trước, bản nháp) thì mọi nút "chưa tới". */
  progress?: TreeProgress | null;
  selectedNode: string | null;
  onSelectNode: (code: string | null) => void;
  /** Chỉ xem: hiện nhãn "chỉ xem". Cây này vốn không cho kéo/nối nút, nên cờ chỉ mang tính thông báo cho người dùng. */
  readOnly?: boolean;
}

export interface NodeState {
  status: NodeStatus;
  /** Số lần đi qua (chu trình có thể qua cùng một nút nhiều lần). */
  visitCount: number;
}

/**
 * Ưu tiên khi một nút thuộc nhiều nhóm: đang ở > bước kế > đã qua. (Nút "đã qua" mà cũng là bước kế — cạnh quay lại của chu trình —
 * hiện là bước kế nhưng vẫn mang `visitCount` để người xem thấy đã từng qua.)
 */
export const buildNodeStates = (graph: TreeGraph, progress: TreeProgress | null | undefined): Map<string, NodeState> => {
  const current = currentNodeSet(progress ?? null);
  const next = nextNodeSet(graph, progress ?? null);
  const visited = visitedNodeSet(progress ?? null);
  const counts = visitCounts(progress ?? null);
  const states = new Map<string, NodeState>();
  graph.nodes.forEach((node) => {
    // Nút bắt đầu không có mục trong `visited` (điểm xuất phát ngầm) nhưng khách chắc chắn đã qua nó khi đang ở nút khác.
    const passed = visited.has(node.code) || node.code === graph.startNode;
    const status: NodeStatus = !progress ? 'IDLE' : current.has(node.code) ? 'CURRENT' : next.has(node.code) ? 'NEXT' : passed ? 'VISITED' : 'IDLE';
    states.set(node.code, { status, visitCount: counts.get(node.code) ?? 0 });
  });
  return states;
};

export const edgePairKey = (from: string, to: string): string => `${from}->${to}`;

/**
 * Các cặp nút khách ĐÃ đi qua theo đúng thứ tự, để tô đậm cạnh đã đi. `visited` chỉ ghi các nút ĐÃ ĐẾN (nút bắt đầu là điểm xuất phát ngầm,
 * không có mục riêng), nên cạnh đầu tiên đi từ `startNode` tới `visited[0]`.
 */
export const traversedEdgePairs = (graph: TreeGraph, progress: TreeProgress | null | undefined): Set<string> => {
  const pairs = new Set<string>();
  if (!progress) return pairs;
  let previous = graph.startNode;
  progress.visited.forEach((entry) => {
    pairs.add(edgePairKey(previous, entry.nodeCode));
    previous = entry.nodeCode;
  });
  return pairs;
};

/** Các cạnh đi ra từ nút hiện tại (ứng viên bước kế). */
export const nextEdgePairs = (graph: TreeGraph, progress: TreeProgress | null | undefined): Set<string> =>
  new Set(progress ? graph.edges.filter((edge) => edge.from === progress.currentNode).map((edge) => edgePairKey(edge.from, edge.to)) : []);

/** Thứ tự đọc: duyệt theo chiều rộng từ nút bắt đầu (theo `order` cạnh), nút không nối tới được xếp cuối theo thứ tự file. */
export const orderNodesForReading = (graph: TreeGraph): WorkflowNode[] => {
  const byCode = new Map(graph.nodes.map((node) => [node.code, node]));
  const outgoing = new Map<string, string[]>();
  [...graph.edges]
    .sort((a, b) => a.order - b.order)
    .forEach((edge) => outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]));
  const seen = new Set<string>();
  const ordered: WorkflowNode[] = [];
  const queue = byCode.has(graph.startNode) ? [graph.startNode] : [];
  while (queue.length > 0) {
    const code = queue.shift() as string;
    if (seen.has(code)) continue;
    seen.add(code);
    const found = byCode.get(code);
    if (found) ordered.push(found);
    (outgoing.get(code) ?? []).forEach((target) => {
      if (!seen.has(target) && byCode.has(target)) queue.push(target);
    });
  }
  graph.nodes.forEach((node) => {
    if (!seen.has(node.code)) ordered.push(node);
  });
  return ordered;
};

const fold = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

/** Tìm nút theo mã hoặc tiêu đề (không phân biệt hoa thường/dấu). Khớp đúng mã xếp trước, rồi mã bắt đầu bằng, rồi chứa. */
export const searchNodes = (graph: TreeGraph, query: string, limit = 8): WorkflowNode[] => {
  const needle = fold(query.trim());
  if (needle === '') return [];
  const scored = graph.nodes.flatMap((node) => {
    const code = fold(node.code);
    const title = fold(node.title);
    const score = code === needle ? 0 : code.startsWith(needle) ? 1 : code.includes(needle) ? 2 : title.includes(needle) ? 3 : -1;
    return score < 0 ? [] : [{ node, score }];
  });
  return scored.sort((a, b) => a.score - b.score).slice(0, limit).map((item) => item.node);
};

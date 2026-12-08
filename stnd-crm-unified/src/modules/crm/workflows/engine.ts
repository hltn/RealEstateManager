/**
 * Engine workflow chăm sóc — hàm thuần, không đụng store.
 *
 * Nguyên tắc (spec 03 §3.3): đồ thị CÓ THỂ có chu trình (vd "chưa nghe máy -> gọi lại"). Engine KHÔNG tự đánh giá điều kiện;
 * agent hoặc nhân viên báo `conditionCode` của cạnh họ chọn, engine chỉ kiểm tra cạnh đó có xuất phát từ nút hiện tại.
 */
import type {
  AdvanceProgressInput,
  CareWorkflowVersion,
  CustomerWorkflowProgress,
  NextNodeOption,
  VisitedEntry,
  WorkflowEdge,
  WorkflowNode,
} from './types';

type VersionGraph = Pick<CareWorkflowVersion, 'startNode' | 'nodes' | 'edges'>;
type ProgressLike = Pick<CustomerWorkflowProgress, 'currentNode' | 'visited'>;

/** Nút kết thúc: tới đây thì workflow xong (không còn bước tiếp). */
const TERMINAL_KINDS: ReadonlySet<WorkflowNode['kind']> = new Set(['END', 'GOAL']);

export const findNode = (graph: VersionGraph, code: string): WorkflowNode | undefined => graph.nodes.find((node) => node.code === code);

/** Các cạnh đi ra khỏi 1 nút, theo `order` rồi theo thứ tự xuất hiện (ổn định). */
export const outgoingEdges = (graph: VersionGraph, nodeCode: string): WorkflowEdge[] =>
  graph.edges
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => edge.from === nodeCode)
    .sort((a, b) => a.edge.order - b.edge.order || a.index - b.index)
    .map(({ edge }) => edge);

export const isTerminalNode = (node: WorkflowNode | undefined): boolean => Boolean(node && TERMINAL_KINDS.has(node.kind));

/** Các bước có thể đi tiếp từ nút hiện tại (cạnh trỏ tới nút không tồn tại bị bỏ — validator đã chặn nhưng dữ liệu cũ vẫn phải an toàn). */
export const nextNodes = (graph: VersionGraph, progress: ProgressLike | null): NextNodeOption[] => {
  if (!progress) return [];
  const byCode = new Map(graph.nodes.map((node) => [node.code, node]));
  return outgoingEdges(graph, progress.currentNode).flatMap((edge) => {
    const node = byCode.get(edge.to);
    return node ? [{ edge, node }] : [];
  });
};

/** Tập mã nút đã đi qua (gồm cả nút hiện tại; mỗi nút chỉ tính một lần dù đi nhiều vòng). */
export const visitedNodeSet = (progress: ProgressLike | null): Set<string> => {
  const set = new Set<string>();
  if (!progress) return set;
  progress.visited.forEach((entry) => set.add(entry.nodeCode));
  set.add(progress.currentNode);
  return set;
};

export const currentNodeSet = (progress: ProgressLike | null): Set<string> => new Set(progress ? [progress.currentNode] : []);

/** Tập mã nút sẽ tới ngay bước kế (để tô màu "nút tiếp theo"). */
export const nextNodeSet = (graph: VersionGraph, progress: ProgressLike | null): Set<string> =>
  new Set(nextNodes(graph, progress).map((option) => option.node.code));

/** Tập nút với tới được từ nút bắt đầu (BFS; chu trình an toàn nhờ tập đã thăm). Validator dùng để báo nút mồ côi. */
export const reachableFromStart = (graph: VersionGraph): Set<string> => {
  const adjacency = new Map<string, string[]>();
  graph.edges.forEach((edge) => {
    const list = adjacency.get(edge.from);
    if (list) list.push(edge.to);
    else adjacency.set(edge.from, [edge.to]);
  });
  const known = new Set(graph.nodes.map((node) => node.code));
  const seen = new Set<string>();
  if (!known.has(graph.startNode)) return seen;
  const queue = [graph.startNode];
  seen.add(graph.startNode);
  for (let head = 0; head < queue.length; head += 1) {
    (adjacency.get(queue[head]) ?? []).forEach((target) => {
      if (known.has(target) && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    });
  }
  return seen;
};

/**
 * Phần trăm tiến độ = số nút KHÁC NHAU đã đi qua / số nút với tới được từ nút bắt đầu.
 * Lý do chọn: workflow có vòng lặp nên không thể đo theo "độ sâu"; đếm nút phân biệt không bao giờ giảm và không vượt 100.
 * Tới nút kết thúc (END/GOAL) coi là 100%.
 */
export const progressPercent = (graph: VersionGraph, progress: ProgressLike | null): number => {
  if (!progress) return 0;
  if (isTerminalNode(findNode(graph, progress.currentNode))) return 100;
  const reachable = reachableFromStart(graph);
  if (reachable.size === 0) return 0;
  const done = [...visitedNodeSet(progress)].filter((code) => reachable.has(code)).length;
  return Math.min(100, Math.round((done / reachable.size) * 100));
};

/** Số lần đã đi qua từng nút (hiện huy hiệu "x2" ở nút lặp). */
export const visitCounts = (progress: ProgressLike | null): Map<string, number> => {
  const counts = new Map<string, number>();
  progress?.visited.forEach((entry) => counts.set(entry.nodeCode, (counts.get(entry.nodeCode) ?? 0) + 1));
  return counts;
};

/** Các lần agent đã đi qua 1 nút (mới nhất cuối) — panel chi tiết nút hiển thị nội dung agent đã gửi. */
export const visitsAtNode = (progress: ProgressLike | null, nodeCode: string): VisitedEntry[] =>
  progress ? progress.visited.filter((entry) => entry.nodeCode === nodeCode) : [];

export type AdvanceResult = { ok: true; progress: Pick<CustomerWorkflowProgress, 'currentNode' | 'visited'> } | { ok: false; reason: 'NODE_NOT_FOUND' | 'EDGE_NOT_FOUND' };

/**
 * Đi sang nút kế tiếp. `conditionCode` (nếu có) phải khớp 1 cạnh đi ra từ nút hiện tại tới `toNode`; không có thì chỉ cần tồn tại
 * cạnh hiện tại -> `toNode`. Cho phép cạnh quay lại nút cũ (chu trình).
 */
export const advance = (graph: VersionGraph, progress: ProgressLike, input: Pick<AdvanceProgressInput, 'toNode' | 'conditionCode' | 'kind' | 'delivery' | 'text' | 'scheduledAt' | 'tokenName'>, at: string): AdvanceResult => {
  if (!findNode(graph, input.toNode)) return { ok: false, reason: 'NODE_NOT_FOUND' };
  const edge = outgoingEdges(graph, progress.currentNode).find(
    (item) => item.to === input.toNode && (!input.conditionCode || item.condition?.code === input.conditionCode),
  );
  if (!edge) return { ok: false, reason: 'EDGE_NOT_FOUND' };
  const conditionCode = input.conditionCode ?? edge.condition?.code;
  const entry: VisitedEntry = {
    nodeCode: input.toNode,
    at,
    kind: input.kind,
    delivery: input.delivery,
    text: input.text,
    ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
    ...(conditionCode ? { conditionCode } : {}),
    ...(input.tokenName ? { tokenName: input.tokenName } : {}),
  };
  return { ok: true, progress: { currentNode: input.toNode, visited: [...progress.visited, entry] } };
};

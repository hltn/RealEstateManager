/**
 * Engine workflow chăm sóc: hàm thuần, không đụng DB, không đọc đồng hồ (người gọi truyền `at`).
 *
 * Nguyên tắc (tài liệu 03, mục 3.4): đồ thị CÓ THỂ có chu trình (ví dụ "chưa nghe máy thì gọi lại").
 * Engine KHÔNG tự đánh giá điều kiện; agent hoặc nhân viên báo `conditionCode` của cạnh họ chọn,
 * engine chỉ kiểm cạnh đó có xuất phát từ nút hiện tại hay không.
 * Cùng hình dạng với `stnd-crm-unified/src/modules/crm/workflows/engine.ts` để màn Admin dùng cùng quy ước.
 */
import { TERMINAL_NODE_KINDS } from './workflow.constants';
import type {
  ApplyStepInput,
  NextNodeOption,
  ProgressState,
  VisitedEntry,
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
} from './workflow.types';

export const findNode = (
  graph: WorkflowGraph,
  code: string,
): WorkflowNode | undefined => graph.nodes.find((node) => node.code === code);

/** Các cạnh đi ra khỏi một nút, theo `order` rồi theo thứ tự khai báo (ổn định). */
export const outgoingEdges = (
  graph: WorkflowGraph,
  nodeCode: string,
): WorkflowEdge[] =>
  graph.edges
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => edge.from === nodeCode)
    .sort((a, b) => a.edge.order - b.edge.order || a.index - b.index)
    .map(({ edge }) => edge);

export const isTerminalNode = (node: WorkflowNode | undefined): boolean =>
  Boolean(node && TERMINAL_NODE_KINDS.includes(node.kind));

/**
 * Các bước có thể đi tiếp từ nút hiện tại. Cạnh trỏ tới nút không tồn tại bị bỏ:
 * validator đã chặn nhưng dữ liệu cũ vẫn phải đọc an toàn.
 */
export const nextNodes = (
  graph: WorkflowGraph,
  progress: Pick<ProgressState, 'currentNode'> | null,
): NextNodeOption[] => {
  if (!progress) return [];
  const byCode = new Map(graph.nodes.map((node) => [node.code, node]));
  return outgoingEdges(graph, progress.currentNode).flatMap((edge) => {
    const node = byCode.get(edge.to);
    return node ? [{ edge, node }] : [];
  });
};

/** Tập mã nút đã đi qua, gồm cả nút hiện tại; mỗi nút chỉ tính một lần dù đi nhiều vòng. */
export const visitedNodeSet = (progress: ProgressState | null): Set<string> => {
  const set = new Set<string>();
  if (!progress) return set;
  progress.visited.forEach((entry) => set.add(entry.nodeCode));
  set.add(progress.currentNode);
  return set;
};

/**
 * Tập nút với tới được từ nút bắt đầu. Duyệt theo chiều rộng với tập đã thăm nên chu trình không gây lặp vô hạn.
 * Validator dùng để báo nút mồ côi, `progressPercent` dùng làm mẫu số.
 */
export const reachableFromStart = (graph: WorkflowGraph): Set<string> => {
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
 * Phần trăm tiến độ = số nút KHÁC NHAU đã đi qua chia số nút với tới được từ nút bắt đầu.
 * Chọn cách này vì workflow có vòng lặp nên không đo được theo "độ sâu": đếm nút phân biệt không bao giờ giảm
 * và không vượt 100. Tới nút kết thúc (END hoặc GOAL) coi là 100.
 */
export const progressPercent = (
  graph: WorkflowGraph,
  progress: ProgressState | null,
): number => {
  if (!progress) return 0;
  if (isTerminalNode(findNode(graph, progress.currentNode))) return 100;
  const reachable = reachableFromStart(graph);
  if (reachable.size === 0) return 0;
  const done = [...visitedNodeSet(progress)].filter((code) =>
    reachable.has(code),
  ).length;
  return Math.min(100, Math.round((done / reachable.size) * 100));
};

/** Số lần đã đi qua từng nút (huy hiệu "x2" ở nút lặp). */
export const visitCounts = (
  progress: ProgressState | null,
): Map<string, number> => {
  const counts = new Map<string, number>();
  progress?.visited.forEach((entry) =>
    counts.set(entry.nodeCode, (counts.get(entry.nodeCode) ?? 0) + 1),
  );
  return counts;
};

export type ApplyStepResult =
  | { ok: true; progress: ProgressState }
  | { ok: false; reason: 'NODE_NOT_FOUND' | 'EDGE_NOT_FOUND' };

/**
 * Đi sang nút kế tiếp. Nếu có `conditionCode` thì phải khớp một cạnh đi ra từ nút hiện tại tới `toNode`;
 * không có thì chỉ cần tồn tại cạnh nút hiện tại tới `toNode`. Cho phép cạnh quay lại nút cũ (chu trình).
 * Không sửa `progress` đầu vào: trả bản mới để người gọi tự quyết ghi hay bỏ.
 */
export const applyStep = (
  graph: WorkflowGraph,
  progress: ProgressState,
  input: ApplyStepInput,
  at: Date,
): ApplyStepResult => {
  if (!findNode(graph, input.toNode)) {
    return { ok: false, reason: 'NODE_NOT_FOUND' };
  }
  const edge = outgoingEdges(graph, progress.currentNode).find(
    (item) =>
      item.to === input.toNode &&
      (!input.conditionCode || item.condition?.code === input.conditionCode),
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
    ...(input.appointmentId ? { appointmentId: input.appointmentId } : {}),
    ...(input.careLogId ? { careLogId: input.careLogId } : {}),
    ...(input.byCredentialId ? { byCredentialId: input.byCredentialId } : {}),
    ...(conditionCode ? { conditionCode } : {}),
    ...(input.tokenName ? { tokenName: input.tokenName } : {}),
  };
  return {
    ok: true,
    progress: {
      currentNode: input.toNode,
      visited: [...progress.visited, entry],
    },
  };
};

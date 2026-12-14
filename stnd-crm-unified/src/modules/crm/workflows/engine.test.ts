import { describe, expect, it } from 'vitest';
import { advance, currentNodeSet, nextNodes, nextNodeSet, outgoingEdges, progressPercent, reachableFromStart, visitCounts, visitedNodeSet } from './engine';
import type { CareWorkflowVersion, VisitedEntry, WorkflowEdge, WorkflowNode } from './types';

const node = (code: string, kind: WorkflowNode['kind'] = 'TASK'): WorkflowNode => ({ code, title: code, kind, steps: [], templates: [], situations: [] });
const edge = (from: string, to: string, order = 0, conditionCode?: string): WorkflowEdge => ({
  from,
  to,
  label: `${from}->${to}`,
  order,
  ...(conditionCode ? { condition: { code: conditionCode, text: conditionCode } } : {}),
});
const visit = (nodeCode: string): VisitedEntry => ({ nodeCode, at: '2026-12-01T01:00:00.000Z', kind: 'REMINDER', delivery: 'NOTIFIED', text: '' });

/** a -> b -> c(END); b -> a là chu trình "chưa nghe máy -> gọi lại"; d không ai trỏ tới. */
const graph: Pick<CareWorkflowVersion, 'startNode' | 'nodes' | 'edges'> = {
  startNode: 'a',
  nodes: [node('a', 'CALL'), node('b', 'DECISION'), node('c', 'END'), node('d')],
  edges: [edge('a', 'b'), edge('b', 'c', 2, 'dong-y'), edge('b', 'a', 1, 'chua-nghe'), edge('d', 'a')],
};

describe('engine workflow', () => {
  it('outgoingEdges sắp theo order rồi theo thứ tự khai báo', () => {
    expect(outgoingEdges(graph, 'b').map((item) => item.to)).toEqual(['a', 'c']);
  });

  it('nextNodes trả các nút kế từ nút hiện tại, kể cả cạnh quay lại (chu trình)', () => {
    const options = nextNodes(graph, { currentNode: 'b', visited: [visit('a'), visit('b')] });
    expect(options.map((option) => option.node.code)).toEqual(['a', 'c']);
    expect(nextNodeSet(graph, { currentNode: 'b', visited: [] })).toEqual(new Set(['a', 'c']));
  });

  it('nextNodes bỏ cạnh trỏ tới nút không tồn tại và trả rỗng khi chưa có tiến độ', () => {
    const broken = { ...graph, edges: [...graph.edges, edge('c', 'ghost')] };
    expect(nextNodes(broken, { currentNode: 'c', visited: [] })).toEqual([]);
    expect(nextNodes(graph, null)).toEqual([]);
  });

  it('visited gồm cả nút hiện tại, không đếm trùng khi lặp vòng; visitCounts đếm số lần', () => {
    const progress = { currentNode: 'a', visited: [visit('a'), visit('b'), visit('a')] };
    expect(visitedNodeSet(progress)).toEqual(new Set(['a', 'b']));
    expect(visitCounts(progress).get('a')).toBe(2);
    expect(currentNodeSet(progress)).toEqual(new Set(['a']));
  });

  it('reachableFromStart dừng được trên đồ thị có vòng và loại nút mồ côi', () => {
    expect(reachableFromStart(graph)).toEqual(new Set(['a', 'b', 'c']));
  });

  it('progressPercent: đếm nút khác nhau / nút với tới được; không giảm khi quay vòng; tới END = 100', () => {
    expect(progressPercent(graph, null)).toBe(0);
    expect(progressPercent(graph, { currentNode: 'a', visited: [visit('a')] })).toBe(33);
    expect(progressPercent(graph, { currentNode: 'b', visited: [visit('a'), visit('b')] })).toBe(67);
    // Quay lại a bằng chu trình: vẫn 2/3 nút, không tụt về 33.
    expect(progressPercent(graph, { currentNode: 'a', visited: [visit('a'), visit('b'), visit('a')] })).toBe(67);
    expect(progressPercent(graph, { currentNode: 'c', visited: [visit('a')] })).toBe(100);
  });

  it('advance đi theo cạnh hợp lệ, ghi conditionCode, cho phép quay lại nút cũ', () => {
    const base = { currentNode: 'b', visited: [visit('a'), visit('b')] };
    const back = advance(graph, base, { toNode: 'a', conditionCode: 'chua-nghe', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'gọi lại' }, '2026-12-02T01:00:00.000Z');
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.progress.currentNode).toBe('a');
      expect(back.progress.visited).toHaveLength(3);
      expect(back.progress.visited[2].conditionCode).toBe('chua-nghe');
    }
  });

  it('advance từ chối cạnh không xuất phát từ nút hiện tại, sai điều kiện hoặc nút không tồn tại', () => {
    const base = { currentNode: 'a', visited: [visit('a')] };
    const input = { kind: 'REMINDER' as const, delivery: 'NONE' as const, text: '' };
    expect(advance(graph, base, { ...input, toNode: 'c' }, 'x')).toEqual({ ok: false, reason: 'EDGE_NOT_FOUND' });
    expect(advance(graph, { currentNode: 'b', visited: [] }, { ...input, toNode: 'c', conditionCode: 'sai-ma' }, 'x')).toEqual({ ok: false, reason: 'EDGE_NOT_FOUND' });
    expect(advance(graph, base, { ...input, toNode: 'zzz' }, 'x')).toEqual({ ok: false, reason: 'NODE_NOT_FOUND' });
  });

  it('chịu được vòng tự trỏ và 2 nút trỏ nhau', () => {
    const loop = { startNode: 'x', nodes: [node('x'), node('y')], edges: [edge('x', 'x'), edge('x', 'y'), edge('y', 'x')] };
    expect(reachableFromStart(loop)).toEqual(new Set(['x', 'y']));
    expect(progressPercent(loop, { currentNode: 'x', visited: [visit('x'), visit('x')] })).toBe(50);
  });
});

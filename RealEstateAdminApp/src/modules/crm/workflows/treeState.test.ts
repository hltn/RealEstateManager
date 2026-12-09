/** Trạng thái hiển thị của cây: nút đã qua/đang ở/bước kế, cạnh đã đi, thứ tự đọc và tìm nút. */
import { describe, expect, it } from 'vitest';
import { buildNodeStates, edgePairKey, nextEdgePairs, orderNodesForReading, searchNodes, traversedEdgePairs, type TreeGraph, type TreeProgress } from './treeState';

const node = (code: string, title = code) => ({ code, title, kind: 'TASK' as const, steps: [], templates: [], situations: [] });
const edge = (from: string, to: string, order = 0) => ({ from, to, label: `${from} -> ${to}`, order });
const entry = (nodeCode: string) => ({ nodeCode, at: '2026-12-01T09:00:00+07:00', kind: 'REMINDER' as const, delivery: 'NOTIFIED' as const, text: '' });

// a -> b -> c -> a (vòng), b -> d, e không nối tới được.
const graph: TreeGraph = {
  startNode: 'a',
  nodes: [node('a', 'Gọi khách'), node('b', 'Đặt lịch'), node('c', 'Chờ phản hồi'), node('d', 'Kết thúc'), node('e', 'Lạc đảo')],
  edges: [edge('a', 'b'), edge('b', 'c', 0), edge('b', 'd', 1), edge('c', 'a')],
};
// `visited` chỉ ghi nút ĐÃ ĐẾN: nút bắt đầu `a` là điểm xuất phát ngầm, đi a -> b -> c.
const progress: TreeProgress = { currentNode: 'c', visited: [entry('b'), entry('c')] };

describe('buildNodeStates', () => {
  it('không có tiến độ: mọi nút "chưa tới"', () => {
    const states = buildNodeStates(graph, null);
    graph.nodes.forEach((item) => expect(states.get(item.code)).toEqual({ status: 'IDLE', visitCount: 0 }));
  });

  it('đang ở > bước kế > đã qua; cạnh quay lại làm nút đã qua thành bước kế nhưng vẫn giữ số lần qua', () => {
    const states = buildNodeStates(graph, progress);
    expect(states.get('c')?.status).toBe('CURRENT');
    expect(states.get('a')).toEqual({ status: 'NEXT', visitCount: 0 }); // c -> a là cạnh vòng; nút bắt đầu chưa có mục visited
    expect(states.get('b')?.status).toBe('VISITED');
    expect(states.get('d')?.status).toBe('IDLE');
  });

  it('đếm số lần đi qua khi chu trình lặp', () => {
    const looped: TreeProgress = { currentNode: 'b', visited: [entry('b'), entry('c'), entry('a'), entry('b')] };
    expect(buildNodeStates(graph, looped).get('b')?.visitCount).toBe(2);
  });
});

describe('cạnh đã đi / cạnh bước kế', () => {
  it('đi theo thứ tự đã qua, bắt đầu từ nút bắt đầu (điểm xuất phát ngầm)', () => {
    expect(traversedEdgePairs(graph, progress)).toEqual(new Set([edgePairKey('a', 'b'), edgePairKey('b', 'c')]));
    expect(traversedEdgePairs(graph, null).size).toBe(0);
  });

  it('cạnh bước kế là các cạnh ra từ nút hiện tại', () => {
    expect(nextEdgePairs(graph, progress)).toEqual(new Set([edgePairKey('c', 'a')]));
  });
});

describe('orderNodesForReading', () => {
  it('duyệt theo chiều rộng từ nút bắt đầu (theo order cạnh), nút không nối tới được xếp cuối, không lặp dù có vòng', () => {
    expect(orderNodesForReading(graph).map((item) => item.code)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('searchNodes', () => {
  it('khớp mã đúng trước, rồi mã bắt đầu bằng, rồi tiêu đề; không phân biệt dấu/hoa thường', () => {
    expect(searchNodes(graph, 'A')[0].code).toBe('a'); // khớp mã đúng xếp trước các nút chỉ có "a" trong tiêu đề
    expect(searchNodes(graph, 'dat lich').map((item) => item.code)).toEqual(['b']);
    expect(searchNodes(graph, 'CHO PHAN HOI').map((item) => item.code)).toEqual(['c']);
    expect(searchNodes(graph, 'ket thuc').map((item) => item.code)).toEqual(['d']);
  });

  it('chuỗi rỗng không trả gì, giới hạn số kết quả', () => {
    expect(searchNodes(graph, '   ')).toEqual([]);
    expect(searchNodes({ ...graph, nodes: Array.from({ length: 30 }, (_, index) => node(`n${index}`)) }, 'n', 5)).toHaveLength(5);
  });
});

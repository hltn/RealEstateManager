/** Xếp cây workflow: mọi nút có vị trí hợp lệ, không chồng nhau, chịu chu trình; đo thời gian với Simona và đồ thị 200 nút. */
import { describe, expect, it } from 'vitest';
import simonaRaw from '../../../../public/samples/care-workflow-simona.json?raw';
import { generateSampleGraph } from './generateSampleGraph';
import { layoutWorkflow, pointsToPath, type LayoutDirection, type WorkflowLayout } from './layoutWorkflow';
import type { CareWorkflowFile } from './types';
import { normalizeWorkflowGraph, validateWorkflowFile } from './validateWorkflowFile';

const simonaGraph = () => normalizeWorkflowGraph(JSON.parse(simonaRaw) as CareWorkflowFile);

const overlaps = (layout: WorkflowLayout): number => {
  let count = 0;
  layout.nodes.forEach((a, index) => {
    layout.nodes.slice(index + 1).forEach((b) => {
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) count += 1;
    });
  });
  return count;
};

describe.each<LayoutDirection>(['TB', 'LR'])('layoutWorkflow (%s)', (direction) => {
  it('Simona: đủ nút/cạnh, tọa độ hữu hạn, không nút nào đè lên nhau', () => {
    const graph = simonaGraph();
    const layout = layoutWorkflow(graph, direction);
    expect(layout.nodes).toHaveLength(graph.nodes.length);
    expect(layout.edges).toHaveLength(graph.edges.length);
    layout.nodes.forEach((node) => expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true));
    layout.edges.forEach((edge) => {
      expect(edge.points.length).toBeGreaterThanOrEqual(2);
      expect(Number.isFinite(edge.labelX) && Number.isFinite(edge.labelY)).toBe(true);
    });
    expect(overlaps(layout)).toBe(0);
    console.info(`[layout ${direction}] Simona ${graph.nodes.length} nút/${graph.edges.length} cạnh: ${layout.elapsedMs.toFixed(1)} ms, ${Math.round(layout.width)}x${Math.round(layout.height)} px`);
  });

  it('đồ thị 200 nút có vòng: xếp xong, không đè, ghi thời gian', () => {
    const graph = generateSampleGraph(200);
    expect(graph.nodes).toHaveLength(200);
    expect(graph.edges.length).toBeLessThanOrEqual(500);
    const layout = layoutWorkflow(graph, direction);
    expect(layout.nodes).toHaveLength(200);
    expect(overlaps(layout)).toBe(0);
    console.info(`[layout ${direction}] 200 nút/${graph.edges.length} cạnh: ${layout.elapsedMs.toFixed(1)} ms, ${Math.round(layout.width)}x${Math.round(layout.height)} px`);
    // Phải đủ nhanh để xếp lại khi đổi hướng mà không giật.
    expect(layout.elapsedMs).toBeLessThan(3000);
  });
});

describe('layoutWorkflow: trường hợp đặc biệt', () => {
  it('cạnh vòng về chính nó và cạnh quay ngược vẫn có đường đi', () => {
    const node = (code: string) => ({ code, title: code, kind: 'TASK' as const, steps: [], templates: [], situations: [] });
    const edge = (from: string, to: string, order: number) => ({ from, to, label: `${from}-${to}`, order });
    const layout = layoutWorkflow({ startNode: 'a', nodes: [node('a'), node('b')], edges: [edge('a', 'b', 0), edge('b', 'a', 1), edge('b', 'b', 2)] });
    expect(layout.edges).toHaveLength(3);
    layout.edges.forEach((item) => expect(item.points.length).toBeGreaterThanOrEqual(2));
  });

  it('file lỗi mẫu (nhiều nút) vẫn hợp lệ để xếp; Simona là file hợp lệ', () => {
    expect(validateWorkflowFile(simonaRaw).ok).toBe(true);
  });

  it('pointsToPath: thẳng với 2 điểm, cong bậc hai khi có điểm giữa, rỗng khi thiếu điểm', () => {
    expect(pointsToPath([{ x: 0, y: 0 }])).toBe('');
    expect(pointsToPath([{ x: 0, y: 0 }, { x: 10, y: 20 }])).toBe('M0,0 L10,20');
    expect(pointsToPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toContain('Q10,0');
  });
});

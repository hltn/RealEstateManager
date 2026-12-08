import { describe, expect, it } from 'vitest';
import { normalizeWorkflowGraph, validateWorkflowFile } from './validateWorkflowFile';

/** File hợp lệ nhỏ nhất có vòng: a -> b -> a, b -> c(END). */
const valid = () => ({
  schemaVersion: 1,
  name: 'Mẫu',
  startNode: 'a',
  nodes: [
    { code: 'a', title: 'A', kind: 'CALL' },
    { code: 'b', title: 'B', kind: 'DECISION' },
    { code: 'c', title: 'C', kind: 'END' },
  ],
  edges: [
    { from: 'a', to: 'b', label: 'xong' },
    { from: 'b', to: 'a', label: 'chưa nghe máy', condition: { text: 'Không nghe máy', afterDays: 1 } },
    { from: 'b', to: 'c', label: 'đồng ý' },
  ],
});

const run = (value: unknown, fileName?: string) => validateWorkflowFile(typeof value === 'string' ? value : JSON.stringify(value), fileName);
const errorPaths = (result: ReturnType<typeof run>) => (result.ok ? [] : result.errors.map((error) => error.path));

describe('validateWorkflowFile', () => {
  it('file hợp lệ (có vòng, trường danh sách bỏ trống) qua kiểm tra, không cảnh báo', () => {
    const result = run(valid());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings).toEqual([]);
  });

  it('chấp nhận BOM đầu file', () => {
    expect(run(`﻿${JSON.stringify(valid())}`).ok).toBe(true);
  });

  it('không phải JSON -> 415 WORKFLOW_FORMAT_UNSUPPORTED kèm gợi ý chuyển sang JSON', () => {
    const html = run('<!doctype html><html><body>x</body></html>');
    expect(html).toMatchObject({ ok: false, code: 'WORKFLOW_FORMAT_UNSUPPORTED', httpStatus: 415 });
    if (!html.ok) expect(html.hint).toContain('JSON');
    expect(run('{ hỏng')).toMatchObject({ ok: false, httpStatus: 415 });
    expect(run(JSON.stringify(valid()), 'mau.html')).toMatchObject({ ok: false, httpStatus: 415 });
  });

  it('JSON nhưng gốc không phải đối tượng -> 422', () => {
    expect(run('[]')).toMatchObject({ ok: false, httpStatus: 422, errors: [{ path: '' }] });
  });

  it('sai schemaVersion, thiếu startNode', () => {
    const file: Record<string, unknown> = { ...valid(), schemaVersion: 2 };
    delete file.startNode;
    expect(errorPaths(run(file))).toEqual(expect.arrayContaining(['/schemaVersion', '/startNode']));
  });

  it('startNode trỏ tới nút không có', () => {
    expect(errorPaths(run({ ...valid(), startNode: 'zzz' }))).toEqual(['/startNode']);
  });

  it('mã nút sai định dạng hoặc trùng, báo đúng đường dẫn nút thứ hai', () => {
    const file = valid();
    file.nodes[1].code = 'a';
    file.nodes[2].code = 'mã có dấu';
    const result = run(file);
    expect(errorPaths(result)).toEqual(expect.arrayContaining(['/nodes/1/code', '/nodes/2/code']));
  });

  it('kind ngoài danh sách', () => {
    const file = valid();
    (file.nodes[0] as { kind: string }).kind = 'LOOP';
    expect(errorPaths(run(file))).toContain('/nodes/0/kind');
  });

  it('cạnh trỏ tới nút không có: báo /edges/n/to hoặc /from', () => {
    const file = valid();
    file.edges[0].to = 'ghost';
    file.edges[2].from = 'ghost2';
    expect(errorPaths(run(file))).toEqual(expect.arrayContaining(['/edges/0/to', '/edges/2/from']));
  });

  it('condition.code trùng toàn workflow', () => {
    const file = valid();
    (file.edges[0] as Record<string, unknown>).condition = { code: 'x.C1', text: 'một' };
    (file.edges[2] as Record<string, unknown>).condition = { code: 'x.C1', text: 'hai' };
    expect(errorPaths(run(file))).toEqual(['/edges/2/condition/code']);
  });

  it('trường lạ bị từ chối ở mọi cấp', () => {
    const file = valid() as Record<string, unknown> & { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[] };
    file.extra = 1;
    file.nodes[0].script = 'alert(1)';
    file.edges[1].weight = 3;
    expect(errorPaths(run(file))).toEqual(expect.arrayContaining(['/extra', '/nodes/0/script', '/edges/1/weight']));
  });

  it('khóa __proto__ / constructor bị từ chối, kể cả lồng sâu', () => {
    const text = '{"schemaVersion":1,"name":"x","startNode":"a","nodes":[{"code":"a","title":"A","kind":"END","__proto__":{"admin":true}}],"edges":[],"constructor":{"x":1}}';
    expect(errorPaths(run(text))).toEqual(expect.arrayContaining(['/nodes/0/__proto__', '/constructor']));
  });

  it('quá 200 nút / 500 cạnh / 2 MB bị chặn', () => {
    const many = valid();
    many.nodes = Array.from({ length: 201 }, (_, i) => ({ code: `n${i}`, title: 'N', kind: 'TASK' }));
    many.startNode = 'n0';
    many.edges = [];
    expect(errorPaths(run(many))).toContain('/nodes');

    const edges = { ...valid(), edges: Array.from({ length: 501 }, () => ({ from: 'a', to: 'b', label: 'x' })) };
    expect(errorPaths(run(edges))).toContain('/edges');

    const big = { ...valid(), description: 'x'.repeat(2 * 1024 * 1024 + 10) };
    expect(run(big)).toMatchObject({ ok: false, httpStatus: 422, errors: [{ path: '', message: expect.stringContaining('2 MB') }] });
  });

  it('chuỗi quá dài / sai kiểu', () => {
    const file = valid();
    (file.nodes[0] as Record<string, unknown>).title = 'x'.repeat(201);
    (file.nodes[1] as Record<string, unknown>).steps = 'không phải mảng';
    expect(errorPaths(run(file))).toEqual(expect.arrayContaining(['/nodes/0/title', '/nodes/1/steps']));
  });

  it('cảnh báo (không chặn): nút mồ côi, không có END/GOAL, MEETING không có cạnh ra', () => {
    const file = valid();
    file.nodes[2].kind = 'MEETING';
    file.nodes.push({ code: 'd', title: 'D', kind: 'TASK' });
    const result = run(file);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const codes = result.warnings.map((warning) => warning.code).sort();
      expect(codes).toEqual(['MEETING_WITHOUT_EXIT', 'NO_TERMINAL_NODE', 'ORPHAN_NODE']);
      expect(result.warnings.find((warning) => warning.code === 'ORPHAN_NODE')?.path).toBe('/nodes/3');
    }
  });

  it('giới hạn lỗi trả về, không làm màn lỗi dài vô tận', () => {
    const file = valid();
    file.nodes = Array.from({ length: 150 }, () => ({ code: '!!', title: 'N', kind: 'TASK' }));
    file.startNode = 'a';
    const result = run(file);
    expect(!result.ok && result.errors.length).toBeLessThanOrEqual(101);
  });
});

describe('normalizeWorkflowGraph', () => {
  it('điền mảng rỗng, order theo vị trí, sinh mã điều kiện <from>.C<n> không đụng mã tường minh', () => {
    const file = valid() as ReturnType<typeof valid> & { edges: Record<string, unknown>[] };
    file.edges.push({ from: 'b', to: 'b', label: 'chờ', condition: { code: 'b.C1', text: 'đã có mã' } });
    const graph = normalizeWorkflowGraph(file as never);
    expect(graph.nodes[0]).toMatchObject({ steps: [], templates: [], situations: [] });
    expect(graph.edges.map((edge) => edge.order)).toEqual([0, 1, 2, 3]);
    // b.C1 đã bị mã tường minh chiếm -> mã sinh ra là b.C2.
    expect(graph.edges[1].condition?.code).toBe('b.C2');
    expect(graph.edges[3].condition?.code).toBe('b.C1');
  });
});

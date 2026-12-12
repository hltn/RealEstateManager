import {
  buildWorkflowWarnings,
  normalizeWorkflowGraph,
  validateWorkflowFile,
} from './workflow-file.validator';
import type { ValidationResult } from './workflow.types';

/** File hợp lệ nhỏ nhất có vòng: N01 -> N02 -> N01, N02 -> N03 (END). */
const valid = () => ({
  schemaVersion: 1,
  name: 'Mẫu',
  startNode: 'N01',
  nodes: [
    { code: 'N01', title: 'A', kind: 'CALL' },
    { code: 'N02', title: 'B', kind: 'DECISION' },
    { code: 'N03', title: 'C', kind: 'END' },
  ] as Record<string, unknown>[],
  edges: [
    { from: 'N01', to: 'N02', label: 'xong' },
    {
      from: 'N02',
      to: 'N01',
      label: 'chưa nghe máy',
      condition: { text: 'Không nghe máy', afterDays: 1 },
    },
    { from: 'N02', to: 'N03', label: 'đồng ý' },
  ] as Record<string, unknown>[],
});

const run = (value: unknown, fileName?: string): ValidationResult =>
  validateWorkflowFile(
    typeof value === 'string' ? value : JSON.stringify(value),
    fileName,
  );
const errorPaths = (result: ValidationResult): string[] =>
  result.ok ? [] : result.errors.map((error) => error.path);

describe('validateWorkflowFile', () => {
  it('file hợp lệ (có vòng, trường danh sách bỏ trống) qua kiểm tra, không cảnh báo', () => {
    const result = run(valid());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings).toEqual([]);
  });

  it('chấp nhận BOM đầu file', () => {
    expect(run(`\uFEFF${JSON.stringify(valid())}`).ok).toBe(true);
  });

  it('không phải JSON thì 415 WORKFLOW_FORMAT_UNSUPPORTED kèm gợi ý chuyển sang JSON', () => {
    const html = run('<!doctype html><html><body>x</body></html>');
    expect(html).toMatchObject({
      ok: false,
      code: 'WORKFLOW_FORMAT_UNSUPPORTED',
      httpStatus: 415,
    });
    if (!html.ok) expect(html.hint).toContain('JSON');
    expect(run('{ hỏng')).toMatchObject({ ok: false, httpStatus: 415 });
    expect(run(JSON.stringify(valid()), 'mau.html')).toMatchObject({
      ok: false,
      httpStatus: 415,
    });
    expect(run(JSON.stringify(valid()), 'mau.DOCX')).toMatchObject({
      ok: false,
      httpStatus: 415,
    });
  });

  it('JSON nhưng gốc không phải đối tượng thì 422', () => {
    expect(run('[]')).toMatchObject({
      ok: false,
      httpStatus: 422,
      errors: [{ path: '' }],
    });
    expect(run('"x"')).toMatchObject({ ok: false, httpStatus: 422 });
  });

  it('sai schemaVersion, thiếu startNode', () => {
    const file: Record<string, unknown> = { ...valid(), schemaVersion: 2 };
    delete file.startNode;
    expect(errorPaths(run(file))).toEqual(
      expect.arrayContaining(['/schemaVersion', '/startNode']),
    );
  });

  it('startNode trỏ tới nút không có', () => {
    expect(errorPaths(run({ ...valid(), startNode: 'N99' }))).toEqual([
      '/startNode',
    ]);
  });

  it('mã nút sai định dạng hoặc trùng, báo đúng đường dẫn nút thứ hai', () => {
    const file = valid();
    file.nodes[1].code = 'N01';
    file.nodes[2].code = 'mã có dấu';
    const result = run(file);
    expect(errorPaths(result)).toEqual(
      expect.arrayContaining(['/nodes/1/code', '/nodes/2/code']),
    );
    if (!result.ok) {
      const dup = result.errors.find((e) => e.path === '/nodes/1/code');
      expect(dup?.message).toContain('trùng');
    }
  });

  it('mã nút tự do như `ketban` bị từ chối ở /nodes/<i>/code, kèm thông báo dạng N01', () => {
    const file = valid();
    file.nodes[2].code = 'ketban';
    const result = run(file);
    expect(errorPaths(result)).toContain('/nodes/2/code');
    if (!result.ok) {
      const error = result.errors.find((item) => item.path === '/nodes/2/code');
      expect(error?.message).toContain('N01');
    }
  });

  it('mã điều kiện sai định dạng như `N01.abc` bị từ chối ở /edges/<i>/condition/code', () => {
    const file = valid();
    file.edges[0].condition = { code: 'N01.abc', text: 'cũ' };
    const result = run(file);
    expect(errorPaths(result)).toEqual(['/edges/0/condition/code']);
    if (!result.ok) expect(result.errors[0].message).toContain('#');
  });

  it('kind ngoài danh sách', () => {
    const file = valid();
    file.nodes[0].kind = 'LOOP';
    expect(errorPaths(run(file))).toContain('/nodes/0/kind');
  });

  it('cạnh trỏ tới nút không có: báo /edges/n/to hoặc /from', () => {
    const file = valid();
    file.edges[0].to = 'N98';
    file.edges[2].from = 'N99';
    expect(errorPaths(run(file))).toEqual(
      expect.arrayContaining(['/edges/0/to', '/edges/2/from']),
    );
  });

  it('mã điều kiện trùng toàn workflow', () => {
    const file = valid();
    file.edges[0].condition = { code: 'N01#cho', text: 'một' };
    file.edges[2].condition = { code: 'N01#cho', text: 'hai' };
    expect(errorPaths(run(file))).toEqual(['/edges/2/condition/code']);
  });

  it('mã mẫu tin trùng trong cùng nút', () => {
    const file = valid();
    file.nodes[0].templates = [
      { code: 'Z1', text: 'a' },
      { code: 'Z1', text: 'b' },
    ];
    expect(errorPaths(run(file))).toEqual(['/nodes/0/templates/1/code']);
  });

  it('trường lạ bị từ chối ở mọi cấp', () => {
    const file = valid() as ReturnType<typeof valid> & Record<string, unknown>;
    file.extra = 1;
    file.nodes[0].script = 'alert(1)';
    file.edges[1].weight = 3;
    file.nodes[1].templates = [{ code: 'Z1', text: 'a', hack: true }];
    expect(errorPaths(run(file))).toEqual(
      expect.arrayContaining([
        '/extra',
        '/nodes/0/script',
        '/edges/1/weight',
        '/nodes/1/templates/0/hack',
      ]),
    );
  });

  it('khóa __proto__ và constructor bị từ chối, kể cả lồng sâu', () => {
    const text =
      '{"schemaVersion":1,"name":"x","startNode":"N01","nodes":[{"code":"N01","title":"A","kind":"END","__proto__":{"admin":true}}],"edges":[],"constructor":{"x":1}}';
    const paths = errorPaths(run(text));
    expect(paths).toEqual(
      expect.arrayContaining(['/nodes/0/__proto__', '/constructor']),
    );
    // Không báo trùng thành "trường lạ".
    expect(paths.filter((p) => p === '/constructor')).toHaveLength(1);
  });

  it('quá 200 nút, 500 cạnh, 2 MB bị chặn', () => {
    const many = valid();
    many.nodes = Array.from({ length: 201 }, (_, i) => ({
      code: `N${String(i + 1).padStart(3, '0')}`,
      title: 'N',
      kind: 'TASK',
    }));
    many.startNode = 'N001';
    many.edges = [];
    expect(errorPaths(run(many))).toContain('/nodes');

    const edges = {
      ...valid(),
      edges: Array.from({ length: 501 }, () => ({
        from: 'N01',
        to: 'N02',
        label: 'x',
      })),
    };
    expect(errorPaths(run(edges))).toContain('/edges');

    const big = { ...valid(), description: 'x'.repeat(2 * 1024 * 1024 + 10) };
    expect(run(big)).toMatchObject({
      ok: false,
      httpStatus: 422,
      errors: [{ path: '', message: expect.stringContaining('2 MB') }],
    });
  });

  it('chuỗi quá dài, sai kiểu, số ngoài khoảng', () => {
    const file = valid();
    file.nodes[0].title = 'x'.repeat(201);
    file.nodes[1].steps = 'không phải mảng';
    file.nodes[2].dayOffset = 4000;
    file.edges[0].order = 1.5;
    expect(errorPaths(run(file))).toEqual(
      expect.arrayContaining([
        '/nodes/0/title',
        '/nodes/1/steps',
        '/nodes/2/dayOffset',
        '/edges/0/order',
      ]),
    );
  });

  it('thiếu trường bắt buộc báo đúng đường dẫn', () => {
    const file = valid();
    delete file.nodes[0].title;
    delete file.edges[0].label;
    expect(errorPaths(run(file))).toEqual(
      expect.arrayContaining(['/nodes/0/title', '/edges/0/label']),
    );
  });

  it('chuỗi chỉ gồm ký tự điều khiển bị coi là rỗng, ký tự điều khiển trong nội dung bị bỏ', () => {
    const empty = valid();
    empty.nodes[0].title = '\u0000\u0007';
    expect(errorPaths(run(empty))).toContain('/nodes/0/title');

    const dirty = valid();
    dirty.nodes[0].title = 'A\u0000B';
    const result = run(dirty);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.file.nodes[0].title).toBe('AB');
  });

  it('cảnh báo (không chặn): nút mồ côi, không có END hay GOAL, MEETING không có cạnh ra', () => {
    const file = valid();
    file.nodes[2].kind = 'MEETING';
    file.nodes.push({ code: 'N04', title: 'D', kind: 'TASK' });
    const result = run(file);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const codes = result.warnings.map((warning) => warning.code).sort();
      expect(codes).toEqual([
        'MEETING_WITHOUT_EXIT',
        'NO_TERMINAL_NODE',
        'ORPHAN_NODE',
      ]);
      expect(
        result.warnings.find(
          (warning) => String(warning.code) === 'ORPHAN_NODE',
        )?.path,
      ).toBe('/nodes/3');
    }
  });

  it('giới hạn số lỗi trả về, không làm phản hồi dài vô tận', () => {
    const file = valid();
    file.nodes = Array.from({ length: 150 }, () => ({
      code: '!!',
      title: 'N',
      kind: 'TASK',
    }));
    file.startNode = 'N01';
    const result = run(file);
    expect(!result.ok && result.errors.length).toBeLessThanOrEqual(101);
  });

  it('file lỗi vẫn kèm cảnh báo nút mồ côi để sửa một lượt', () => {
    const file = valid();
    file.nodes.push({ code: 'N04', title: 'D', kind: 'TASK' });
    file.edges[0].to = 'N99';
    const result = run(file);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.warnings?.map((w) => w.code)).toContain('ORPHAN_NODE');
    }
  });
});

describe('normalizeWorkflowGraph', () => {
  it('điền mảng rỗng, order theo vị trí, sinh mã điều kiện <from>#c<n> không đụng mã tường minh', () => {
    const file = valid();
    file.edges.push({
      from: 'N02',
      to: 'N02',
      label: 'chờ',
      condition: { code: 'N02#c1', text: 'đã có mã' },
    });
    const graph = normalizeWorkflowGraph(file as never);
    expect(graph.nodes[0]).toMatchObject({
      steps: [],
      templates: [],
      situations: [],
    });
    expect(graph.edges.map((edge) => edge.order)).toEqual([0, 1, 2, 3]);
    // N02#c1 đã bị mã tường minh chiếm nên mã sinh ra là N02#c2.
    expect(graph.edges[1].condition?.code).toBe('N02#c2');
    expect(graph.edges[3].condition?.code).toBe('N02#c1');
  });
});

describe('buildWorkflowWarnings', () => {
  it('không báo nút mồ côi khi đồ thị có vòng nhưng với tới hết', () => {
    const graph = normalizeWorkflowGraph(valid() as never);
    expect(buildWorkflowWarnings(graph)).toEqual([]);
  });
});

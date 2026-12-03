import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOOLS, inputShape, type ToolDef } from '../src/tools.js';

interface Snapshot {
  paths: Record<string, Record<string, { query: string[] }>>;
}
const snapshot = JSON.parse(
  readFileSync(new URL('../openapi.snapshot.json', import.meta.url), 'utf8'),
) as Snapshot;

const API_PREFIX = '/api/v1';
const toOpenApiPath = (path: string) =>
  `${API_PREFIX}${path.replace(/:(\w+)/g, '{$1}')}`;

describe('khóa 1: không tool nào ánh xạ tới DELETE hay phương thức ghi', () => {
  it('mọi tool là GET với scope READ', () => {
    for (const tool of TOOLS) {
      expect(tool.method, tool.name).toBe('GET');
      expect(tool.scope, tool.name).toBe('READ');
    }
  });

  it('kiểu ToolDef không cho phép DELETE/POST lọt vào bảng (kiểm bằng tsc trong `npm run lint`)', () => {
    const base = TOOLS[0];
    // @ts-expect-error method chỉ được là 'GET' ở Đợt 1
    const _delete: ToolDef = { ...base, method: 'DELETE' };
    // @ts-expect-error method chỉ được là 'GET' ở Đợt 1
    const _post: ToolDef = { ...base, method: 'POST' };
    // @ts-expect-error scope chỉ được là 'READ' ở Đợt 1
    const _write: ToolDef = { ...base, scope: 'WRITE_CARE_LOG' };
    expect([_delete, _post, _write]).toHaveLength(3);
  });

  it('không có tool nào chạm vùng cấm của plan mục 4', () => {
    const forbidden =
      /phone-views|national-id|data-consent|workflow|news-manager|\/config|publish|\/users|\/teams|\/auth|bulk|restor|lifecycle|anonymi/i;
    for (const tool of TOOLS) {
      expect(tool.path, tool.name).not.toMatch(forbidden);
      expect(tool.name, tool.name).not.toMatch(
        /^(create|update|delete|publish|reveal|restore|propose)_/,
      );
    }
  });
});

describe('khóa 2: mọi tool trỏ tới route có thật trong Swagger của backend', () => {
  it.each(TOOLS.map((t) => [t.name, t] as const))(
    '%s có GET %s trong openapi.snapshot.json, với đủ tham số query đã khai báo',
    (_name, tool) => {
      const route = snapshot.paths[toOpenApiPath(tool.path)];
      expect(
        route,
        `thiếu đường dẫn ${toOpenApiPath(tool.path)}`,
      ).toBeDefined();
      const operation = route?.get;
      expect(operation, `đường dẫn có nhưng không có GET`).toBeDefined();
      // Backend dùng forbidNonWhitelisted: một tên query lệch sẽ làm tool gãy ngay ở lần gọi đầu.
      const known = new Set(operation?.query);
      for (const key of Object.keys(tool.query.shape)) {
        expect(known.has(key), `query "${key}" không có trong Swagger`).toBe(
          true,
        );
      }
    },
  );
});

describe('tính nhất quán của bảng', () => {
  it('tên tool là duy nhất', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('pathParams khớp đúng các :tham-số trong path và không trùng tên query', () => {
    for (const tool of TOOLS) {
      const inPath = [...tool.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
      expect([...tool.pathParams], tool.name).toEqual(inPath);
      for (const param of tool.pathParams) {
        expect(Object.keys(tool.query.shape), tool.name).not.toContain(param);
      }
      expect(Object.keys(inputShape(tool)).length).toBeGreaterThanOrEqual(
        tool.pathParams.length,
      );
    }
  });

  it('limit bị chặn ở trần phía MCP', () => {
    const list = TOOLS.find((t) => t.name === 'list_customers');
    const schema = list?.query.shape.limit;
    expect(schema?.safeParse(50).success).toBe(true);
    expect(schema?.safeParse(51).success).toBe(false);
  });
});

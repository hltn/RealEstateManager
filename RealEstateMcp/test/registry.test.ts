import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  TOOLS,
  inputShape,
  isWriteTool,
  type ReadToolDef,
  type ToolDef,
  type WriteToolDef,
} from '../src/tools.js';

interface Snapshot {
  paths: Record<string, Record<string, { query: string[] } | undefined>>;
}
const snapshot = JSON.parse(
  readFileSync(new URL('../openapi.snapshot.json', import.meta.url), 'utf8'),
) as Snapshot;

const API_PREFIX = '/api/v1';
const toOpenApiPath = (path: string) =>
  `${API_PREFIX}${path.replace(/:(\w+)/g, '{$1}')}`;

/** Danh sách cho phép tool GHI (tên → route). Thêm tool ghi mới phải sửa cả đây lẫn kiểu `WriteToolDef`, nên không lọt lặng lẽ. */
const ALLOWED_WRITES: Record<string, string> = {
  create_care_log: 'POST /crm/customers/:id/care-logs',
  create_reminder: 'POST /crm/reminders',
  send_care_notice: 'POST /crm/customers/:id/workflow/steps',
  create_care_appointment: 'POST /crm/customers/:id/workflow/appointments',
};
/** Scope của từng tool ghi: tool ghi mới phải khai ở đây, không có scope mặc định. */
const WRITE_SCOPES: Record<string, string> = {
  create_care_log: 'WRITE_CARE_LOG',
  create_reminder: 'PROPOSE',
  send_care_notice: 'PROPOSE',
  create_care_appointment: 'WRITE_APPOINTMENT',
};
const READ_TOOLS = TOOLS.filter(
  (t): t is Extract<typeof t, ReadToolDef> => t.method === 'GET',
);
const WRITE_TOOLS = TOOLS.filter(
  (t): t is Extract<typeof t, WriteToolDef> => t.method === 'POST',
);

describe('khóa 1: không DELETE/PUT/PATCH; chỉ tool ghi trong danh sách cho phép mới được POST', () => {
  it('mọi tool là GET (scope READ) hoặc POST nằm trong danh sách cho phép (đúng scope đã khai, idempotent)', () => {
    for (const tool of TOOLS) {
      expect(['GET', 'POST'], tool.name).toContain(tool.method);
      if (tool.method === 'GET') {
        expect(tool.scope, tool.name).toBe('READ');
      } else {
        expect(tool.scope, tool.name).toBe(WRITE_SCOPES[tool.name]);
        expect(tool.idempotent, tool.name).toBe(true);
        expect(`${tool.method} ${tool.path}`, tool.name).toBe(
          ALLOWED_WRITES[tool.name],
        );
      }
    }
    expect(WRITE_TOOLS.map((t) => t.name).sort()).toEqual(
      Object.keys(ALLOWED_WRITES).sort(),
    );
    expect(READ_TOOLS.length + WRITE_TOOLS.length).toBe(TOOLS.length);
  });

  it('kiểu ToolDef không cho DELETE/PUT/PATCH, tool ghi thiếu idempotent, hay trộn scope/method (kiểm bằng tsc trong `npm run lint`)', () => {
    const read = READ_TOOLS[0];
    const write = WRITE_TOOLS[0];
    // @ts-expect-error DELETE không biểu diễn được (tool đọc)
    const _readDelete: ToolDef = { ...read, method: 'DELETE' };
    // @ts-expect-error tool đọc không được tự đổi sang POST (thiếu body/idempotent)
    const _readPost: ToolDef = { ...read, method: 'POST' };
    // @ts-expect-error tool đọc không mượn scope ghi
    const _readWrite: ToolDef = { ...read, scope: 'WRITE_CARE_LOG' };
    // @ts-expect-error DELETE không biểu diễn được (tool ghi)
    const _writeDelete: ToolDef = { ...write, method: 'DELETE' };
    // @ts-expect-error PUT không biểu diễn được
    const _writePut: ToolDef = { ...write, method: 'PUT' };
    // @ts-expect-error PATCH không biểu diễn được
    const _writePatch: ToolDef = { ...write, method: 'PATCH' };
    // @ts-expect-error tool ghi bắt buộc idempotent: true
    const _writeNoIdem: ToolDef = { ...write, idempotent: false };
    // @ts-expect-error tool ghi không mượn scope READ
    const _writeRead: ToolDef = { ...write, scope: 'READ' };
    expect([
      _readDelete,
      _readPost,
      _readWrite,
      _writeDelete,
      _writePut,
      _writePatch,
      _writeNoIdem,
      _writeRead,
    ]).toHaveLength(8);
  });

  it('không có tool nào chạm vùng cấm của plan mục 4; chỉ tool ghi được phép mang tiền tố create_/send_', () => {
    const forbidden =
      /phone-views|national-id|data-consent|\/crm\/workflows|news-manager|\/config|publish|\/users|\/teams|\/auth|bulk|restor|lifecycle|anonymi/i;
    for (const tool of TOOLS) {
      expect(tool.path, tool.name).not.toMatch(forbidden);
      expect(tool.name, tool.name).not.toMatch(
        /^(update|delete|publish|reveal|restore|confirm|reject|approve|propose)_/,
      );
      if (/^(create|send)_/.test(tool.name)) {
        expect(Object.keys(ALLOWED_WRITES), tool.name).toContain(tool.name);
      }
    }
  });
});

describe('khóa 2: mọi tool trỏ tới route + method có thật trong Swagger của backend', () => {
  it.each(TOOLS.map((t) => [t.name, t] as const))(
    '%s có route đúng method trong openapi.snapshot.json, với đủ tham số query đã khai báo',
    (_name, tool) => {
      const route = snapshot.paths[toOpenApiPath(tool.path)];
      expect(
        route,
        `thiếu đường dẫn ${toOpenApiPath(tool.path)}`,
      ).toBeDefined();
      const operation = route?.[tool.method.toLowerCase()];
      expect(
        operation,
        `đường dẫn có nhưng không có ${tool.method}`,
      ).toBeDefined();
      if (isWriteTool(tool)) return; // thân JSON không có trong snapshot; bước verify:e2e gọi thật để bắt lệch trường.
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
      const fields = Object.keys(
        isWriteTool(tool) ? tool.body.shape : tool.query.shape,
      );
      for (const param of tool.pathParams) {
        expect(fields, tool.name).not.toContain(param);
      }
      // `idempotencyKey` do MCP thêm cho tool ghi: không được trùng trường thân của backend.
      if (isWriteTool(tool)) expect(fields).not.toContain('idempotencyKey');
      expect(Object.keys(inputShape(tool)).length).toBeGreaterThanOrEqual(
        tool.pathParams.length,
      );
    }
  });

  it('workflow: chỉ route theo khách (agent được phép), tuyệt đối không có route quản trị /crm/workflows hay agent-care', () => {
    const workflowTools = TOOLS.filter((t) => /\/workflow/.test(t.path));
    expect(workflowTools.map((t) => `${t.method} ${t.path}`).sort()).toEqual([
      'GET /crm/customers/:id/workflow',
      'POST /crm/customers/:id/workflow/appointments',
      'POST /crm/customers/:id/workflow/steps',
    ]);
    expect(TOOLS.some((t) => /agent-care|switch-version/.test(t.path))).toBe(
      false,
    );
  });

  it('agentCare có ở list_customers và count_customers (cùng bộ lọc), kiểu boolean', () => {
    for (const name of ['list_customers', 'count_customers']) {
      const tool = READ_TOOLS.find((t) => t.name === name);
      // Mỗi tool đọc có shape riêng nên `.agentCare` không nằm trong kiểu chung; ép về dạng tra theo tên.
      const shape = tool?.query.shape as Record<string, z.ZodType> | undefined;
      const schema = shape?.agentCare;
      expect(schema?.safeParse(true).success, name).toBe(true);
      expect(schema?.safeParse('true').success, name).toBe(false);
    }
  });

  it('limit bị chặn ở trần phía MCP', () => {
    const list = READ_TOOLS.find((t) => t.name === 'list_customers');
    const schema = list?.query.shape.limit;
    expect(schema?.safeParse(50).success).toBe(true);
    expect(schema?.safeParse(51).success).toBe(false);
  });
});

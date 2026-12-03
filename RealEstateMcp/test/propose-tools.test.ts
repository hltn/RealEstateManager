import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '../src/errors.js';
import { executeTool, type ToolBackend } from '../src/execute.js';
import { createMcpServer } from '../src/server.js';
import { TOOLS } from '../src/tools.js';

const find = (name: string) => {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`không có tool ${name}`);
  return found;
};
const status = find('propose_customer_status_change');
const criteria = find('propose_customer_criteria_change');
const appointment = find('propose_appointment');
const list = find('list_proposals');

const CUSTOMER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const REASON = 'Khách vừa nhắn muốn được tư vấn thêm về căn hộ';
const STATUS_ARGS = {
  customerId: CUSTOMER,
  statusCode: 'NET',
  version: 3,
  reason: REASON,
};
const CRITERIA_ARGS = {
  customerId: CUSTOMER,
  version: 3,
  demand: { isDone: true, description: 'Căn 2 phòng ngủ' },
  reason: REASON,
};
const APPOINTMENT_ARGS = {
  customerId: CUSTOMER,
  type: 'SITE_VISIT',
  startAt: '2099-01-05T03:00:00.000Z',
  title: 'Xem nhà mẫu',
  reason: REASON,
};
const created = { data: { id: 'p1', status: 'PENDING' } };
const textOf = (result: { content: unknown }) =>
  (result.content as { text: string }[])[0]?.text ?? '';

type Post = ReturnType<typeof vi.fn>;
const backend = (scopes: string[], post: Post = vi.fn(() => created)) => {
  const get = vi.fn(() => Promise.resolve({ data: [], meta: { total: 0 } }));
  const be = {
    getScopes: vi.fn(() => Promise.resolve(scopes)),
    get,
    post: post as unknown as ToolBackend['post'],
  };
  return { be: be as ToolBackend, get, post };
};
const sent = (post: Post) =>
  post.mock.calls as unknown as [string, Record<string, unknown>, string][];

describe('tool đề xuất: dựng thân { kind, customerId, payload, reason } đúng DTO của backend', () => {
  it.each([
    [
      status,
      STATUS_ARGS,
      {
        kind: 'CUSTOMER_STATUS',
        customerId: CUSTOMER,
        payload: { statusCode: 'NET', version: 3 },
        reason: REASON,
      },
    ],
    [
      criteria,
      CRITERIA_ARGS,
      {
        kind: 'CUSTOMER_CRITERIA',
        customerId: CUSTOMER,
        payload: {
          version: 3,
          demand: { isDone: true, description: 'Căn 2 phòng ngủ' },
        },
        reason: REASON,
      },
    ],
    [
      appointment,
      APPOINTMENT_ARGS,
      {
        kind: 'APPOINTMENT',
        customerId: CUSTOMER,
        payload: {
          type: 'SITE_VISIT',
          startAt: '2099-01-05T03:00:00.000Z',
          title: 'Xem nhà mẫu',
        },
        reason: REASON,
      },
    ],
  ])(
    '%#: POST /crm/agent-proposals với thân đã gói payload, khóa UUID',
    async (tool, args, expected) => {
      const { be, post } = backend(['PROPOSE']);
      const result = await executeTool(tool, args, be);
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(textOf(result))).toEqual(created);
      const [call] = sent(post);
      expect(call?.[0]).toBe('/crm/agent-proposals');
      expect(call?.[1]).toEqual(expected);
      expect(call?.[2]).toMatch(/^[0-9a-f-]{36}$/);
    },
  );

  it('khóa của harness được giữ nguyên; trường lạ (kind, status, decidedBy) bị bỏ, AI không tự gán kind', async () => {
    const { be, post } = backend(['PROPOSE']);
    await executeTool(
      status,
      {
        ...STATUS_ARGS,
        idempotencyKey: 'harness-key-0001',
        kind: 'APPOINTMENT',
        status: 'CONFIRMED',
        decidedBy: 'x',
      },
      be,
    );
    const [call] = sent(post);
    expect(call?.[2]).toBe('harness-key-0001');
    expect(call?.[1]).toMatchObject({ kind: 'CUSTOMER_STATUS' });
    expect(JSON.stringify(call?.[1])).not.toContain('CONFIRMED');
    expect(call?.[1]).not.toHaveProperty('status');
  });

  it('đầu vào sai bị chặn trước khi gọi backend (MCP_INPUT_INVALID), token trong lý do không lọt', async () => {
    const { be, post } = backend(['PROPOSE']);
    const cases: Array<[typeof status, Record<string, unknown>]> = [
      [status, { ...STATUS_ARGS, reason: '' }],
      [status, { ...STATUS_ARGS, reason: 'x'.repeat(501) }],
      [status, { ...STATUS_ARGS, reason: `dùng rem_${'Zz9_'.repeat(10)} nhé` }],
      [status, { ...STATUS_ARGS, version: -1 }],
      [status, { ...STATUS_ARGS, statusCode: 'a b' }],
      [status, { ...STATUS_ARGS, customerId: '../../auth/logout' }],
      [status, { customerId: CUSTOMER, statusCode: 'NET', reason: REASON }],
      [appointment, { ...APPOINTMENT_ARGS, startAt: 'ngày mai' }],
      [appointment, { ...APPOINTMENT_ARGS, type: 'PARTY' }],
    ];
    for (const [tool, args] of cases) {
      const result = await executeTool(tool, args, be);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(JSON.parse(textOf(result))).toMatchObject({
        errorCode: 'MCP_INPUT_INVALID',
      });
      expect(textOf(result)).not.toContain('Zz9_Zz9_');
    }
    expect(post).not.toHaveBeenCalled();
  });

  it.each([[['READ']], [['READ', 'WRITE_CARE_LOG']]])(
    'credential %j không có scope PROPOSE: MCP_SCOPE_DENIED, KHÔNG gọi backend',
    async (scopes) => {
      for (const [tool, args] of [
        [status, STATUS_ARGS],
        [criteria, CRITERIA_ARGS],
        [appointment, APPOINTMENT_ARGS],
      ] as const) {
        const { be, get, post } = backend(scopes);
        const result = await executeTool(tool, args, be);
        expect(JSON.parse(textOf(result))).toMatchObject({
          errorCode: 'MCP_SCOPE_DENIED',
        });
        expect(post).not.toHaveBeenCalled();
        expect(get).not.toHaveBeenCalled();
      }
    },
  );

  it('ErrorCode của backend (400/404/409/429) được chuyển nguyên, mỗi lỗi chỉ một lần gọi', async () => {
    for (const [code, statusCode] of [
      ['VALIDATION_FAILED', 400],
      ['CUSTOMER_NOT_FOUND', 404],
      ['VERSION_CONFLICT', 409],
      ['AGENT_PROPOSAL_LIMIT_EXCEEDED', 409],
      ['RATE_LIMITED', 429],
    ] as const) {
      const { be, post } = backend(
        ['PROPOSE'],
        vi.fn(() =>
          Promise.reject(new BackendError(statusCode, code, 'Lỗi gốc')),
        ),
      );
      const result = await executeTool(status, STATUS_ARGS, be);
      expect(JSON.parse(textOf(result))).toMatchObject({
        statusCode,
        errorCode: code,
      });
      expect(post).toHaveBeenCalledTimes(1);
    }
  });
});

describe('list_proposals', () => {
  it('cần scope READ: PROPOSE đơn lẻ bị từ chối; có READ thì GET /crm/agent-proposals với query đã khai', async () => {
    const denied = backend(['PROPOSE']);
    const deniedResult = await executeTool(list, {}, denied.be);
    expect(JSON.parse(textOf(deniedResult))).toMatchObject({
      errorCode: 'MCP_SCOPE_DENIED',
    });
    expect(denied.get).not.toHaveBeenCalled();

    const { be, get } = backend(['READ']);
    const result = await executeTool(
      list,
      {
        status: 'PENDING',
        kind: 'APPOINTMENT',
        customerId: CUSTOMER,
        limit: 5,
        unknown: 'x',
      },
      be,
    );
    expect(result.isError).toBeFalsy();
    const [path, query] = get.mock.calls[0] as unknown as [
      string,
      URLSearchParams,
    ];
    expect(path).toBe('/crm/agent-proposals');
    expect(Object.fromEntries(query)).toEqual({
      status: 'PENDING',
      kind: 'APPOINTMENT',
      customerId: CUSTOMER,
      limit: '5',
    });
  });

  it('trạng thái/loại lạ bị chặn ở biên MCP', () => {
    const shape = (list.method === 'GET' ? list.query.shape : {}) as Record<
      string,
      { safeParse: (v: unknown) => { success: boolean } }
    >;
    expect(shape.status?.safeParse('DONE').success).toBe(false);
    expect(shape.kind?.safeParse('DELETE_CUSTOMER').success).toBe(false);
  });
});

describe('mô tả và bề mặt: AI chỉ ĐỀ XUẤT, không có cách xác nhận/từ chối', () => {
  it.each([status, criteria, appointment])(
    '%# mô tả nói rõ chỉ tạo đề xuất, không tự đổi, nhân viên mới xác nhận',
    (tool) => {
      expect(tool.scope).toBe('PROPOSE');
      expect(tool.description).toMatch(/CHỈ TẠO ĐỀ XUẤT/);
      expect(tool.description).toMatch(/KHÔNG tự đổi khách hay lịch hẹn/);
      expect(tool.description).toMatch(/nhân viên xác nhận/);
      expect(tool.description).toMatch(/KHÔNG đưa mật khẩu, token/);
    },
  );

  it('không tool nào trỏ tới confirm/reject, và không có reveal_customer_phone', () => {
    for (const tool of TOOLS) {
      expect(tool.path).not.toMatch(/confirm|reject/);
      expect(tool.name).not.toMatch(/confirm|reject|reveal/);
    }
  });

  it('qua giao thức MCP thật: annotation ghi, schema phẳng (không lộ kind/payload), ghi thành công', async () => {
    const { be, post } = backend(['READ', 'PROPOSE']);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(be).connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    const { tools } = await client.listTools();

    const def = tools.find((t) => t.name === 'propose_customer_status_change');
    expect(def?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(def?.inputSchema.required).toEqual(
      expect.arrayContaining(['customerId', 'statusCode', 'version', 'reason']),
    );
    expect(def?.inputSchema.properties).not.toHaveProperty('kind');
    expect(def?.inputSchema.properties).not.toHaveProperty('payload');
    expect(
      tools.find((t) => t.name === 'list_proposals')?.annotations?.readOnlyHint,
    ).toBe(true);

    const result = await client.callTool({
      name: 'propose_customer_status_change',
      arguments: { ...STATUS_ARGS, idempotencyKey: 'harness-key-0002' },
    });
    expect(result.isError).toBeFalsy();
    expect(post).toHaveBeenCalledWith(
      '/crm/agent-proposals',
      expect.objectContaining({ kind: 'CUSTOMER_STATUS' }),
      'harness-key-0002',
    );
  });
});

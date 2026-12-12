import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '../src/errors.js';
import { executeTool, type ToolBackend } from '../src/execute.js';
import { createMcpServer } from '../src/server.js';
import { TOOLS } from '../src/tools.js';

const find = (name: string) => {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`không có tool ${name}`);
  return tool;
};
const workflowTool = find('get_customer_workflow');
const noticeTool = find('send_care_notice');
const appointmentTool = find('create_care_appointment');

const CUSTOMER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const NOTICE = {
  id: CUSTOMER,
  nodeCode: 'N02',
  kind: 'CARE_MESSAGE',
  delivery: 'NOTIFY_STAFF',
  text: 'Chào anh, em gửi bảng giá dự án như đã hẹn ạ',
};
const APPOINTMENT = {
  id: CUSTOMER,
  nodeCode: 'N07',
  type: 'SITE_VISIT',
  startAt: '2099-01-05T03:00:00.000Z',
  location: 'Văn phòng bán hàng',
};
const textOf = (result: { content: unknown }) =>
  (result.content as { text: string }[])[0]?.text ?? '';

type Fn = ReturnType<typeof vi.fn>;
const backend = (
  scopes: string[],
  opts: { get?: Fn; post?: Fn } = {},
): { be: ToolBackend; get: Fn; post: Fn } => {
  const get = opts.get ?? vi.fn(() => ({ data: { enabled: true } }));
  const post = opts.post ?? vi.fn(() => ({ data: { nodeCode: 'N02' } }));
  return {
    be: {
      getScopes: vi.fn(() => Promise.resolve(scopes)),
      get,
      post,
    } as unknown as ToolBackend,
    get,
    post,
  };
};
const sent = (post: Fn) =>
  post.mock.calls as unknown as [string, Record<string, unknown>, string][];

describe('get_customer_workflow', () => {
  it('chỉ cần READ: GET /crm/customers/:id/workflow, không query', async () => {
    const { be, get, post } = backend(['READ']);
    const result = await executeTool(workflowTool, { id: CUSTOMER }, be);
    expect(result.isError).toBeFalsy();
    expect(get).toHaveBeenCalledTimes(1);
    const [path, query] = get.mock.calls[0] as [string, URLSearchParams];
    expect(path).toBe(`/crm/customers/${CUSTOMER}/workflow`);
    expect(query.toString()).toBe('');
    expect(post).not.toHaveBeenCalled();
  });

  it('thiếu READ thì MCP_SCOPE_DENIED, không gọi backend', async () => {
    const { be, get } = backend(['PROPOSE', 'WRITE_APPOINTMENT']);
    const result = await executeTool(workflowTool, { id: CUSTOMER }, be);
    expect(JSON.parse(textOf(result))).toMatchObject({
      errorCode: 'MCP_SCOPE_DENIED',
    });
    expect(get).not.toHaveBeenCalled();
  });
});

describe('list_customers / count_customers với agentCare', () => {
  it.each([['list_customers'], ['count_customers']])(
    '%s đổi agentCare thành query agentCare=true|false',
    async (name) => {
      for (const value of [true, false]) {
        const { be, get } = backend(['READ']);
        await executeTool(find(name), { agentCare: value }, be);
        const [, query] = get.mock.calls[0] as [string, URLSearchParams];
        expect(query.get('agentCare')).toBe(String(value));
      }
    },
  );

  it('bỏ trống agentCare thì không gửi khóa này', async () => {
    const { be, get } = backend(['READ']);
    await executeTool(find('list_customers'), { limit: 5 }, be);
    const [, query] = get.mock.calls[0] as [string, URLSearchParams];
    expect(query.has('agentCare')).toBe(false);
  });
});

describe('send_care_notice', () => {
  it.each([[['READ']], [['READ', 'WRITE_CARE_LOG']], [['WRITE_APPOINTMENT']]])(
    'credential %j không có PROPOSE: MCP_SCOPE_DENIED, KHÔNG gọi backend',
    async (scopes) => {
      const { be, get, post } = backend(scopes);
      const result = await executeTool(noticeTool, NOTICE, be);
      expect(JSON.parse(textOf(result))).toMatchObject({
        errorCode: 'MCP_SCOPE_DENIED',
      });
      expect(post).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    },
  );

  it('có PROPOSE: POST /workflow/steps, thân đúng 4 trường đã khai, khóa UUID khác nhau mỗi lần', async () => {
    const { be, post } = backend(['PROPOSE']);
    const { id: _id, ...body } = NOTICE;
    const result = await executeTool(noticeTool, NOTICE, be);
    await executeTool(noticeTool, NOTICE, be);
    expect(result.isError).toBeFalsy();
    const [first, second] = sent(post);
    expect(first?.[0]).toBe(`/crm/customers/${CUSTOMER}/workflow/steps`);
    expect(first?.[1]).toEqual(body);
    expect(first?.[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[2]).not.toBe(first?.[2]);
  });

  it('khóa của harness được giữ nguyên; scheduledAt/conditionCode đi qua; trường lạ bị bỏ', async () => {
    const { be, post } = backend(['PROPOSE']);
    await executeTool(
      noticeTool,
      {
        ...NOTICE,
        scheduledAt: '2099-01-05T03:00:00.000Z',
        conditionCode: 'N01#danghe',
        idempotencyKey: 'harness-key-0001',
        channel: 'ZALO',
      },
      be,
    );
    const [call] = sent(post);
    expect(call?.[2]).toBe('harness-key-0001');
    expect(call?.[1]).toMatchObject({
      scheduledAt: '2099-01-05T03:00:00.000Z',
    });
    expect(call?.[1]).not.toHaveProperty('channel');
    expect(call?.[1]).not.toHaveProperty('id');
  });

  it('đầu vào xấu bị chặn trước backend (không có cuộc gọi nào)', async () => {
    const { be, post } = backend(['PROPOSE']);
    const bad: Record<string, unknown>[] = [
      { ...NOTICE, nodeCode: 'B7' },
      { ...NOTICE, kind: 'MEETING' },
      { ...NOTICE, delivery: 'SEND_NOW' },
      { ...NOTICE, text: '   ' },
      { ...NOTICE, text: 'x'.repeat(2001) },
      { ...NOTICE, text: `lộ token rem_${'a'.repeat(30)}` },
      { ...NOTICE, scheduledAt: 'ngày mai' },
      { ...NOTICE, conditionCode: 'khong-hop-le' },
    ];
    for (const args of bad) {
      const result = await executeTool(noticeTool, args, be);
      expect(result.isError, JSON.stringify(args).slice(0, 60)).toBe(true);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('lỗi nghiệp vụ của backend (409 WORKFLOW_STEP_INVALID kèm nextNodes) được chuyển nguyên cho agent', async () => {
    const post = vi.fn(() =>
      Promise.reject(
        new BackendError(409, 'WORKFLOW_STEP_INVALID', 'Nút không hợp lệ', {
          nextNodes: [{ nodeCode: 'N03' }],
        }),
      ),
    );
    const { be } = backend(['PROPOSE'], { post });
    const result = await executeTool(noticeTool, NOTICE, be);
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result))).toMatchObject({
      errorCode: 'WORKFLOW_STEP_INVALID',
      details: { nextNodes: [{ nodeCode: 'N03' }] },
    });
  });
});

describe('create_care_appointment', () => {
  it.each([
    [['READ']],
    [['READ', 'WRITE_CARE_LOG']],
    // PROPOSE (nhắc nhân viên) không đủ để tạo lịch hẹn thật: đây là lý do có scope riêng.
    [['READ', 'PROPOSE']],
  ])(
    'credential %j không có WRITE_APPOINTMENT: MCP_SCOPE_DENIED, KHÔNG gọi backend',
    async (scopes) => {
      const { be, get, post } = backend(scopes);
      const result = await executeTool(appointmentTool, APPOINTMENT, be);
      expect(JSON.parse(textOf(result))).toMatchObject({
        errorCode: 'MCP_SCOPE_DENIED',
      });
      expect(post).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    },
  );

  it('có WRITE_APPOINTMENT (không cần READ): POST /workflow/appointments với thân đúng trường', async () => {
    const { be, post } = backend(['WRITE_APPOINTMENT']);
    const { id: _id, ...body } = APPOINTMENT;
    const result = await executeTool(appointmentTool, APPOINTMENT, be);
    expect(result.isError).toBeFalsy();
    const [call] = sent(post);
    expect(call?.[0]).toBe(`/crm/customers/${CUSTOMER}/workflow/appointments`);
    expect(call?.[1]).toEqual(body);
    expect(call?.[2]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('các trường tùy chọn đi qua đúng tên; khóa harness giữ nguyên', async () => {
    const { be, post } = backend(['WRITE_APPOINTMENT']);
    const full = {
      ...APPOINTMENT,
      conditionCode: 'N06#dong-y',
      endAt: '2099-01-05T04:00:00.000Z',
      title: 'Xem nhà mẫu',
      note: 'Khách đi cùng vợ',
      assigneeIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'],
      remindBeforeMinutes: [60, 1440],
      projectCode: 'QTERRA',
      idempotencyKey: 'harness-key-0002',
    };
    // conditionCode sai mẫu của backend (nhãn chỉ gồm a-z0-9): phải bị chặn.
    const rejected = await executeTool(appointmentTool, full, be);
    expect(rejected.isError).toBe(true);
    expect(post).not.toHaveBeenCalled();

    await executeTool(
      appointmentTool,
      { ...full, conditionCode: 'N06#dongy' },
      be,
    );
    const [call] = sent(post);
    expect(call?.[2]).toBe('harness-key-0002');
    expect(call?.[1]).toMatchObject({
      conditionCode: 'N06#dongy',
      endAt: '2099-01-05T04:00:00.000Z',
      assigneeIds: ['bbbbbbbbbbbbbbbbbbbbbbbb'],
      remindBeforeMinutes: [60, 1440],
      projectCode: 'QTERRA',
    });
    expect(call?.[1]).not.toHaveProperty('idempotencyKey');
  });

  it('đầu vào xấu bị chặn trước backend', async () => {
    const { be, post } = backend(['WRITE_APPOINTMENT']);
    const bad: Record<string, unknown>[] = [
      { ...APPOINTMENT, nodeCode: 'nut-7' },
      { ...APPOINTMENT, type: 'PARTY' },
      { ...APPOINTMENT, startAt: 'mai 9h' },
      { ...APPOINTMENT, startAt: undefined },
      { ...APPOINTMENT, assigneeIds: [] },
      { ...APPOINTMENT, assigneeIds: ['xyz'] },
      { ...APPOINTMENT, remindBeforeMinutes: [1, 2, 3, 4, 5, 6] },
      { ...APPOINTMENT, remindBeforeMinutes: [-1] },
      { ...APPOINTMENT, note: `lộ token rem_${'a'.repeat(30)}` },
      { ...APPOINTMENT, title: 'x'.repeat(201) },
      { ...APPOINTMENT, projectCode: 'ma du an' },
    ];
    for (const args of bad) {
      const result = await executeTool(appointmentTool, args, be);
      expect(result.isError, JSON.stringify(args).slice(0, 60)).toBe(true);
    }
    expect(post).not.toHaveBeenCalled();
  });
});

describe('qua giao thức MCP thật (InMemoryTransport)', () => {
  const connect = async (be: ToolBackend) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(be).connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    return client;
  };

  it('công bố annotation đúng: tool đọc readOnly, hai tool ghi không phá hủy và idempotent', async () => {
    const client = await connect(backend(['READ']).be);
    const { tools } = await client.listTools();
    expect(
      tools.find((t) => t.name === 'get_customer_workflow')?.annotations,
    ).toMatchObject({ readOnlyHint: true });
    for (const name of ['send_care_notice', 'create_care_appointment']) {
      expect(
        tools.find((t) => t.name === name)?.annotations,
        name,
      ).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      });
    }
    const appointment = tools.find((t) => t.name === 'create_care_appointment');
    expect(appointment?.inputSchema.required).toEqual(
      expect.arrayContaining(['id', 'nodeCode', 'type', 'startAt']),
    );
    expect(appointment?.inputSchema.required).not.toContain('idempotencyKey');
  });

  it('id không phải ObjectId bị chặn ở biên MCP, không gọi backend', async () => {
    const { be, post } = backend(['PROPOSE', 'WRITE_APPOINTMENT']);
    const client = await connect(be);
    for (const [name, args] of [
      ['send_care_notice', NOTICE],
      ['create_care_appointment', APPOINTMENT],
    ] as const) {
      const result = await client.callTool({
        name,
        arguments: { ...args, id: '../../auth/logout' },
      });
      expect(result.isError, name).toBe(true);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('ghi thành công qua giao thức với khóa của harness; thiếu scope thì bị từ chối', async () => {
    const ok = backend(['PROPOSE', 'WRITE_APPOINTMENT']);
    const client = await connect(ok.be);
    const { id: _a, ...noticeBody } = NOTICE;
    const notice = await client.callTool({
      name: 'send_care_notice',
      arguments: { ...NOTICE, idempotencyKey: 'harness-key-0003' },
    });
    expect(notice.isError).toBeFalsy();
    expect(ok.post).toHaveBeenCalledWith(
      `/crm/customers/${CUSTOMER}/workflow/steps`,
      noticeBody,
      'harness-key-0003',
    );

    const denied = backend(['READ', 'PROPOSE']);
    const deniedClient = await connect(denied.be);
    const result = await deniedClient.callTool({
      name: 'create_care_appointment',
      arguments: APPOINTMENT,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result as { content: unknown })).toContain(
      'MCP_SCOPE_DENIED',
    );
    expect(denied.post).not.toHaveBeenCalled();
  });
});

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '../src/errors.js';
import { executeTool, type ToolBackend } from '../src/execute.js';
import { createMcpServer } from '../src/server.js';
import { TOOLS } from '../src/tools.js';

const tool = TOOLS.find((t) => t.name === 'create_reminder');
if (!tool) throw new Error('không có tool create_reminder');

const GOOD = {
  customerId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  assigneeUserId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
  message: 'Gọi lại khách về lịch xem nhà cuối tuần',
  remindAt: '2099-01-05T03:00:00.000Z',
};
const created = { data: { id: 'rem1', source: 'AI', status: 'PENDING' } };
const textOf = (result: { content: unknown }) =>
  (result.content as { text: string }[])[0]?.text ?? '';

type Post = ReturnType<typeof vi.fn>;
const backend = (scopes: string[], post: Post = vi.fn(() => created)) => {
  const get = vi.fn();
  const be = {
    getScopes: vi.fn(() => Promise.resolve(scopes)),
    get,
    post: post as unknown as ToolBackend['post'],
  };
  return { be: be as ToolBackend, get, post };
};
const sent = (post: Post) =>
  post.mock.calls as unknown as [string, Record<string, unknown>, string][];

describe('create_reminder: executor', () => {
  it.each([[['READ']], [['READ', 'WRITE_CARE_LOG']]])(
    'credential %j không có scope PROPOSE: MCP_SCOPE_DENIED, KHÔNG gọi backend',
    async (scopes) => {
      const { be, get, post } = backend(scopes);
      const result = await executeTool(tool, GOOD, be);
      expect(result.isError).toBe(true);
      expect(JSON.parse(textOf(result))).toMatchObject({
        errorCode: 'MCP_SCOPE_DENIED',
      });
      expect(post).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    },
  );

  it('có scope PROPOSE (không cần READ): POST /crm/reminders, thân đúng 4 trường, khóa UUID khác nhau mỗi lần', async () => {
    const { be, post } = backend(['PROPOSE']);
    const result = await executeTool(tool, GOOD, be);
    await executeTool(tool, GOOD, be);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual(created);
    const [first, second] = sent(post);
    expect(first?.[0]).toBe('/crm/reminders');
    expect(first?.[1]).toEqual(GOOD);
    expect(first?.[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[2]).not.toBe(first?.[2]);
  });

  it('khóa do harness cấp được giữ nguyên; trường lạ (kênh, nguồn) bị bỏ khỏi thân', async () => {
    const { be, post } = backend(['PROPOSE']);
    await executeTool(
      tool,
      {
        ...GOOD,
        idempotencyKey: 'harness-key-0001',
        channel: 'ZALO',
        source: 'HUMAN',
      },
      be,
    );
    const [call] = sent(post);
    expect(call?.[2]).toBe('harness-key-0001');
    expect(call?.[1]).toEqual(GOOD);
  });

  it('nội dung được cắt khoảng trắng; rỗng/quá dài/xuống dòng/chứa token/giờ hoặc id sai bị chặn trước khi gọi backend', async () => {
    const { be, post } = backend(['PROPOSE']);
    const run = (over: Record<string, unknown>) =>
      executeTool(tool, { ...GOOD, ...over }, be);
    await run({ message: '  Có khoảng trắng  ' });
    expect(sent(post)[0]?.[1].message).toBe('Có khoảng trắng');
    post.mockClear();

    for (const bad of [
      { message: '' },
      { message: '   ' },
      { message: 'x'.repeat(301) },
      { message: 'dòng 1\ndòng 2' },
      { message: `dùng token rem_${'Zz9_'.repeat(10)} nhé` },
      { remindAt: 'ngày mai' },
      { remindAt: '2099-01-05' },
      { customerId: '../../auth/logout' },
      { assigneeUserId: 'abc' },
    ]) {
      const result = await run(bad);
      expect(result.isError, JSON.stringify(bad)).toBe(true);
      expect(JSON.parse(textOf(result))).toMatchObject({
        errorCode: 'MCP_INPUT_INVALID',
      });
      expect(textOf(result)).not.toContain('Zz9_Zz9_');
    }
    expect(post).not.toHaveBeenCalled();
    expect((await run({ message: 'x'.repeat(300) })).isError).toBeFalsy();
  });

  it('ErrorCode của backend (400/404/409/429) được chuyển nguyên, mỗi lỗi chỉ một lần gọi ở tầng tool', async () => {
    for (const [status, code] of [
      [400, 'USER_NOT_ASSIGNABLE'],
      [404, 'CUSTOMER_NOT_FOUND'],
      [409, 'AI_REMINDER_LIMIT_EXCEEDED'],
      [429, 'RATE_LIMITED'],
    ] as const) {
      const { be, post } = backend(
        ['PROPOSE'],
        vi.fn(() => Promise.reject(new BackendError(status, code, 'Lỗi gốc'))),
      );
      const result = await executeTool(tool, GOOD, be);
      expect(result.isError).toBe(true);
      expect(JSON.parse(textOf(result))).toMatchObject({
        statusCode: status,
        errorCode: code,
        message: 'Lỗi gốc',
      });
      expect(post).toHaveBeenCalledTimes(1);
    }
  });

  it('kết quả thành công được lọc đầu ra: token và trường bí mật bị che', async () => {
    const token = `rem_${'Zz9_'.repeat(10)}`;
    const leaky = backend(
      ['PROPOSE'],
      vi.fn(() => ({ data: { id: 'r', tokenHash: 'h', message: token } })),
    );
    const text = textOf(await executeTool(tool, GOOD, leaky.be));
    expect(text).not.toContain('tokenHash');
    expect(text).not.toContain(token);
  });

  it('mô tả tool nói rõ chỉ thông báo nhân viên, không tạo nhật ký/không sửa khách, cấm bí mật', () => {
    expect(tool.scope).toBe('PROPOSE');
    expect(tool.description).toMatch(/CHỈ thông báo cho nhân viên/);
    expect(tool.description).toMatch(/KHÔNG tạo nhật ký chăm sóc/);
    expect(tool.description).toMatch(/KHÔNG sửa khách/);
    expect(tool.description).toMatch(/KHÔNG đưa mật khẩu, token/);
    expect(tool.description).toMatch(/thuộc nhóm chăm sóc của khách/);
  });
});

describe('create_reminder: qua giao thức MCP thật (InMemoryTransport)', () => {
  const connect = async (be: ToolBackend) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(be).connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    return client;
  };

  it('công bố annotation và schema (4 trường bắt buộc, idempotencyKey tùy chọn); ghi thành công với khóa của harness', async () => {
    const { be, post } = backend(['PROPOSE']);
    const client = await connect(be);
    const { tools } = await client.listTools();
    const def = tools.find((t) => t.name === 'create_reminder');
    expect(def?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(def?.inputSchema.required).toEqual(
      expect.arrayContaining([
        'customerId',
        'assigneeUserId',
        'message',
        'remindAt',
      ]),
    );
    expect(def?.inputSchema.required).not.toContain('idempotencyKey');
    expect(def?.inputSchema.properties).toHaveProperty('idempotencyKey');

    const result = await client.callTool({
      name: 'create_reminder',
      arguments: { ...GOOD, idempotencyKey: 'harness-key-0002' },
    });
    expect(result.isError).toBeFalsy();
    expect(post).toHaveBeenCalledWith(
      '/crm/reminders',
      GOOD,
      'harness-key-0002',
    );
  });

  it('credential thiếu PROPOSE bị từ chối qua giao thức, không gọi backend', async () => {
    const { be, post } = backend(['READ', 'WRITE_CARE_LOG']);
    const client = await connect(be);
    const result = await client.callTool({
      name: 'create_reminder',
      arguments: GOOD,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result as { content: unknown })).toContain(
      'MCP_SCOPE_DENIED',
    );
    expect(post).not.toHaveBeenCalled();
  });
});

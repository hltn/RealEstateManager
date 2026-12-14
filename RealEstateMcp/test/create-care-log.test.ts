import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '../src/errors.js';
import { executeTool, type ToolBackend } from '../src/execute.js';
import { createMcpServer } from '../src/server.js';
import { TOOLS } from '../src/tools.js';

const tool = TOOLS.find((t) => t.name === 'create_care_log');
if (!tool) throw new Error('không có tool create_care_log');

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const GOOD = {
  id: ID,
  content: 'Bước 2: gọi lại sau tư vấn, nhân viên Nam đã hẹn xem nhà',
  contactChannel: 'CALL',
};
const created = { data: { id: 'log1', authorName: 'Trợ lý AI' } };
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

describe('create_care_log: executor', () => {
  it('thiếu scope WRITE_CARE_LOG (chỉ có READ): MCP_SCOPE_DENIED, KHÔNG gọi backend', async () => {
    const { be, get, post } = backend(['READ']);
    const result = await executeTool(tool, GOOD, be);
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result))).toMatchObject({
      errorCode: 'MCP_SCOPE_DENIED',
    });
    expect(post).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('có scope: POST đúng route, thân chỉ gồm trường DTO, khóa tự sinh dạng UUID và khác nhau mỗi lần gọi', async () => {
    const { be, post } = backend(['WRITE_CARE_LOG']);
    const result = await executeTool(tool, GOOD, be);
    await executeTool(tool, GOOD, be);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual(created);
    const [first, second] = sent(post);
    expect(first?.[0]).toBe(`/crm/customers/${ID}/care-logs`);
    // `id` nằm ở path, `idempotencyKey` ở header: không được có trong thân (backend cấm trường lạ).
    expect(first?.[1]).toEqual({
      content: GOOD.content,
      contactChannel: 'CALL',
    });
    expect(first?.[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[2]).not.toBe(first?.[2]);
  });

  it('khóa do harness cấp được giữ nguyên; trường lạ bị bỏ', async () => {
    const { be, post } = backend(['WRITE_CARE_LOG']);
    await executeTool(
      tool,
      { ...GOOD, idempotencyKey: 'harness-key-0001', authorId: 'x' },
      be,
    );
    const [call] = sent(post);
    expect(call?.[2]).toBe('harness-key-0001');
    expect(call?.[1]).not.toHaveProperty('authorId');
  });

  it('nội dung được cắt khoảng trắng; rỗng/chỉ khoảng trắng/quá dài/chứa token bị chặn trước khi gọi backend', async () => {
    const { be, post } = backend(['WRITE_CARE_LOG']);
    const run = (content: string) =>
      executeTool(tool, { ...GOOD, content }, be);
    await run('  Có khoảng trắng  ');
    expect(sent(post)[0]?.[1].content).toBe('Có khoảng trắng');
    post.mockClear();

    for (const bad of [
      '',
      '   \n ',
      'x'.repeat(5001),
      `dùng token rem_${'Zz9_'.repeat(10)} nhé`,
    ]) {
      const result = await run(bad);
      expect(result.isError).toBe(true);
      expect(JSON.parse(textOf(result))).toMatchObject({
        errorCode: 'MCP_INPUT_INVALID',
      });
      expect(textOf(result)).not.toContain('Zz9_Zz9_');
    }
    expect(post).not.toHaveBeenCalled();
    expect((await run('x'.repeat(5000))).isError).toBeFalsy();
  });

  it('ErrorCode của backend (404/403/409) được chuyển nguyên, mỗi lỗi chỉ một lần gọi ở tầng tool', async () => {
    for (const [status, code] of [
      [404, 'RESOURCE_NOT_FOUND'],
      [403, 'INSUFFICIENT_ROLE'],
      [409, 'IDEMPOTENCY_IN_PROGRESS'],
    ] as const) {
      const { be, post } = backend(
        ['WRITE_CARE_LOG'],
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

  it('token trong thông điệp lỗi và trong kết quả thành công đều bị che', async () => {
    const token = `rem_${'Zz9_'.repeat(10)}`;
    const failing = backend(
      ['WRITE_CARE_LOG'],
      vi.fn(() => Promise.reject(new BackendError(400, 'X', `lỗi ${token}`))),
    );
    expect(textOf(await executeTool(tool, GOOD, failing.be))).not.toContain(
      token,
    );

    const leaky = backend(
      ['WRITE_CARE_LOG'],
      vi.fn(() => ({ data: { id: 'l', tokenHash: 'h', content: token } })),
    );
    const text = textOf(await executeTool(tool, GOOD, leaky.be));
    expect(text).not.toContain('tokenHash');
    expect(text).not.toContain(token);
  });

  it('mô tả tool dặn ghi rõ bước chăm sóc + nhân viên, cấm bí mật, nói rõ không sửa/xóa được', () => {
    expect(tool.description).toMatch(/bước nào của quy trình chăm sóc/);
    expect(tool.description).toMatch(/nhân viên nào/);
    expect(tool.description).toMatch(/KHÔNG đưa mật khẩu, token/);
    expect(tool.description).toMatch(/Không có cách sửa hay xóa/);
  });
});

describe('create_care_log: qua giao thức MCP thật (InMemoryTransport)', () => {
  const connect = async (be: ToolBackend) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(be).connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    return client;
  };

  it('công bố annotation và schema (content/contactChannel bắt buộc, idempotencyKey tùy chọn); ghi thành công với khóa của harness', async () => {
    const { be, post } = backend(['WRITE_CARE_LOG']);
    const client = await connect(be);
    const { tools } = await client.listTools();
    const def = tools.find((t) => t.name === 'create_care_log');
    expect(def?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(def?.inputSchema.required).toEqual(
      expect.arrayContaining(['id', 'content', 'contactChannel']),
    );
    expect(def?.inputSchema.required).not.toContain('idempotencyKey');
    expect(def?.inputSchema.properties).toHaveProperty('idempotencyKey');

    const result = await client.callTool({
      name: 'create_care_log',
      arguments: { ...GOOD, idempotencyKey: 'harness-key-0002' },
    });
    expect(result.isError).toBeFalsy();
    expect(post).toHaveBeenCalledWith(
      `/crm/customers/${ID}/care-logs`,
      { content: GOOD.content, contactChannel: 'CALL' },
      'harness-key-0002',
    );
  });

  it('đầu vào sai bị chặn ở biên MCP, không gọi backend (id hỏng, content rỗng/quá dài, kênh lạ, ngày hỏng, khóa quá ngắn hoặc có xuống dòng)', async () => {
    const { be, post } = backend(['WRITE_CARE_LOG']);
    const client = await connect(be);
    const bads: Record<string, unknown>[] = [
      { ...GOOD, id: '../../auth/logout' },
      { ...GOOD, content: '' },
      { ...GOOD, content: 'x'.repeat(5001) },
      { ...GOOD, contactChannel: 'FAX' },
      { ...GOOD, occurredAt: 'hôm qua' },
      { ...GOOD, idempotencyKey: 'short' },
      { ...GOOD, idempotencyKey: 'abcdefgh\nX-Evil: 1' },
    ];
    for (const args of bads) {
      const result = await client.callTool({
        name: 'create_care_log',
        arguments: args,
      });
      expect(result.isError, JSON.stringify(args).slice(0, 60)).toBe(true);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('credential thiếu scope bị từ chối qua giao thức, không gọi backend', async () => {
    const { be, post } = backend(['READ']);
    const client = await connect(be);
    const result = await client.callTool({
      name: 'create_care_log',
      arguments: GOOD,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result as { content: unknown })).toContain(
      'MCP_SCOPE_DENIED',
    );
    expect(post).not.toHaveBeenCalled();
  });
});

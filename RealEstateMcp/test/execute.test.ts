import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { BackendError, McpToolError } from '../src/errors.js';
import { executeTool, type ToolBackend } from '../src/execute.js';
import { createMcpServer } from '../src/server.js';
import { TOOLS } from '../src/tools.js';

const tool = (name: string) => {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`không có tool ${name}`);
  return found;
};
const ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
/** Tool ghi (khác chỉ đọc): danh sách cứng để test annotation không phụ thuộc cách registry tự phân loại. */
const WRITE_NAMES = [
  'create_care_log',
  'create_reminder',
  'propose_customer_status_change',
  'propose_customer_criteria_change',
  'propose_appointment',
];
const textOf = (result: { content: unknown }) =>
  (result.content as { text: string }[])[0]?.text ?? '';

const backend = (scopes: string[], get = vi.fn(), post = vi.fn()) =>
  ({
    getScopes: vi.fn(() => Promise.resolve(scopes)),
    get,
    post,
  }) as unknown as ToolBackend & {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };

describe('executeTool', () => {
  it('thiếu scope: trả lỗi MCP rõ ràng và KHÔNG gọi route dữ liệu của backend', async () => {
    const be = backend(['WRITE_CARE_LOG']);
    const result = await executeTool(tool('list_customers'), {}, be);
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result))).toMatchObject({
      errorCode: 'MCP_SCOPE_DENIED',
    });
    expect(be.get).not.toHaveBeenCalled();
  });

  it('dựng đường dẫn và query từ dòng registry; mảng nối bằng dấu phẩy; bỏ giá trị undefined', async () => {
    const get = vi.fn(() => Promise.resolve({ data: [], meta: {} }));
    await executeTool(
      tool('list_care_logs'),
      { id: ID, limit: 10, contactChannel: 'CALL', from: undefined },
      backend(['READ'], get),
    );
    await executeTool(
      tool('list_customers'),
      { statusCodes: ['A', 'B'], isActive: false, notInSchema: 'x' },
      backend(['READ'], get),
    );
    const calls = get.mock.calls as unknown as [string, URLSearchParams][];
    expect(calls[0]?.[0]).toBe(`/crm/customers/${ID}/care-logs`);
    expect(calls[0]?.[1].toString()).toBe('limit=10&contactChannel=CALL');
    // Khóa ngoài schema không bao giờ sang backend (backend sẽ từ chối trường lạ).
    expect(calls[1]?.[1].toString()).toBe('statusCodes=A%2CB');
  });

  it('lỗi backend được chuyển nguyên mã và thông điệp', async () => {
    const get = vi.fn(() =>
      Promise.reject(
        new BackendError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy khách', {
          id: ID,
        }),
      ),
    );
    const result = await executeTool(
      tool('get_customer'),
      { id: ID },
      backend(['READ'], get),
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result))).toEqual({
      statusCode: 404,
      errorCode: 'RESOURCE_NOT_FOUND',
      message: 'Không tìm thấy khách',
      details: { id: ID },
    });
  });

  it('lỗi mạng thành MCP_BACKEND_UNREACHABLE; lỗi lạ chỉ lộ thông điệp chung', async () => {
    const unreachable = backend(
      ['READ'],
      vi.fn(() =>
        Promise.reject(
          new McpToolError(
            'MCP_BACKEND_UNREACHABLE',
            'Không gọi được backend (TIMEOUT)',
          ),
        ),
      ),
    );
    expect(
      JSON.parse(
        textOf(
          await executeTool(tool('get_customer'), { id: ID }, unreachable),
        ),
      ),
    ).toMatchObject({
      errorCode: 'MCP_BACKEND_UNREACHABLE',
    });

    const boom = backend(
      ['READ'],
      vi.fn(() => Promise.reject(new Error('mongodb://user:pass@host/secret'))),
    );
    const text = textOf(
      await executeTool(tool('get_customer'), { id: ID }, boom),
    );
    expect(text).not.toContain('mongodb://');
    expect(JSON.parse(text)).toMatchObject({ errorCode: 'MCP_INTERNAL_ERROR' });
  });

  it('mọi kết quả đi qua bộ lọc: không có phone đầy đủ hay khóa bí mật', async () => {
    const get = vi.fn(() =>
      Promise.resolve({
        data: [
          {
            id: ID,
            fullName: 'A',
            phone: '0912345678',
            phoneMasked: '0912 ••• 678',
            tokenHash: 'h',
          },
        ],
      }),
    );
    const text = textOf(
      await executeTool(tool('list_customers'), {}, backend(['READ'], get)),
    );
    expect(text).not.toContain('0912345678');
    expect(text).not.toContain('tokenHash');
    expect(text).toContain('0912 ••• 678');
  });

  it('thông điệp lỗi backend chứa token cũng bị che', async () => {
    const token = `rem_${'Zz9_'.repeat(10)}`;
    const get = vi.fn(() =>
      Promise.reject(new BackendError(400, 'X', `lỗi với ${token}`)),
    );
    const text = textOf(
      await executeTool(
        tool('get_customer'),
        { id: ID },
        backend(['READ'], get),
      ),
    );
    expect(text).not.toContain(token);
  });
});

describe('MCP server qua giao thức thật (InMemoryTransport + SDK client)', () => {
  const connect = async (be: ToolBackend) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer(be);
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    return client;
  };

  it('liệt kê đủ tool, đánh dấu readOnly, và gọi được một tool', async () => {
    const get = vi.fn(() =>
      Promise.resolve({ data: [{ id: ID }], meta: { total: 1 } }),
    );
    const client = await connect(backend(['READ'], get));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      TOOLS.map((t) => t.name).sort(),
    );
    for (const t of tools) {
      if (WRITE_NAMES.includes(t.name)) {
        expect(t.annotations).toMatchObject({
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
        });
      } else {
        expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      }
    }

    const result = await client.callTool({
      name: 'list_customers',
      arguments: { limit: 5 },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result as { content: unknown }))).toMatchObject({
      meta: { total: 1 },
    });
  });

  it('tham số sai bị chặn ở biên MCP (ObjectId hỏng, limit vượt trần) mà không gọi backend', async () => {
    const get = vi.fn();
    const client = await connect(backend(['READ'], get));
    const badId = await client.callTool({
      name: 'get_customer',
      arguments: { id: '../../auth/logout' },
    });
    expect(badId.isError).toBe(true);
    const bigLimit = await client.callTool({
      name: 'list_customers',
      arguments: { limit: 100 },
    });
    expect(bigLimit.isError).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });
});

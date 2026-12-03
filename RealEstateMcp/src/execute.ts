import { randomUUID } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { BackendClient } from './backend-client.js';
import { BackendError, McpToolError } from './errors.js';
import { fitToBudget, sanitize } from './sanitize.js';
import { isWriteTool, type ReadToolDef, type ToolDef } from './tools.js';

/** Điều tool cần từ client: đủ để test thay bằng đối tượng giả mà không dựng HTTP. */
export type ToolBackend = Pick<BackendClient, 'getScopes' | 'get' | 'post'>;

/**
 * Thay `:id` trong path bằng giá trị đã được zod kiểm là ObjectId (24 hex), nên không cần escape thêm;
 * vẫn `encodeURIComponent` để một giá trị lạ không bao giờ đổi được cấu trúc đường dẫn.
 */
const fillPath = (tool: ToolDef, args: Record<string, unknown>): string =>
  tool.path.replace(/:(\w+)/g, (_match, name: string) => {
    const value = args[name];
    if (typeof value !== 'string') {
      throw new McpToolError(
        'MCP_RESPONSE_INVALID',
        `Thiếu tham số đường dẫn ${name}`,
      );
    }
    return encodeURIComponent(value);
  });

/** Chỉ các khóa khai báo trong `tool.query` mới sang backend (backend từ chối trường lạ). Mảng nối bằng dấu phẩy (CsvList). */
const buildQuery = (
  tool: ReadToolDef,
  args: Record<string, unknown>,
): URLSearchParams => {
  const query = new URLSearchParams();
  for (const key of Object.keys(tool.query.shape)) {
    const value = args[key];
    if (Array.isArray(value)) {
      query.set(key, value.map(String).join(','));
    } else if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      query.set(key, String(value));
    }
    // undefined/null/object khác bị bỏ: zod ở biên MCP đã chặn, đây chỉ là lớp phòng thủ cuối.
  }
  return query;
};

const asText = (value: unknown, isError: boolean): CallToolResult => ({
  content: [{ type: 'text', text: fitToBudget(sanitize(value)) }],
  ...(isError ? { isError: true } : {}),
});

/** Lỗi thành kết quả tool có `isError`; thông điệp/mã backend giữ nguyên, lỗi lạ chỉ trả thông điệp chung. */
const errorResult = (error: unknown): CallToolResult => {
  if (error instanceof BackendError) {
    return asText(
      {
        statusCode: error.statusCode,
        errorCode: error.errorCode,
        message: error.message,
        details: error.details,
      },
      true,
    );
  }
  if (error instanceof McpToolError) {
    return asText({ errorCode: error.errorCode, message: error.message }, true);
  }
  return asText(
    { errorCode: 'MCP_INTERNAL_ERROR', message: 'Lỗi nội bộ của MCP server' },
    true,
  );
};

/**
 * Bộ thực thi chung cho mọi tool: kiểm scope (chưa đủ quyền thì KHÔNG gọi route dữ liệu), dựng URL từ dòng registry,
 * gọi backend (GET, hoặc POST kèm Idempotency-Key cho tool ghi), lọc đầu ra. Không có logic riêng theo từng tool.
 */
export const executeTool = async (
  tool: ToolDef,
  args: Record<string, unknown>,
  backend: ToolBackend,
): Promise<CallToolResult> => {
  try {
    const scopes = await backend.getScopes();
    if (!scopes.includes(tool.scope)) {
      throw new McpToolError(
        'MCP_SCOPE_DENIED',
        `Credential không có scope ${tool.scope} cần cho tool ${tool.name}`,
      );
    }
    const path = fillPath(tool, args);
    if (!isWriteTool(tool)) {
      return asText(await backend.get(path, buildQuery(tool, args)), false);
    }
    // Chạy lại zod của thân ngay tại đây (idempotent): execute không tin người gọi đã qua biên MCP. Zod bỏ khóa lạ,
    // nên `id` và `idempotencyKey` không lọt vào thân gửi backend.
    const parsed = tool.body.safeParse(args);
    if (!parsed.success) {
      throw new McpToolError(
        'MCP_INPUT_INVALID',
        parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; '),
      );
    }
    // Khóa do harness cấp thì giữ nguyên (để retry của harness cũng an toàn); không thì sinh một khóa cho cả lần gọi,
    // client dùng lại đúng khóa này cho mọi lần retry bên trong.
    const key =
      typeof args.idempotencyKey === 'string' && args.idempotencyKey
        ? args.idempotencyKey
        : randomUUID();
    // Tool đề xuất đổi đầu vào phẳng thành thân `{ kind, customerId, payload, reason }` mà backend nhận.
    const body = tool.toBody ? tool.toBody(parsed.data) : parsed.data;
    return asText(await backend.post(path, body, key), false);
  } catch (error) {
    return errorResult(error);
  }
};

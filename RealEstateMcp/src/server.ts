import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BackendClient } from './backend-client.js';
import { executeTool, type ToolBackend } from './execute.js';
import { TOOLS, inputShape, isWriteTool } from './tools.js';

const DEFAULT_BACKEND_URL = 'http://localhost:3100/api/v1';

/** Cấu hình backend từ môi trường; mặc định trỏ stack e2e (:3100), không bao giờ mặc định vào production. */
export const backendUrlFromEnv = (): string =>
  (process.env.BACKEND_URL ?? DEFAULT_BACKEND_URL).replace(/\/+$/, '');

export const createBackendClient = (agentToken: string): BackendClient =>
  new BackendClient({
    agentToken,
    baseUrl: backendUrlFromEnv(),
    timeoutMs: process.env.BACKEND_TIMEOUT_MS
      ? Number(process.env.BACKEND_TIMEOUT_MS)
      : undefined,
  });

/** Dựng một MCP server gắn với đúng một backend client (tức một Agent token). Mỗi dòng registry thành một tool. */
export const createMcpServer = (backend: ToolBackend): McpServer => {
  const server = new McpServer({ name: 'real-estate-mcp', version: '0.1.0' });
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: inputShape(tool),
        // Tool đọc: harness có thể tự duyệt. Tool ghi: không phải chỉ đọc nhưng không phá hủy (chỉ THÊM bản ghi, không có
        // đường sửa/xóa) và idempotent nhờ Idempotency-Key. Cả hai chỉ nói chuyện với backend của mình.
        annotations: isWriteTool(tool)
          ? {
              readOnlyHint: false,
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            }
          : { readOnlyHint: true, openWorldHint: false },
      },
      (args) => executeTool(tool, args as Record<string, unknown>, backend),
    );
  }
  return server;
};

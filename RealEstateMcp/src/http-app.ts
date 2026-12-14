import { createHash } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { BackendClient } from './backend-client.js';
import { createBackendClient, createMcpServer } from './server.js';

const MAX_BODY_BYTES = 1_000_000;
/** Client (kèm JWT đã cache) của một token được giữ lại để các request MCP liên tiếp không đổi token lại mỗi lần. */
const CLIENT_IDLE_MS = 15 * 60_000;
const MAX_CLIENTS = 100;

interface PooledClient {
  client: BackendClient;
  lastUsed: number;
}

/**
 * Mỗi request MCP mang token Agent của chính nó (Authorization: Bearer rem_...), không có token dùng chung toàn cục.
 * Pool chỉ để tái dùng JWT đã đổi (backend throttle đổi token 20 lần/phút/IP); khóa là băm SHA-256 của token
 * nên token thô không nằm làm khóa Map. Thu hồi credential có hiệu lực ở lần đổi token kế tiếp (tối đa
 * AGENT_ACCESS_EXPIRES_IN, mặc định 10 phút, JWT đã cấp vẫn sống).
 */
export const createClientPool = (
  make: (token: string) => BackendClient = createBackendClient,
  now: () => number = Date.now,
) => {
  const clients = new Map<string, PooledClient>();
  return (token: string): BackendClient => {
    for (const [key, entry] of clients) {
      if (now() - entry.lastUsed > CLIENT_IDLE_MS) clients.delete(key);
    }
    const key = createHash('sha256').update(token).digest('hex');
    let entry = clients.get(key);
    if (!entry) {
      if (clients.size >= MAX_CLIENTS) {
        // Đầy: bỏ client lâu chưa dùng nhất (Map giữ thứ tự chèn, nên phần tử đầu là cũ nhất).
        const oldest = clients.keys().next().value;
        if (oldest !== undefined) clients.delete(oldest);
      }
      entry = { client: make(token), lastUsed: now() };
      clients.set(key, entry);
    }
    entry.lastUsed = now();
    return entry.client;
  };
};

const BEARER = /^Bearer\s+(rem_\S+)$/i;

const sendJson = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const rpcError = (status: number, message: string) => ({
  jsonrpc: '2.0',
  error: { code: -32000, message },
  id: null,
  status,
});

const readJson = async (req: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
};

/** Handler Streamable HTTP không trạng thái: mỗi request dựng server + transport riêng rồi đóng khi xong. */
export const createHttpServer = (
  clientFor: (token: string) => BackendClient = createClientPool(),
): Server =>
  createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? '').split('?')[0];
      if (req.method === 'GET' && path === '/healthz') {
        return sendJson(res, 200, { ok: true });
      }
      if (path !== '/mcp') return sendJson(res, 404, { error: 'not found' });
      if (req.method !== 'POST') {
        // Chế độ không trạng thái không có luồng SSE dài hạn hay phiên để xóa.
        res.setHeader('Allow', 'POST');
        return sendJson(res, 405, rpcError(405, 'Chỉ hỗ trợ POST /mcp'));
      }
      const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
      if (!token) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        return sendJson(
          res,
          401,
          rpcError(401, 'Cần header Authorization: Bearer rem_...'),
        );
      }

      let body: unknown;
      try {
        body = await readJson(req);
      } catch {
        return sendJson(res, 400, rpcError(400, 'Body không phải JSON hợp lệ'));
      }

      const server = createMcpServer(clientFor(token));
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    })().catch(() => {
      // Không đưa chi tiết lỗi (có thể chứa đường dẫn/token) ra ngoài.
      if (!res.headersSent) {
        sendJson(res, 500, rpcError(500, 'Lỗi nội bộ của MCP server'));
      } else res.end();
    });
  });

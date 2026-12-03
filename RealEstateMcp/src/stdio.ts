import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createBackendClient, createMcpServer } from './server.js';

// Chế độ stdio: harness chạy tiến trình này cục bộ và đưa token qua biến môi trường AGENT_TOKEN.
// Không ghi gì ra stdout ngoài khung MCP; chẩn đoán đi qua stderr và tuyệt đối không in token.
const token = process.env.AGENT_TOKEN?.trim();
if (!token?.startsWith('rem_')) {
  process.stderr.write(
    'Thiếu AGENT_TOKEN (token Agent dạng rem_..., tạo trong Admin App).\n',
  );
  process.exit(1);
}

const server = createMcpServer(createBackendClient(token));
await server.connect(new StdioServerTransport());

import { createHttpServer } from './http-app.js';

// Điểm vào chế độ Streamable HTTP. Mặc định chỉ nghe loopback: muốn cho container (Dify) gọi tới thì đặt
// MCP_HTTP_HOST rõ ràng, và khi đó mỗi request vẫn phải mang token Agent riêng.
const host = process.env.MCP_HTTP_HOST ?? '127.0.0.1';
const port = Number(process.env.MCP_HTTP_PORT ?? 3200);
createHttpServer().listen(port, host, () => {
  process.stderr.write(
    `real-estate-mcp (HTTP) nghe tại http://${host}:${port}/mcp\n`,
  );
});

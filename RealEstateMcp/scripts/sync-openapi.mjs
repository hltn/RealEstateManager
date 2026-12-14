// Cập nhật `openapi.snapshot.json` từ backend ĐANG CHẠY (stack e2e :3100, bật CRM_SWAGGER_ENABLED=true).
// Test "mọi tool trỏ tới route có thật" đọc snapshot này offline, nên khi backend đổi route/query hãy chạy lại
// `npm run sync:openapi` rồi xem diff. Snapshot chỉ giữ method + path + tên query (không giữ schema) để diff nhỏ, dễ đọc.
//
// Dùng: BACKEND_ORIGIN=http://localhost:3100 npm run sync:openapi
import { writeFileSync } from 'node:fs';

const origin = (process.env.BACKEND_ORIGIN ?? 'http://localhost:3100').replace(/\/+$/, '');
const url = `${origin}/api/v1/docs-json`;
const out = new URL('../openapi.snapshot.json', import.meta.url);

const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) {
  console.error(
    `Không lấy được ${url} (HTTP ${response.status}). Backend phải chạy với CRM_SWAGGER_ENABLED=true.`,
  );
  process.exit(1);
}
const doc = await response.json();

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const paths = {};
for (const path of Object.keys(doc.paths).sort()) {
  paths[path] = {};
  for (const method of HTTP_METHODS) {
    const op = doc.paths[path][method];
    if (!op) continue;
    paths[path][method] = {
      query: (op.parameters ?? [])
        .filter((p) => p.in === 'query')
        .map((p) => p.name)
        .sort(),
    };
  }
}

const snapshot = { source: url, openapi: doc.openapi, title: doc.info?.title, paths };
writeFileSync(out, `${JSON.stringify(snapshot, null, 1)}\n`);
console.log(`Đã ghi openapi.snapshot.json: ${Object.keys(paths).length} đường dẫn.`);

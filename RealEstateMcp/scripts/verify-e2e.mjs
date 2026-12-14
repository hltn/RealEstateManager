// Kiểm chứng MCP trên BỀ MẶT THẬT: dựng stack e2e cô lập của dự án (Mongo tạm, Redis db 15, bucket e2e-*, backend :3100
// bật Swagger), cập nhật openapi.snapshot.json từ backend đó, chạy `verify-surface.mjs`, rồi dọn stack.
//
// Tái dùng nguyên hạ tầng của RealEstateAdminApp/e2e (khóa chạy, assertIsolated, seed, teardown) qua jiti, không chép lại.
// Điều kiện: Docker + Redis + MinIO dev đã lên (`bash .claude/skills/verify-realestate-admin/scripts/infra-up.sh`),
// và `npm run build` của gói này đã chạy. Không bao giờ trỏ vào production.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const mcpDir = path.resolve(import.meta.dirname, '..');
const root = path.resolve(mcpDir, '..');
const adminDir = path.join(root, 'RealEstateAdminApp');
const { createJiti } = await import(
  pathToFileURL(path.join(adminDir, 'node_modules/jiti/lib/jiti.mjs')).href
);
const jiti = createJiti(import.meta.url, { interopDefault: true });
const e2e = (file) => jiti.import(path.join(adminDir, 'e2e', file));

const env = await e2e('env.ts');
const infra = await e2e('lib/infra.ts');
const { ensureBackendBuilt } = await e2e('lib/backend-build.ts');
const { acquireRunLock } = await e2e('lib/run-lock.ts');
const { seed } = await e2e('lib/seed.ts');
const { teardownAll } = await e2e('global-teardown.ts');

const { PATHS, S3, URLS, assertIsolated, backendEnv } = env;
const runStep = (script) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(mcpDir, 'scripts', script)], {
      stdio: 'inherit',
      env: {
        ...process.env,
        BACKEND_ORIGIN: URLS.backend,
        BACKEND_URL: URLS.api,
        E2E_STATE_FILE: PATHS.stateFile,
      },
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });

const handles = { releaseLock: acquireRunLock() };
let exitCode = 1;
try {
  assertIsolated();
  await infra.assertPortsFree();
  handles.ownsData = true;
  await infra.flushRedis();
  await infra.dropBucket(S3.bucketAttachments);
  await infra.dropBucket(S3.bucketExports);

  const { repl, uri } = await infra.startMongo();
  handles.mongo = repl;
  assertIsolated({ mongoUri: uri });
  await infra.ensureBucket(S3.bucketAttachments);
  await infra.ensureBucket(S3.bucketExports);

  // Backend e2e giống hệt harness của Admin App, chỉ thêm CRM_SWAGGER_ENABLED để lấy được OpenAPI JSON.
  ensureBackendBuilt();
  fs.mkdirSync(PATHS.backendCwd, { recursive: true });
  fs.mkdirSync(PATHS.logDir, { recursive: true });
  const log = fs.openSync(path.join(PATHS.logDir, 'backend-mcp.log'), 'w');
  handles.backend = spawn(process.execPath, [path.join(PATHS.backendDist, 'main.js')], {
    cwd: PATHS.backendCwd,
    env: { ...backendEnv(uri), CRM_SWAGGER_ENABLED: 'true' },
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  await infra.waitHttp(`${URLS.api}/health/liveness`, 180_000, 'Backend', 'backend-mcp', handles.backend);
  assertIsolated({ mongoUri: uri });
  await seed(uri);
  console.log('[verify-e2e] stack sẵn sàng (backend :3100, bật Swagger)');

  const syncCode = await runStep('sync-openapi.mjs');
  const surfaceCode = syncCode === 0 ? await runStep('verify-surface.mjs') : 1;
  exitCode = syncCode === 0 && surfaceCode === 0 ? 0 : 1;
} catch (error) {
  console.error(`[verify-e2e] lỗi: ${error.message}`);
} finally {
  await teardownAll(handles);
  console.log('[verify-e2e] đã dọn stack');
}
process.exit(exitCode);

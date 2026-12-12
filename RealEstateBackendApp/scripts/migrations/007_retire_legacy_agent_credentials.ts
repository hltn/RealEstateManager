/**
 * Migration 007 — DEV ONLY: xóa mềm token AI của mô hình cũ ("mỗi credential một user dịch vụ").
 *
 * Kế hoạch 02 (token theo tài khoản): token mới luôn có `ownerId`; token cũ không có `ownerId` nên không đổi được JWT nữa.
 * Production chưa từng có token cũ nên script này KHÔNG nằm trong chuỗi deploy; chỉ dùng để dọn DB dev. Vì vậy script
 * từ chối chạy nếu `MONGODB_URI` không trỏ localhost/127.0.0.1 (không có cờ ghi đè).
 *
 * Backward Compatible: chỉ đặt `deletedAt` + `status = DISABLED` (xóa mềm, giữ dấu vết), không xóa cứng, không đụng user dịch vụ cũ.
 * Idempotent: chạy lại không đổi gì (bản ghi đã xóa mềm không còn khớp). Không cần Replica Set (một lệnh updateMany).
 *
 * Chạy (luôn dry-run trước, kiểm tra danh sách rồi mới --apply):
 *   Dry-run (mặc định, không ghi):  npx ts-node scripts/migrations/007_retire_legacy_agent_credentials.ts --dry-run
 *   Thực thi thật:                  npx ts-node scripts/migrations/007_retire_legacy_agent_credentials.ts --apply
 *
 * Author: Neptune — 2026-12-09
 */
import * as dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import {
  isLoopbackMongoUri,
  retireLegacyAgentCredentials,
} from '../../src/modules/agent-credentials/migrations/retire-legacy-agent-credentials';

dotenv.config();

function log(msg: string): void {
  console.log(`[007] ${msg}`);
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  if (apply && process.argv.includes('--dry-run')) {
    log('ERROR: --apply và --dry-run không dùng cùng nhau');
    process.exit(1);
  }
  const uri = process.env.MONGODB_URI ?? process.env.MONGO_URI;
  if (!uri) {
    log('ERROR: MONGODB_URI (hoặc MONGO_URI) chưa được set trong .env');
    process.exit(1);
  }
  if (!isLoopbackMongoUri(uri)) {
    log(
      'ERROR: script chỉ chạy trên MongoDB cục bộ (localhost/127.0.0.1). Từ chối vì URI trỏ máy chủ khác',
    );
    process.exit(1);
  }

  log(`Mode: ${apply ? 'APPLY' : 'DRY-RUN'}`);
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const result = await retireLegacyAgentCredentials(client.db(), apply);
    const verb = apply ? 'Đã' : 'Sẽ';
    log(`${verb} xóa mềm token mô hình cũ: ${result.retired}`);
    for (const name of result.names) log(`  - ${name}`);
    if (!apply) log('DRY-RUN: không ghi gì. Thêm --apply để thực thi.');
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  log(`FAILED: ${(error as Error).message}`);
  process.exit(1);
});

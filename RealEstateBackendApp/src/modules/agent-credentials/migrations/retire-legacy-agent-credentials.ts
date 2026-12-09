import type { Db } from 'mongodb';

/**
 * Token của mô hình CŨ ("mỗi credential một user dịch vụ"): không có `ownerId` (thiếu hoặc null) và chưa bị xóa mềm.
 * `{ ownerId: null }` khớp cả field thiếu lẫn null. Token mô hình mới luôn có `ownerId` nên không bao giờ bị khớp.
 */
export const LEGACY_AGENT_CREDENTIAL_FILTER = {
  ownerId: null,
  deletedAt: null,
} as const;

export interface RetireLegacyAgentCredentialsResult {
  /** Số token mô hình cũ còn sống tìm thấy (dry-run) hoặc đã xóa mềm (apply). */
  retired: number;
  /** Tên các token đó (chỉ tên, không bao giờ in băm/tiền tố) để người chạy đối chiếu trước khi --apply. */
  names: string[];
}

/**
 * Xóa MỀM mọi token mô hình cũ: đặt `deletedAt`, chuyển `status = DISABLED`. Không xóa cứng (giữ dấu vết), không đụng
 * user dịch vụ cũ (xử lý riêng nếu cần), không đổi gì với token mô hình mới. Chạy lại an toàn vì lần sau bộ lọc
 * (`deletedAt: null`) không còn khớp bản ghi nào. `shouldApply = false` chỉ đếm và liệt kê, không ghi.
 *
 * Lưu ý: token cũ vốn đã không đổi được JWT từ khi triển khai mô hình mới (không có `ownerId`), nên script này chỉ dọn
 * danh sách cho gọn và để dữ liệu nhất quán, không phải bước bảo mật bắt buộc.
 */
export async function retireLegacyAgentCredentials(
  db: Db,
  shouldApply: boolean,
  now: Date = new Date(),
): Promise<RetireLegacyAgentCredentialsResult> {
  const collection = db.collection('agent_credentials');
  const legacy = await collection
    .find(LEGACY_AGENT_CREDENTIAL_FILTER, { projection: { name: 1 } })
    .toArray();
  const names = legacy.map((row) => String(row.name ?? ''));
  if (!shouldApply || legacy.length === 0) {
    return { retired: legacy.length, names };
  }
  // Lọc theo đúng các _id đã liệt kê (không lọc lại toàn bộ) để số báo cáo khớp số thực sự bị đổi.
  const result = await collection.updateMany(
    { _id: { $in: legacy.map((row) => row._id) }, deletedAt: null },
    { $set: { deletedAt: now, status: 'DISABLED', updatedAt: now } },
  );
  return { retired: result.modifiedCount, names };
}

/**
 * Chỉ cho chạy trên MongoDB cục bộ (dev). Mọi host trong URI phải là loopback; có host khác (staging/production) thì
 * từ chối, không có cờ ghi đè: dọn dữ liệu máy chủ thật cần quyết định riêng, không chạy nhầm bằng `.env` sai.
 * Hỗ trợ `mongodb://user:pass@h1:27017,h2:27017/db?...`; `mongodb+srv://` luôn bị từ chối (SRV là cụm từ xa).
 */
export function isLoopbackMongoUri(uri: string): boolean {
  const match = /^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(uri.trim());
  if (!match) return false;
  return match[1].split(',').every((hostPort) => {
    const entry = hostPort.trim();
    // IPv6 viết trong ngoặc vuông (`[::1]:27017`): lấy phần trong ngoặc, không cắt "cổng" nhầm vào địa chỉ.
    const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(entry);
    const host = (
      bracketed ? bracketed[1] : entry.replace(/:\d+$/, '')
    ).toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  });
}

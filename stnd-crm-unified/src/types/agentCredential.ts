/**
 * Kiểu dữ liệu token AI theo TÀI KHOẢN (kế hoạch 02 §3.1, §3.5) — mirror `AgentCredentialResponseDto` của backend sau khi đổi chủ
 * sở hữu từ "user dịch vụ riêng" sang "user thật" (`ownerId`). Token thô CHỈ có trong response tạo/xoay vòng.
 * Quyền khi AI chạy = quyền của chủ token ∩ scope của token: scope chỉ thu hẹp, không bao giờ nới quá quyền chủ.
 */

/** Nhóm tool được phép; enum đóng ở backend (chỉ thêm giá trị mới). `WRITE_APPOINTMENT` do file 03 thêm. */
export const AGENT_SCOPES = ['READ', 'WRITE_CARE_LOG', 'PROPOSE', 'WRITE_APPOINTMENT'] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Bật/tắt đảo ngược được (thay cho "thu hồi" một chiều của mô hình cũ). Xóa là xóa mềm nên không có trạng thái riêng. */
export type AgentCredentialStatus = 'ACTIVE' | 'DISABLED';

/** Số token chưa xóa tối đa mỗi tài khoản (quyết định 2026-12-04). */
export const MAX_AGENT_TOKENS_PER_OWNER = 10;

export interface AgentCredential {
  _id: string;
  /** Chủ token: danh tính và quyền khi AI chạy. */
  ownerId: string;
  name: string;
  description: string;
  tokenPrefix: string;
  scopes: AgentScope[];
  status: AgentCredentialStatus;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  /** Người tạo: bằng `ownerId` khi chủ tự tạo, khác khi Admin tạo hộ (audit ghi rõ). */
  createdBy: string;
  rateLimit: number | null;
  createdAt: string;
}

/** Response tạo/xoay vòng: kèm token thô hiện đúng một lần. */
export interface AgentCredentialWithToken extends AgentCredential {
  token: string;
}

export interface CreateAgentCredentialPayload {
  name: string;
  description?: string;
  scopes: AgentScope[];
  /** ISO 8601, ở tương lai; bỏ trống = không hết hạn. */
  expiresAt?: string;
}

/** Sửa tên, mô tả, scope, hạn dùng (spec: `PATCH`). `expiresAt: null` = bỏ hạn. */
export type UpdateAgentCredentialPayload = Partial<{
  name: string;
  description: string;
  scopes: AgentScope[];
  expiresAt: string | null;
}>;

/** Đích của API quản lý token: chính mình (`/me/...`) hoặc một tài khoản khác (`/users/:id/...`, chỉ Admin). */
export type AgentTokenOwnerRef = { kind: 'me' } | { kind: 'user'; userId: string };

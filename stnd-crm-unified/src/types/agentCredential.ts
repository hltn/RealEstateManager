/**
 * Kiểu dữ liệu Agent credential (tài khoản AI) — mirror `AgentCredentialResponseDto` của backend
 * (`RealEstateBackendApp/src/modules/agent-credentials`). Token thô CHỈ có trong response tạo/xoay vòng.
 */

/** Nhóm tool được phép; enum đóng ở backend (chỉ thêm giá trị mới). */
export const AGENT_SCOPES = ['READ', 'WRITE_CARE_LOG', 'PROPOSE'] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

export type AgentCredentialStatus = 'ACTIVE' | 'REVOKED';

/** Vai trò cho phép của user dịch vụ: không bao giờ ADMIN. */
export type AgentServiceRole = 'STAFF' | 'MANAGER';

export interface AgentCredentialServiceUser {
  displayName: string;
  role: 'ADMIN' | 'EDITOR' | 'MANAGER' | 'STAFF';
  teams: Array<{ id: string; name: string }>;
}

export interface AgentCredential {
  _id: string;
  name: string;
  description: string;
  serviceUserId: string;
  serviceUser: AgentCredentialServiceUser | null;
  tokenPrefix: string;
  scopes: AgentScope[];
  status: AgentCredentialStatus;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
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
  serviceUserDisplayName: string;
  role: AgentServiceRole;
  teamIds?: string[];
  scopes?: AgentScope[];
  /** ISO 8601, ở tương lai; bỏ trống = không hết hạn. */
  expiresAt?: string;
}

import apiAxios from './axios';
import type {
  AgentCredential,
  AgentCredentialWithToken,
  CreateAgentCredentialPayload,
} from '../types/agentCredential';
import type { PaginatedResponse } from '../types/pagination';

/** Danh sách Agent credential — `GET /agent-credentials` (ADMIN only). Không có token/hash, chỉ tiền tố. */
export async function fetchAgentCredentials(
  page: number,
  limit: number,
  signal?: AbortSignal,
): Promise<PaginatedResponse<AgentCredential>> {
  const { data } = await apiAxios.get<PaginatedResponse<AgentCredential>>('/agent-credentials', {
    params: { page, limit },
    signal,
  });
  return data;
}

/** Tạo credential + user dịch vụ — `POST /agent-credentials`. Token thô chỉ có trong response này. */
export async function createAgentCredential(
  payload: CreateAgentCredentialPayload,
): Promise<AgentCredentialWithToken> {
  const { data } = await apiAxios.post<{ data: AgentCredentialWithToken }>('/agent-credentials', payload);
  return data.data;
}

/** Xoay vòng token — `POST /agent-credentials/:id/rotate`. Token cũ chết ngay, token mới hiện một lần. */
export async function rotateAgentCredential(id: string): Promise<AgentCredentialWithToken> {
  const { data } = await apiAxios.post<{ data: AgentCredentialWithToken }>(
    `/agent-credentials/${encodeURIComponent(id)}/rotate`,
  );
  return data.data;
}

/** Thu hồi — `POST /agent-credentials/:id/revoke` (không xóa; gọi lại là no-op). */
export async function revokeAgentCredential(id: string): Promise<AgentCredential> {
  const { data } = await apiAxios.post<{ data: AgentCredential }>(
    `/agent-credentials/${encodeURIComponent(id)}/revoke`,
  );
  return data.data;
}

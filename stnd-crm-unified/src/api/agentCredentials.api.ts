import apiAxios from './axios';
import type {
  AgentCredential,
  AgentCredentialWithToken,
  AgentTokenOwnerRef,
  CreateAgentCredentialPayload,
  UpdateAgentCredentialPayload,
} from '../types/agentCredential';
import type { PaginatedResponse } from '../types/pagination';

/**
 * API token AI theo tài khoản (kế hoạch 02 §3.5). Hai bộ route cùng hình dạng: `/me/agent-tokens` (chủ tài khoản) và
 * `/users/:userId/agent-tokens` (Admin quản lý token của tài khoản khác). Token của người khác trả 404, không 403.
 */
const baseOf = (owner: AgentTokenOwnerRef): string =>
  owner.kind === 'me' ? '/me/agent-tokens' : `/users/${encodeURIComponent(owner.userId)}/agent-tokens`;
const itemOf = (owner: AgentTokenOwnerRef, id: string): string => `${baseOf(owner)}/${encodeURIComponent(id)}`;

/** Danh sách `{ data, meta }`: chỉ tiền tố, không có token/hash. */
export async function fetchAgentCredentials(owner: AgentTokenOwnerRef, signal?: AbortSignal): Promise<PaginatedResponse<AgentCredential>> {
  const { data } = await apiAxios.get<PaginatedResponse<AgentCredential>>(baseOf(owner), { signal });
  return data;
}

/** Tạo token. Token thô chỉ có trong response này. */
export async function createAgentCredential(owner: AgentTokenOwnerRef, payload: CreateAgentCredentialPayload): Promise<AgentCredentialWithToken> {
  const { data } = await apiAxios.post<{ data: AgentCredentialWithToken }>(baseOf(owner), payload);
  return data.data;
}

export async function updateAgentCredential(owner: AgentTokenOwnerRef, id: string, payload: UpdateAgentCredentialPayload): Promise<AgentCredential> {
  const { data } = await apiAxios.patch<{ data: AgentCredential }>(itemOf(owner, id), payload);
  return data.data;
}

/** Xoay vòng: token cũ chết ngay, token mới hiện một lần. */
export async function rotateAgentCredential(owner: AgentTokenOwnerRef, id: string): Promise<AgentCredentialWithToken> {
  const { data } = await apiAxios.post<{ data: AgentCredentialWithToken }>(`${itemOf(owner, id)}/rotate`);
  return data.data;
}

/** Bật/tắt đảo ngược được; lặp lại là no-op. */
export async function setAgentCredentialEnabled(owner: AgentTokenOwnerRef, id: string, enabled: boolean): Promise<AgentCredential> {
  const { data } = await apiAxios.post<{ data: AgentCredential }>(`${itemOf(owner, id)}/${enabled ? 'enable' : 'disable'}`);
  return data.data;
}

/** Xóa mềm. */
export async function deleteAgentCredential(owner: AgentTokenOwnerRef, id: string): Promise<void> {
  await apiAxios.delete(itemOf(owner, id));
}

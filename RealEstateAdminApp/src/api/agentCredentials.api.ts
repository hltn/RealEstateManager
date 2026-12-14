import { crmHttp } from '@crm/api/http/crmHttp';
import type { Paginated } from '@crm/api/types';
import type {
  AgentCredential,
  AgentCredentialWithToken,
  AgentTokenOwnerRef,
  CreateAgentCredentialPayload,
  UpdateAgentCredentialPayload,
} from '../types/agentCredential';

/**
 * API token AI theo tài khoản (kế hoạch 02 §3.5). Hai bộ route cùng hình dạng: `/me/agent-tokens` (chủ tài khoản) và
 * `/users/:userId/agent-tokens` (Admin quản lý token của tài khoản khác). Token không thuộc chủ trả 404 (không 403) để không dò được.
 * Đi qua `crmHttp` để có lỗi chuẩn hóa tiếng Việt và `X-Idempotency-Key` cho route tạo (bấm đúp không sinh hai token).
 */
const baseOf = (owner: AgentTokenOwnerRef): string =>
  owner.kind === 'me' ? '/me/agent-tokens' : `/users/${encodeURIComponent(owner.userId)}/agent-tokens`;
const itemOf = (owner: AgentTokenOwnerRef, id: string): string => `${baseOf(owner)}/${encodeURIComponent(id)}`;

/** Danh sách `{ data, meta }`: chỉ tiền tố, không có token/hash. Tối đa 10 token nên một trang mặc định là đủ. */
export const fetchAgentCredentials = (owner: AgentTokenOwnerRef, signal?: AbortSignal): Promise<Paginated<AgentCredential>> =>
  crmHttp.list<AgentCredential>(baseOf(owner), { signal });

/** Tạo token. Token thô chỉ có trong response này. */
export const createAgentCredential = (owner: AgentTokenOwnerRef, payload: CreateAgentCredentialPayload): Promise<AgentCredentialWithToken> =>
  crmHttp.post<AgentCredentialWithToken>(baseOf(owner), payload, { isIdempotent: true });

export const updateAgentCredential = (owner: AgentTokenOwnerRef, id: string, payload: UpdateAgentCredentialPayload): Promise<AgentCredential> =>
  crmHttp.patch<AgentCredential>(itemOf(owner, id), payload);

/** Xoay vòng: token cũ chết ngay, token mới hiện một lần. */
export const rotateAgentCredential = (owner: AgentTokenOwnerRef, id: string): Promise<AgentCredentialWithToken> =>
  crmHttp.post<AgentCredentialWithToken>(`${itemOf(owner, id)}/rotate`);

/** Bật/tắt đảo ngược được; lặp lại là no-op. */
export const setAgentCredentialEnabled = (owner: AgentTokenOwnerRef, id: string, enabled: boolean): Promise<AgentCredential> =>
  crmHttp.post<AgentCredential>(`${itemOf(owner, id)}/${enabled ? 'enable' : 'disable'}`);

/** Xóa mềm (204). */
export const deleteAgentCredential = (owner: AgentTokenOwnerRef, id: string): Promise<void> => crmHttp.del(itemOf(owner, id));

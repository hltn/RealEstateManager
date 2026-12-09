/**
 * API token AI giả trong bộ nhớ cho test đơn vị: cùng luật backend thật (tối đa 10, tên không phân biệt hoa/thường,
 * token thô chỉ có ở response tạo/xoay vòng, token của người khác trả 404). Test dùng qua `vi.mock` của `agentCredentials.api`.
 */
import { CrmApiException } from '@crm/api/http/crmErrors';
import type { AgentCredential, AgentCredentialWithToken, AgentTokenOwnerRef, CreateAgentCredentialPayload, UpdateAgentCredentialPayload } from '../types/agentCredential';

const ownerKey = (owner: AgentTokenOwnerRef): string => (owner.kind === 'me' ? 'me' : owner.userId);

const fail = (statusCode: number, errorCode: string, message: string): never => {
  throw new CrmApiException({ statusCode, errorCode, message });
};

export const createFakeAgentTokenApi = () => {
  const store = new Map<string, AgentCredential[]>();
  let sequence = 0;
  const calls: string[] = [];
  /** Đặt trước một lỗi cho lần gọi kế tiếp của hàm có tên này. */
  const failNext = new Map<string, CrmApiException>();
  /** Giữ response của hàm này cho đến khi test gọi `release()` (để quan sát Optimistic UI). */
  const gates = new Map<string, Promise<void>>();

  const rowsOf = (owner: AgentTokenOwnerRef): AgentCredential[] => store.get(ownerKey(owner)) ?? [];

  const enter = async (name: string): Promise<void> => {
    calls.push(name);
    const gate = gates.get(name);
    if (gate) await gate;
    const error = failNext.get(name);
    if (error) {
      failNext.delete(name);
      throw error;
    }
  };

  const seedRow = (owner: AgentTokenOwnerRef, patch: Partial<AgentCredential> = {}): AgentCredential => {
    sequence += 1;
    const row: AgentCredential = {
      _id: `tok${sequence}`,
      ownerId: ownerKey(owner),
      name: `Token ${sequence}`,
      description: '',
      tokenPrefix: `rem_${String(sequence).padStart(4, 'x')}`,
      scopes: ['READ'],
      status: 'ACTIVE',
      expiresAt: null,
      lastUsedAt: null,
      lastUsedIp: null,
      createdBy: ownerKey(owner),
      rateLimit: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      ...patch,
    };
    store.set(ownerKey(owner), [row, ...rowsOf(owner)]);
    return row;
  };

  const find = (owner: AgentTokenOwnerRef, id: string): AgentCredential =>
    rowsOf(owner).find((row) => row._id === id) ?? fail(404, 'AGENT_CREDENTIAL_NOT_FOUND', 'Không tìm thấy token');

  return {
    calls,
    failNext: (name: string, error: CrmApiException) => failNext.set(name, error),
    hold: (name: string): (() => void) => {
      let release!: () => void;
      gates.set(name, new Promise<void>((resolve) => (release = () => { gates.delete(name); resolve(); })));
      return release;
    },
    seedRow,
    rowsOf,
    api: {
      fetchAgentCredentials: async (owner: AgentTokenOwnerRef) => {
        await enter('list');
        const data = rowsOf(owner).map((row) => ({ ...row }));
        return { data, meta: { total: data.length, page: 1, limit: 20, totalPages: 1 } };
      },
      createAgentCredential: async (owner: AgentTokenOwnerRef, payload: CreateAgentCredentialPayload): Promise<AgentCredentialWithToken> => {
        await enter('create');
        const live = rowsOf(owner);
        if (live.length >= 10) fail(409, 'AGENT_CREDENTIAL_LIMIT_EXCEEDED', 'Mỗi tài khoản có tối đa 10 token. Hãy xóa bớt token không dùng');
        if (live.some((row) => row.name.toLowerCase() === payload.name.toLowerCase())) fail(409, 'AGENT_CREDENTIAL_NAME_TAKEN', 'Tên token đã tồn tại trong tài khoản này');
        const row = seedRow(owner, { name: payload.name, description: payload.description ?? '', scopes: payload.scopes, expiresAt: payload.expiresAt ?? null });
        return { ...row, token: `rem_secret_${row._id}` };
      },
      updateAgentCredential: async (owner: AgentTokenOwnerRef, id: string, payload: UpdateAgentCredentialPayload) => {
        await enter('update');
        const row = find(owner, id);
        Object.assign(row, payload);
        return { ...row };
      },
      rotateAgentCredential: async (owner: AgentTokenOwnerRef, id: string): Promise<AgentCredentialWithToken> => {
        await enter('rotate');
        const row = find(owner, id);
        row.tokenPrefix = 'rem_newp';
        return { ...row, token: `rem_rotated_${row._id}` };
      },
      setAgentCredentialEnabled: async (owner: AgentTokenOwnerRef, id: string, enabled: boolean) => {
        await enter(enabled ? 'enable' : 'disable');
        const row = find(owner, id);
        row.status = enabled ? 'ACTIVE' : 'DISABLED';
        return { ...row };
      },
      deleteAgentCredential: async (owner: AgentTokenOwnerRef, id: string) => {
        await enter('delete');
        find(owner, id);
        store.set(ownerKey(owner), rowsOf(owner).filter((row) => row._id !== id));
      },
    },
  };
};

/**
 * Hợp đồng HTTP của token AI: đúng đường dẫn `/me/...` và `/users/:id/...`, chỉ route tạo mang X-Idempotency-Key,
 * id trong đường dẫn được mã hóa.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('./axios', () => ({ default: { request } }));

import { resetIdempotencyKeys } from '@crm/api/http/crmHttp';
import {
  createAgentCredential,
  deleteAgentCredential,
  fetchAgentCredentials,
  rotateAgentCredential,
  setAgentCredentialEnabled,
  updateAgentCredential,
} from './agentCredentials.api';

const ME = { kind: 'me' } as const;
const USER = { kind: 'user', userId: 'u 1/x' } as const;

type SentConfig = { method: string; url: string; data?: unknown; headers: Record<string, string> };
const lastConfig = () => request.mock.calls.at(-1)?.[0] as SentConfig;

beforeEach(() => {
  request.mockReset();
  resetIdempotencyKeys();
  request.mockResolvedValue({ data: { data: { _id: 't1' } } });
});

describe('agentCredentials.api', () => {
  it('danh sách: GET /me/agent-tokens và /users/:id/agent-tokens (id được mã hóa)', async () => {
    request.mockResolvedValue({ data: { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } });
    await fetchAgentCredentials(ME);
    expect(lastConfig()).toMatchObject({ method: 'get', url: '/me/agent-tokens' });
    await fetchAgentCredentials(USER);
    expect(lastConfig()).toMatchObject({ method: 'get', url: '/users/u%201%2Fx/agent-tokens' });
  });

  it('tạo: POST kèm X-Idempotency-Key, gửi lặp cùng nội dung dùng cùng khóa; nội dung khác dùng khóa khác', async () => {
    // Lỗi mạng (không có response) giữ khóa để lần gửi lại cùng ý định không sinh hai token.
    request.mockRejectedValue(Object.assign(new Error('mạng'), { isAxiosError: true, code: 'ERR_NETWORK' }));
    const payload = { name: 'Dify', scopes: ['READ' as const] };
    await createAgentCredential(ME, payload).catch(() => undefined);
    const first = lastConfig().headers['X-Idempotency-Key'];
    await createAgentCredential(ME, payload).catch(() => undefined);
    const second = lastConfig().headers['X-Idempotency-Key'];
    await createAgentCredential(ME, { ...payload, name: 'Khác' }).catch(() => undefined);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(lastConfig().headers['X-Idempotency-Key']).not.toBe(first);
    expect(lastConfig()).toMatchObject({ method: 'post', url: '/me/agent-tokens', data: { name: 'Khác', scopes: ['READ'] } });
  });

  it('các route còn lại không gửi khóa idempotency và đúng động từ/đường dẫn', async () => {
    await updateAgentCredential(ME, 't1', { name: 'Mới' });
    expect(lastConfig()).toMatchObject({ method: 'patch', url: '/me/agent-tokens/t1', data: { name: 'Mới' } });
    await rotateAgentCredential(USER, 't1');
    expect(lastConfig()).toMatchObject({ method: 'post', url: '/users/u%201%2Fx/agent-tokens/t1/rotate' });
    await setAgentCredentialEnabled(ME, 't1', false);
    expect(lastConfig()).toMatchObject({ method: 'post', url: '/me/agent-tokens/t1/disable' });
    await setAgentCredentialEnabled(ME, 't1', true);
    expect(lastConfig()).toMatchObject({ method: 'post', url: '/me/agent-tokens/t1/enable' });
    await deleteAgentCredential(USER, 't1');
    expect(lastConfig()).toMatchObject({ method: 'delete', url: '/users/u%201%2Fx/agent-tokens/t1' });
    for (const [config] of request.mock.calls) expect((config as SentConfig).headers['X-Idempotency-Key']).toBeUndefined();
  });

  it('tạo thành công trả bản ghi kèm token thô lấy từ { data }', async () => {
    request.mockResolvedValue({ data: { data: { _id: 't9', token: 'rem_abc' } } });
    expect(await createAgentCredential(ME, { name: 'A', scopes: ['READ'] })).toEqual({ _id: 't9', token: 'rem_abc' });
  });
});

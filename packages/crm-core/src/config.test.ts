import type { AxiosInstance } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { configureCrmCore, getCrmCoreConfig, getHttpClient, getInjectedRandomUuid, resetCrmCoreConfig, useCrmAuthUser } from './config';
import { crmHttp, resetIdempotencyKeys } from './api/http/crmHttp';

const fakeClient = (request: (config: unknown) => unknown = async () => ({ data: { data: null } })): AxiosInstance => ({ request }) as unknown as AxiosInstance;
const noUser = () => null;

afterEach(() => {
  resetCrmCoreConfig();
  resetIdempotencyKeys();
});

describe('configureCrmCore: fail-fast khi chưa cấu hình', () => {
  it('getCrmCoreConfig / getHttpClient ném lỗi nêu rõ cần gọi configureCrmCore', () => {
    expect(() => getCrmCoreConfig()).toThrow(/configureCrmCore/);
    expect(() => getHttpClient()).toThrow(/chưa được cấu hình/);
  });

  it('dùng crmHttp khi chưa cấu hình: Promise bị từ chối bằng lỗi cấu hình, không phải lỗi mạng/undefined mơ hồ', async () => {
    await expect(crmHttp.get('/crm/customers')).rejects.toThrow(/configureCrmCore/);
  });

  it('hook useCrmAuthUser ném lỗi khi chưa cấu hình', () => {
    expect(() => renderHook(() => useCrmAuthUser())).toThrow(/configureCrmCore/);
  });

  it('sau resetCrmCoreConfig lại fail-fast như ban đầu', () => {
    configureCrmCore({ httpClient: fakeClient(), useAuthUser: noUser });
    expect(() => getCrmCoreConfig()).not.toThrow();
    resetCrmCoreConfig();
    expect(() => getCrmCoreConfig()).toThrow(/configureCrmCore/);
  });
});

describe('configureCrmCore: kiểm tra đầu vào', () => {
  it('thiếu httpClient hoặc httpClient không có request -> TypeError', () => {
    expect(() => configureCrmCore({ useAuthUser: noUser } as never)).toThrow(TypeError);
    expect(() => configureCrmCore({ httpClient: {} as AxiosInstance, useAuthUser: noUser })).toThrow(/httpClient/);
    expect(() => configureCrmCore(undefined as never)).toThrow(TypeError);
  });

  it('thiếu useAuthUser hoặc không phải hàm -> TypeError', () => {
    expect(() => configureCrmCore({ httpClient: fakeClient() } as never)).toThrow(/useAuthUser/);
    expect(() => configureCrmCore({ httpClient: fakeClient(), useAuthUser: 'x' as never })).toThrow(TypeError);
  });

  it('randomUuid có mặt nhưng không phải hàm -> TypeError; không truyền thì hợp lệ', () => {
    expect(() => configureCrmCore({ httpClient: fakeClient(), useAuthUser: noUser, randomUuid: 'x' as never })).toThrow(/randomUuid/);
    expect(() => configureCrmCore({ httpClient: fakeClient(), useAuthUser: noUser })).not.toThrow();
    expect(getInjectedRandomUuid()).toBeUndefined();
  });

  it('đầu vào sai KHÔNG làm hỏng cấu hình hợp lệ đang có', () => {
    const client = fakeClient();
    configureCrmCore({ httpClient: client, useAuthUser: noUser });
    expect(() => configureCrmCore({ httpClient: {} as AxiosInstance, useAuthUser: noUser })).toThrow();
    expect(getHttpClient()).toBe(client);
  });
});

describe('configureCrmCore: phụ thuộc đã tiêm được dùng thật', () => {
  it('httpClient tiêm vào nhận request của crmHttp; gọi lại configure ghi đè client', async () => {
    const first = vi.fn(async () => ({ data: { data: 'một' } }));
    const second = vi.fn(async () => ({ data: { data: 'hai' } }));
    configureCrmCore({ httpClient: fakeClient(first), useAuthUser: noUser });
    expect(await crmHttp.get('/x')).toBe('một');
    configureCrmCore({ httpClient: fakeClient(second), useAuthUser: noUser });
    expect(await crmHttp.get('/x')).toBe('hai');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('useAuthUser tiêm vào được gọi như hook và trả đúng người dùng', () => {
    const user = { _id: 'u1', displayName: 'An', role: 'STAFF' };
    configureCrmCore({ httpClient: fakeClient(), useAuthUser: () => user });
    expect(renderHook(() => useCrmAuthUser()).result.current).toBe(user);
  });

  it('randomUuid tiêm vào được dùng để sinh X-Idempotency-Key', async () => {
    const request = vi.fn(async (_config: unknown) => ({ data: { data: null } }));
    configureCrmCore({ httpClient: fakeClient(request), useAuthUser: noUser, randomUuid: () => 'uuid-tiem-vao' });
    await crmHttp.post('/crm/customers', { fullName: 'An' }, { isIdempotent: true });
    const config = request.mock.calls[0]?.[0] as { headers: Record<string, string> };
    expect(config.headers['X-Idempotency-Key']).toBe('uuid-tiem-vao');
  });

  it('không tiêm randomUuid: khóa idempotency vẫn được sinh (crypto.randomUUID hoặc dự phòng)', async () => {
    const request = vi.fn(async (_config: unknown) => ({ data: { data: null } }));
    configureCrmCore({ httpClient: fakeClient(request), useAuthUser: noUser });
    await crmHttp.post('/crm/customers', { fullName: 'An' }, { isIdempotent: true });
    const config = request.mock.calls[0]?.[0] as { headers: Record<string, string> };
    expect(config.headers['X-Idempotency-Key']).toMatch(/\S{8,}/);
  });
});

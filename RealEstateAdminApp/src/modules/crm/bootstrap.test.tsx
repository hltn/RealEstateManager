import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { configureCrmCore, getCrmCoreConfig } from '@stnd/crm-core/config';
import { useCrmActor } from '@crm/api';
import apiAxios from '../../api/axios';
import { useAuthStore } from '../../stores/auth.store';
import type { AuthUser } from '../../types/user';

// Điểm nối web <-> crm-core (bootstrap.ts): `useAuthUser` PHẢI đọc auth store thật. Test dùng `useAuthStore` thật
// (không mock) để mutation kiểu `useAuthUser: () => { useAuthStore(...); return null }` làm test đỏ ngay ở unit test,
// không phải đợi E2E.

const makeUser = (extra: Partial<AuthUser> = {}): AuthUser => ({ _id: 'u1', email: 'a@b.vn', displayName: 'A', role: 'STAFF', ...extra }) as AuthUser;
const useInjectedAuthUser = () => getCrmCoreConfig().useAuthUser();

beforeEach(() => {
  // Trạng thái đầu phiên: chưa đăng nhập VÀ chưa chạy xong GET /auth/me (clearAuth() sẽ đặt isInitialized = true nên dùng setState).
  useAuthStore.setState({ accessToken: null, user: null, isInitialized: false });
});

describe('bootstrap: useAuthUser đọc auth store thật của web', () => {
  it('chưa khởi tạo / chưa đăng nhập -> null; actor CRM rơi về Nhân viên không có id', () => {
    expect(useAuthStore.getState().isInitialized).toBe(false);
    expect(renderHook(() => useInjectedAuthUser()).result.current).toBeNull();
    expect(renderHook(() => useCrmActor()).result.current).toEqual({ userId: '', role: 'STAFF', teamId: null, managedTeamIds: [] });
  });

  it('đã đăng nhập -> đúng người dùng trong store; useCrmActor của crm-core thấy đúng vai trò, nhóm, nhóm quản lý', () => {
    const user = makeUser({ role: 'MANAGER', teamId: 't1', managedTeamIds: ['t1', 't2'] });
    useAuthStore.getState().setAuth('token', user);
    expect(renderHook(() => useInjectedAuthUser()).result.current).toBe(user);
    expect(renderHook(() => useCrmActor()).result.current).toEqual({ userId: 'u1', role: 'MANAGER', teamId: 't1', managedTeamIds: ['t1', 't2'] });
  });

  it('EDITOR (không có quyền CRM) -> coi như Nhân viên (ít quyền nhất), vẫn đúng id', () => {
    useAuthStore.getState().setAuth('token', makeUser({ role: 'EDITOR' }));
    expect(renderHook(() => useCrmActor()).result.current).toMatchObject({ userId: 'u1', role: 'STAFF' });
  });

  it('phản ứng theo store: đăng nhập -> markInitialized (cùng tham chiếu) -> đổi tài khoản -> đăng xuất', () => {
    const { result } = renderHook(() => ({ user: useInjectedAuthUser(), actor: useCrmActor() }));
    expect(result.current.user).toBeNull();

    const admin = makeUser({ role: 'ADMIN' });
    act(() => useAuthStore.getState().setAuth('token', admin));
    expect(result.current.user).toBe(admin);
    expect(result.current.actor).toMatchObject({ userId: 'u1', role: 'ADMIN' });
    const actorBefore = result.current.actor;

    // Đổi phần không liên quan tới người dùng: actor giữ nguyên tham chiếu (không render lại thừa cho cả cây).
    act(() => useAuthStore.getState().markInitialized());
    expect(result.current.user).toBe(admin);
    expect(result.current.actor).toBe(actorBefore);

    const staff = makeUser({ _id: 'u2', role: 'STAFF', teamId: 't9' });
    act(() => useAuthStore.getState().setAuth('token2', staff));
    expect(result.current.user).toBe(staff);
    expect(result.current.actor).toEqual({ userId: 'u2', role: 'STAFF', teamId: 't9', managedTeamIds: [] });

    act(() => useAuthStore.getState().clearAuth());
    expect(useAuthStore.getState().isInitialized).toBe(true);
    expect(result.current.user).toBeNull();
    expect(result.current.actor).toEqual({ userId: '', role: 'STAFF', teamId: null, managedTeamIds: [] });
  });
});

describe('bootstrap: các phụ thuộc còn lại', () => {
  it('httpClient là apiAxios dùng chung; randomUuid trả chuỗi khác nhau mỗi lần', () => {
    const config = getCrmCoreConfig();
    expect(config.httpClient).toBe(apiAxios);
    const first = config.randomUuid?.();
    expect(first).toEqual(expect.any(String));
    expect(config.randomUuid?.()).not.toBe(first);
  });

  it('cấu hình lại bằng client khác thì đổi theo, rồi khôi phục để không ảnh hưởng test khác', () => {
    const original = getCrmCoreConfig();
    const other = { request: async () => ({ data: {} }) } as unknown as typeof apiAxios;
    configureCrmCore({ ...original, httpClient: other });
    expect(getCrmCoreConfig().httpClient).toBe(other);
    configureCrmCore(original);
    expect(getCrmCoreConfig().httpClient).toBe(apiAxios);
  });
});

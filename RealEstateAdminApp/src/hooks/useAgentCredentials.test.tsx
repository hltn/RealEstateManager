import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { CrmApiException } from '@crm/api/http/crmErrors';
import { createFakeAgentTokenApi } from '../test/fakeAgentTokenApi';
import { agentCredentialsKey, describeAgentTokenError, useAgentCredentialActions, useAgentCredentials } from './useAgentCredentials';

type Fake = ReturnType<typeof createFakeAgentTokenApi>;
const holder = vi.hoisted(() => ({ fake: null as unknown as Fake }));
vi.mock('../api/agentCredentials.api', () => ({
  fetchAgentCredentials: (...args: Parameters<Fake['api']['fetchAgentCredentials']>) => holder.fake.api.fetchAgentCredentials(...args),
  createAgentCredential: (...args: Parameters<Fake['api']['createAgentCredential']>) => holder.fake.api.createAgentCredential(...args),
  updateAgentCredential: (...args: Parameters<Fake['api']['updateAgentCredential']>) => holder.fake.api.updateAgentCredential(...args),
  rotateAgentCredential: (...args: Parameters<Fake['api']['rotateAgentCredential']>) => holder.fake.api.rotateAgentCredential(...args),
  setAgentCredentialEnabled: (...args: Parameters<Fake['api']['setAgentCredentialEnabled']>) => holder.fake.api.setAgentCredentialEnabled(...args),
  deleteAgentCredential: (...args: Parameters<Fake['api']['deleteAgentCredential']>) => holder.fake.api.deleteAgentCredential(...args),
}));

const ME = { kind: 'me' } as const;
const U2 = { kind: 'user', userId: 'u2' } as const;
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  holder.fake = createFakeAgentTokenApi();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => cleanup());

describe('describeAgentTokenError', () => {
  const err = (statusCode: number, message: string) => new CrmApiException({ statusCode, errorCode: 'X', message });
  it('401 và 404 dùng câu riêng; 409/400 giữ lời backend; lỗi không có lời thì dùng lời dự phòng', () => {
    expect(describeAgentTokenError(err(401, 'x'), 'dự phòng')).toContain('đăng nhập lại');
    expect(describeAgentTokenError(err(404, 'x'), 'dự phòng')).toContain('không còn tồn tại');
    expect(describeAgentTokenError(err(409, 'Tên token đã tồn tại trong tài khoản này'), 'dự phòng')).toBe('Tên token đã tồn tại trong tài khoản này');
    expect(describeAgentTokenError(err(400, 'Hạn dùng phải ở tương lai'), 'dự phòng')).toBe('Hạn dùng phải ở tương lai');
    expect(describeAgentTokenError(err(500, ''), 'dự phòng')).toBe('dự phòng');
  });
});

describe('khóa cache theo chủ token', () => {
  it('me và từng tài khoản có khóa riêng, Admin chuyển tài khoản không lẫn dữ liệu', async () => {
    expect(agentCredentialsKey(ME)).toEqual(['agent-credentials', 'me']);
    expect(agentCredentialsKey(U2)).toEqual(['agent-credentials', 'u2']);
    holder.fake.seedRow(ME, { name: 'Của tôi' });
    holder.fake.seedRow(U2, { name: 'Của u2' });
    const mine = renderHook(() => useAgentCredentials(ME), { wrapper });
    const theirs = renderHook(() => useAgentCredentials(U2), { wrapper });
    await waitFor(() => expect(mine.result.current.data?.data[0].name).toBe('Của tôi'));
    await waitFor(() => expect(theirs.result.current.data?.data[0].name).toBe('Của u2'));
  });
});

describe('useAgentCredentialActions', () => {
  const setup = (owner: typeof ME | typeof U2 = ME) => {
    const onIssued = vi.fn();
    const onError = vi.fn();
    const onSuccess = vi.fn();
    const list = renderHook(() => useAgentCredentials(owner), { wrapper });
    const actions = renderHook(() => useAgentCredentialActions(owner, { onIssued, onError, onSuccess }), { wrapper });
    return { onIssued, onError, onSuccess, list, actions };
  };

  it('tạo: token thô đi qua onIssued và KHÔNG có trong kết quả mutation; danh sách được làm mới', async () => {
    const { onIssued, list, actions } = setup();
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    let result: unknown;
    await act(async () => {
      result = await actions.result.current.create.mutateAsync({ name: 'A', scopes: ['READ'] });
    });
    expect(onIssued).toHaveBeenCalledWith({ credentialName: 'A', token: expect.stringMatching(/^rem_secret_/), kind: 'create' });
    expect(JSON.stringify(result)).not.toContain('rem_secret_');
    // Đọc thẳng cache: đây là nơi invalidate ghi kết quả làm mới.
    await waitFor(() => expect(client.getQueryData<{ data: unknown[] }>(agentCredentialsKey(ME))?.data).toHaveLength(1));
  });

  it('xoay vòng báo kind=rotate cho hộp hiện một lần', async () => {
    const row = holder.fake.seedRow(ME, { name: 'A' });
    const { onIssued, actions } = setup();
    await act(async () => {
      await actions.result.current.rotate.mutateAsync(row._id);
    });
    expect(onIssued).toHaveBeenCalledWith({ credentialName: 'A', token: expect.stringMatching(/^rem_rotated_/), kind: 'rotate' });
  });

  it('bật/tắt lạc quan: cache đổi trước khi API trả lời, lỗi thì hoàn về và báo qua onError', async () => {
    const row = holder.fake.seedRow(ME, { name: 'A' });
    const { onError, list, actions } = setup();
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));

    const release = holder.fake.hold('disable');
    holder.fake.failNext('disable', new CrmApiException({ statusCode: 500, errorCode: 'INTERNAL_ERROR', message: 'Lỗi hệ thống' }));
    let pending!: Promise<unknown>;
    act(() => {
      pending = actions.result.current.toggle.mutateAsync({ id: row._id, enabled: false }).catch(() => undefined);
    });
    await waitFor(() => expect(client.getQueryData<{ data: { status: string }[] }>(agentCredentialsKey(ME))?.data[0].status).toBe('DISABLED'));
    release();
    await act(async () => {
      await pending;
    });
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Lỗi hệ thống'));
    await waitFor(() => expect(list.result.current.data?.data[0].status).toBe('ACTIVE'));
  });

  it('thao tác với token của người khác (404) báo "không còn tồn tại" và không xóa gì', async () => {
    const other = holder.fake.seedRow(U2, { name: 'Của u2' });
    const { onError, actions } = setup(ME);
    await act(async () => {
      await actions.result.current.remove.mutateAsync(other._id).catch(() => undefined);
    });
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('không còn tồn tại'));
    expect(holder.fake.rowsOf(U2)).toHaveLength(1);
  });
});

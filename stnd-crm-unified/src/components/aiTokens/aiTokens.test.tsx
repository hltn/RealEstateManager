/**
 * Token AI theo tài khoản, chạy trên mock adapter THẬT (cùng luật với backend sẽ có): hiện token một lần, giới hạn 10 token,
 * Admin xem token của người khác, người thường bị chặn.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import apiAxios from '../../api/axios';
import { createAgentCredential, fetchAgentCredentials } from '../../api/agentCredentials.api';
import RoleGuard from '../auth/RoleGuard';
import AiTokensScreen from '../../screens/AiTokensScreen';
import UserAiTokensScreen from '../../screens/UserAiTokensScreen';
import { mockAdapter } from '../../mocks/mockAdapter';
import { toAuthUser } from '../../mocks/mockUser';
import { useAuthStore } from '../../stores/auth.store';
import { SEED_TEAMS, SEED_USERS } from '@crm/data/seedCatalogs';
import { UserRole } from '../../types/user';
import { MAX_AGENT_TOKENS_PER_OWNER } from '../../types/agentCredential';
import type { AdminUser } from '@crm/types/crm';

const loginAs = (userId: string) => {
  const user = SEED_USERS.find((item) => item.id === userId) as AdminUser;
  useAuthStore.setState({ user: toAuthUser(user, SEED_TEAMS) });
};

let client: QueryClient;
const renderAt = (path: string) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/account/ai-tokens" element={<AiTokensScreen />} />
          <Route path="/crm/today" element={<p>CRM hôm nay</p>} />
          <Route
            path="/users/:id/ai-tokens"
            element={
              <RoleGuard allowedRoles={[UserRole.ADMIN]} fallback={<p>Bạn không có quyền truy cập trang này.</p>}>
                <UserAiTokensScreen />
              </RoleGuard>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

/** Token thô không được nằm trong cache nào của React Query (query hay mutation). */
const cacheDump = () =>
  JSON.stringify([
    client.getQueryCache().getAll().map((query) => query.state.data),
    client.getMutationCache().getAll().map((mutation) => [mutation.state.data, mutation.state.variables]),
  ]);

describe('Token AI theo tài khoản', () => {
  beforeAll(() => {
    apiAxios.defaults.adapter = mockAdapter;
  });
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
  });
  afterEach(() => cleanup());

  it('token hiện đúng một lần: không đóng được trước khi sao chép, đóng rồi không còn ở đâu, danh sách chỉ có tiền tố', async () => {
    loginAs('thao');
    renderAt('/account/ai-tokens');
    expect(await screen.findByText('Dify chăm sóc Simona')).toBeInTheDocument();
    expect(screen.getByText(/giao ∩ scope/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tạo token' }));
    fireEvent.change(await screen.findByLabelText('Tên token'), { target: { value: 'Bot thử test' } });
    // WRITE_APPOINTMENT không được chọn sẵn và có lời giải thích.
    expect(screen.getByLabelText(/Tạo lịch hẹn/)).not.toBeChecked();
    expect(screen.getByText(/tạo lịch hẹn ở bước hẹn gặp của workflow/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tạo và nhận token' }));

    const dialog = await screen.findByRole('alertdialog');
    const token = (within(dialog).getByLabelText('Token') as HTMLInputElement).value;
    expect(token).toMatch(/^rem_/);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('chỉ hiện đúng một lần');
    expect(cacheDump()).not.toContain(token);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Sao chép token' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(token));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Tôi đã lưu token' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.queryByDisplayValue(token)).not.toBeInTheDocument();
    expect(await screen.findByText('Bot thử test')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(token);
    expect(cacheDump()).not.toContain(token);
  });

  it('đủ 10 token: nút tạo bị khóa kèm lời giải thích, API trả 409', async () => {
    loginAs('thao');
    const mine = await fetchAgentCredentials({ kind: 'me' });
    for (let index = mine.data.length; index < MAX_AGENT_TOKENS_PER_OWNER; index += 1) {
      await createAgentCredential({ kind: 'me' }, { name: `Token đệm ${index}`, scopes: ['READ'] });
    }
    await expect(createAgentCredential({ kind: 'me' }, { name: 'Token thứ 11', scopes: ['READ'] })).rejects.toMatchObject({ response: { status: 409 } });

    renderAt('/account/ai-tokens');
    await waitFor(() => expect(screen.getByTestId('ai-token-count')).toHaveTextContent('10/10'));
    expect(screen.getByRole('button', { name: 'Tạo token' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Đã đủ 10 token');
  }, 20_000);

  it('Admin xem và quản lý token của tài khoản khác với banner "Đang xem token của"', async () => {
    loginAs('admin');
    renderAt('/users/tuan/ai-tokens');
    const target = SEED_USERS.find((user) => user.id === 'tuan') as AdminUser;
    expect(await screen.findByText(target.displayName)).toBeInTheDocument();
    expect(screen.getByText(/Đang xem token của/)).toBeInTheDocument();
    expect(await screen.findByText('n8n nhắc việc')).toBeInTheDocument();
    // Không lẫn token của Thảo.
    expect(screen.queryByText('Dify chăm sóc Simona')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tắt n8n nhắc việc' }));
    expect(await screen.findByRole('button', { name: 'Bật n8n nhắc việc' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sửa n8n nhắc việc' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xóa n8n nhắc việc' })).toBeInTheDocument();
  });

  it('người thường bị chặn: route Admin chuyển người thường về CRM và API trả 403 khi tự gọi sang tài khoản khác', async () => {
    loginAs('tuan');
    renderAt('/users/thao/ai-tokens');
    // RoleGuard đưa nhân viên CRM về màn CRM mặc định (không cho vào route Admin), nên không có banner hay token nào.
    expect(await screen.findByText('CRM hôm nay')).toBeInTheDocument();
    expect(screen.queryByText(/Đang xem token của/)).not.toBeInTheDocument();
    expect(screen.queryByText('Dify chăm sóc Simona')).not.toBeInTheDocument();

    await expect(fetchAgentCredentials({ kind: 'user', userId: 'thao' })).rejects.toMatchObject({ response: { status: 403 } });
    // Token của Thảo không lọt sang `/me` của Tuấn.
    const mine = await fetchAgentCredentials({ kind: 'me' });
    expect(mine.data.every((token) => token.ownerId === 'tuan')).toBe(true);
  });
});

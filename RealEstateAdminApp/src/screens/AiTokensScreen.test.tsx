import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { MemoryRouterProps } from 'react-router-dom';
import { createFakeAgentTokenApi } from '../test/fakeAgentTokenApi';
import AiTokensScreen from './AiTokensScreen';
import UserAiTokensScreen from './UserAiTokensScreen';

type Fake = ReturnType<typeof createFakeAgentTokenApi>;
const holder = vi.hoisted(() => ({ fake: null as unknown as Fake }));
vi.mock('../api/agentCredentials.api', () => ({
  fetchAgentCredentials: (...args: Parameters<Fake['api']['fetchAgentCredentials']>) => holder.fake.api.fetchAgentCredentials(...args),
  createAgentCredential: vi.fn(),
  updateAgentCredential: vi.fn(),
  rotateAgentCredential: vi.fn(),
  setAgentCredentialEnabled: vi.fn(),
  deleteAgentCredential: vi.fn(),
}));
const fetchUsers = vi.hoisted(() => vi.fn());
vi.mock('../api/users.api', () => ({ fetchUsers }));

const renderAt = (path: string | NonNullable<MemoryRouterProps['initialEntries']>[number]) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/account/ai-tokens" element={<AiTokensScreen />} />
          <Route path="/users/:id/ai-tokens" element={<UserAiTokensScreen />} />
          <Route path="/users" element={<p>Danh sách tài khoản</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  holder.fake = createFakeAgentTokenApi();
  fetchUsers.mockReset();
});
afterEach(() => cleanup());

describe('AiTokensScreen', () => {
  it('chỉ hiện token của chính mình, kèm chú thích quyền giao ∩ scope', async () => {
    holder.fake.seedRow({ kind: 'me' }, { name: 'Của tôi' });
    holder.fake.seedRow({ kind: 'user', userId: 'u2' }, { name: 'Của người khác' });
    renderAt('/account/ai-tokens');
    expect(await screen.findByText('Của tôi')).toBeInTheDocument();
    expect(screen.queryByText('Của người khác')).not.toBeInTheDocument();
    expect(screen.getByText(/giao ∩ scope/)).toBeInTheDocument();
  });
});

describe('UserAiTokensScreen (Admin)', () => {
  it('lấy đúng token của tài khoản trong URL và hiện banner "Đang xem token của <tên>"', async () => {
    fetchUsers.mockResolvedValue({ data: [{ _id: 'u2', displayName: 'Bình Staff', email: 'binh@example.com' }], meta: { total: 1, page: 1, limit: 200, totalPages: 1 } });
    holder.fake.seedRow({ kind: 'me' }, { name: 'Của tôi' });
    holder.fake.seedRow({ kind: 'user', userId: 'u2' }, { name: 'Của Bình' });
    renderAt('/users/u2/ai-tokens');
    expect(await screen.findByText('Của Bình')).toBeInTheDocument();
    expect(screen.queryByText('Của tôi')).not.toBeInTheDocument();
    expect(await screen.findByText('Bình Staff')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Đang xem token của Bình Staff (binh@example.com)');
    expect(screen.getByRole('link', { name: /Quay lại quản lý tài khoản/ })).toHaveAttribute('href', '/users');
    // Backend chỉ nhận limit tối đa 100: gửi 200 bị 400 và banner mất tên (lỗi này từng lọt vì prototype dùng API giả).
    expect(fetchUsers).toHaveBeenCalledWith(1, 100, expect.anything());
  });

  it('đi từ màn quản lý người dùng (có state): hiện tên ngay và không gọi danh sách người dùng', async () => {
    holder.fake.seedRow({ kind: 'user', userId: 'u2' }, { name: 'Của Bình' });
    renderAt({ pathname: '/users/u2/ai-tokens', state: { owner: { displayName: 'Bình Staff', email: 'binh@example.com' } } });
    expect(await screen.findByText('Của Bình')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Đang xem token của Bình Staff (binh@example.com)');
    expect(fetchUsers).not.toHaveBeenCalled();
  });

  it('không tìm thấy tên trong danh bạ thì hiện id thay vì để trống', async () => {
    fetchUsers.mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 200, totalPages: 0 } });
    renderAt('/users/u9/ai-tokens');
    expect(await screen.findByText('u9')).toBeInTheDocument();
  });
});

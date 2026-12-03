import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import AgentCredentialsScreen from './AgentCredentialsScreen';
import {
  createAgentCredential,
  fetchAgentCredentials,
  revokeAgentCredential,
  rotateAgentCredential,
} from '../api/agentCredentials.api';
import type { AgentCredential } from '../types/agentCredential';

vi.mock('../api/agentCredentials.api', () => ({
  fetchAgentCredentials: vi.fn(),
  createAgentCredential: vi.fn(),
  rotateAgentCredential: vi.fn(),
  revokeAgentCredential: vi.fn(),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@crm/api', () => ({
  useTeamOptions: () => ({
    isLoading: false,
    data: [
      { id: 't-a', name: 'Nhóm A', managerIds: [], code: 'A', memberCount: 1, isActive: true },
      { id: 't-b', name: 'Nhóm B', managerIds: [], code: 'B', memberCount: 1, isActive: false },
    ],
  }),
}));

const TOKEN = 'rem_SECRET_TOKEN_VALUE_123';
const NEW_TOKEN = 'rem_ROTATED_TOKEN_VALUE_456';

const credential: AgentCredential = {
  _id: 'c-1',
  name: 'Dify chăm sóc',
  description: '',
  serviceUserId: 'u-ai',
  serviceUser: { displayName: 'Trợ lý AI - Dify', role: 'MANAGER', teams: [{ id: 't-a', name: 'Nhóm A' }] },
  tokenPrefix: 'rem_ab12',
  scopes: ['READ'],
  status: 'ACTIVE',
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  lastUsedIp: null,
  createdBy: 'u-admin',
  rateLimit: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const writeText = vi.fn().mockResolvedValue(undefined);
let client: QueryClient;

function renderScreen() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AgentCredentialsScreen />
    </QueryClientProvider>,
  );
}

/** Token không được nằm ở bất kỳ cache nào của React Query (query hay mutation). */
const cacheDump = () =>
  JSON.stringify([
    client.getQueryCache().getAll().map((query) => query.state.data),
    client.getMutationCache().getAll().map((mutation) => [mutation.state.data, mutation.state.variables]),
  ]);

describe('AgentCredentialsScreen', () => {
  beforeEach(() => {
    vi.mocked(fetchAgentCredentials).mockReset().mockResolvedValue({
      data: [credential],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
    vi.mocked(createAgentCredential).mockReset();
    vi.mocked(rotateAgentCredential).mockReset();
    vi.mocked(revokeAgentCredential).mockReset();
    vi.mocked(toast.error).mockClear();
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  it('hiện danh sách với tiền tố token, tài khoản AI, vai trò, nhóm và trạng thái', async () => {
    renderScreen();
    expect(await screen.findByText('Dify chăm sóc')).toBeInTheDocument();
    expect(screen.getByText('rem_ab12…')).toBeInTheDocument();
    expect(screen.getByText('Trợ lý AI - Dify')).toBeInTheDocument();
    expect(screen.getByText('MANAGER · Nhóm A')).toBeInTheDocument();
    expect(screen.getByText('Hoạt động')).toBeInTheDocument();
    expect(screen.getByText('Chưa dùng')).toBeInTheDocument();
  });

  it('tạo credential MANAGER có nhóm: gửi đúng payload, hiện token một lần, đóng thì token biến mất và không vào cache', async () => {
    vi.mocked(createAgentCredential).mockResolvedValue({ ...credential, token: TOKEN });
    renderScreen();
    await screen.findByText('Dify chăm sóc');

    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản AI' }));
    fireEvent.change(screen.getByLabelText('Tên credential'), { target: { value: 'Claude Code' } });
    fireEvent.change(screen.getByLabelText('Tên hiển thị của tài khoản AI'), { target: { value: 'Trợ lý AI - Claude' } });
    fireEvent.click(screen.getByLabelText('Quản lý (MANAGER)'));
    // Nhóm đã tắt (Nhóm B) không được chọn.
    expect(screen.queryByLabelText('Nhóm B')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Nhóm A'));
    fireEvent.click(screen.getByRole('button', { name: 'Tạo và nhận token' }));

    await waitFor(() =>
      expect(createAgentCredential).toHaveBeenCalledWith({
        name: 'Claude Code',
        description: undefined,
        serviceUserDisplayName: 'Trợ lý AI - Claude',
        role: 'MANAGER',
        teamIds: ['t-a'],
        scopes: ['READ'],
        expiresAt: undefined,
      }),
    );
    const tokenInput = await screen.findByLabelText('Token');
    expect(tokenInput).toHaveValue(TOKEN);
    expect(screen.getByText(/Token chỉ hiện đúng một lần/)).toBeInTheDocument();
    expect(cacheDump()).not.toContain(TOKEN);

    fireEvent.click(screen.getByRole('button', { name: 'Sao chép token' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(TOKEN));
    expect(await screen.findByRole('button', { name: 'Đã sao chép' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tôi đã lưu token' }));
    await waitFor(() => expect(screen.queryByLabelText('Token')).not.toBeInTheDocument());
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(cacheDump()).not.toContain(TOKEN);
  });

  it('báo lỗi khi chưa chọn nhóm tool và không gọi API', async () => {
    renderScreen();
    await screen.findByText('Dify chăm sóc');
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản AI' }));
    fireEvent.change(screen.getByLabelText('Tên credential'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('Tên hiển thị của tài khoản AI'), { target: { value: 'Trợ lý X' } });
    fireEvent.click(screen.getByLabelText('Đọc'));
    fireEvent.click(screen.getByRole('button', { name: 'Tạo và nhận token' }));
    expect(await screen.findByText('Chọn ít nhất một nhóm tool')).toBeInTheDocument();
    expect(createAgentCredential).not.toHaveBeenCalled();
  });

  it('xoay vòng: phải xác nhận, rồi hiện token mới một lần', async () => {
    vi.mocked(rotateAgentCredential).mockResolvedValue({ ...credential, tokenPrefix: 'rem_zz99', token: NEW_TOKEN });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Xoay vòng token Dify chăm sóc' }));
    expect(rotateAgentCredential).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xoay vòng' }));

    expect(await screen.findByLabelText('Token')).toHaveValue(NEW_TOKEN);
    expect(rotateAgentCredential).toHaveBeenCalledWith('c-1');
    expect(cacheDump()).not.toContain(NEW_TOKEN);
    fireEvent.click(screen.getByRole('button', { name: 'Tôi đã lưu token' }));
    await waitFor(() => expect(screen.queryByLabelText('Token')).not.toBeInTheDocument());
  });

  it('thu hồi: dòng đổi sang "Đã thu hồi" ngay (optimistic) và khóa nút', async () => {
    let resolveRevoke: (value: AgentCredential) => void = () => {};
    vi.mocked(revokeAgentCredential).mockReturnValue(new Promise((resolve) => (resolveRevoke = resolve)));
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Thu hồi Dify chăm sóc' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Thu hồi' }));

    expect(await screen.findByText('Đã thu hồi')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thu hồi Dify chăm sóc' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Xoay vòng token Dify chăm sóc' })).toBeDisabled();
    resolveRevoke({ ...credential, status: 'REVOKED', revokedAt: '2026-12-03T00:00:00.000Z' });
  });

  it('thu hồi lỗi: hoàn về trạng thái cũ và báo lỗi', async () => {
    vi.mocked(revokeAgentCredential).mockRejectedValue(new Error('boom'));
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Thu hồi Dify chăm sóc' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Thu hồi' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Không thể thu hồi credential.'));
    await waitFor(() => expect(screen.getByText('Hoạt động')).toBeInTheDocument());
  });
});

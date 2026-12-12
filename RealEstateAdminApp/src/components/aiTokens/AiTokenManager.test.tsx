/**
 * Màn quản lý token AI chạy trên API giả cùng luật backend: hiện token một lần, giới hạn 10, bật/tắt lạc quan,
 * xoay vòng/xóa có xác nhận, lỗi 409/404 báo đúng lời.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CrmApiException } from '@crm/api/http/crmErrors';
import { createFakeAgentTokenApi } from '../../test/fakeAgentTokenApi';
import { AiTokenManager } from './AiTokenManager';

type Fake = ReturnType<typeof createFakeAgentTokenApi>;
const holder = vi.hoisted(() => ({ fake: null as unknown as Fake }));

vi.mock('../../api/agentCredentials.api', () => ({
  fetchAgentCredentials: (...args: Parameters<Fake['api']['fetchAgentCredentials']>) => holder.fake.api.fetchAgentCredentials(...args),
  createAgentCredential: (...args: Parameters<Fake['api']['createAgentCredential']>) => holder.fake.api.createAgentCredential(...args),
  updateAgentCredential: (...args: Parameters<Fake['api']['updateAgentCredential']>) => holder.fake.api.updateAgentCredential(...args),
  rotateAgentCredential: (...args: Parameters<Fake['api']['rotateAgentCredential']>) => holder.fake.api.rotateAgentCredential(...args),
  setAgentCredentialEnabled: (...args: Parameters<Fake['api']['setAgentCredentialEnabled']>) => holder.fake.api.setAgentCredentialEnabled(...args),
  deleteAgentCredential: (...args: Parameters<Fake['api']['deleteAgentCredential']>) => holder.fake.api.deleteAgentCredential(...args),
}));

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: toast }));

const ME = { kind: 'me' } as const;
let client: QueryClient;

const renderManager = (owner: Parameters<typeof AiTokenManager>[0]['owner'] = ME) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AiTokenManager owner={owner} />
    </QueryClientProvider>,
  );
};

/** Token thô không được nằm trong cache nào của React Query (query hay mutation). */
const cacheDump = () =>
  JSON.stringify([
    client.getQueryCache().getAll().map((query) => query.state.data),
    client.getMutationCache().getAll().map((mutation) => [mutation.state.data, mutation.state.variables]),
  ]);

const apiError = (statusCode: number, errorCode: string, message: string) => new CrmApiException({ statusCode, errorCode, message });

beforeEach(() => {
  holder.fake = createFakeAgentTokenApi();
  toast.error.mockReset();
  toast.success.mockReset();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
});
afterEach(() => cleanup());

describe('AiTokenManager: tải danh sách', () => {
  it('đang tải hiện Skeleton và khóa nút tạo; xong hiện hàng token với tiền tố và scope', async () => {
    const release = holder.fake.hold('list');
    holder.fake.seedRow(ME, { name: 'Dify chăm sóc', scopes: ['READ', 'WRITE_APPOINTMENT'], tokenPrefix: 'rem_ab12' });
    const { container } = renderManager();
    expect(container.querySelectorAll('tr[aria-hidden="true"]').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Tạo token' })).toBeDisabled();
    expect(screen.getByTestId('ai-token-count')).toHaveTextContent('Đang tải');

    release();
    expect(await screen.findByText('Dify chăm sóc')).toBeInTheDocument();
    expect(screen.getByText('rem_ab12…')).toBeInTheDocument();
    expect(screen.getByLabelText('Quyền của Dify chăm sóc')).toHaveTextContent('Đọc');
    expect(screen.getByLabelText('Quyền của Dify chăm sóc')).toHaveTextContent('Tạo lịch hẹn');
    expect(screen.getByTestId('ai-token-count')).toHaveTextContent('1/10 token');
    expect(container.querySelectorAll('tr[aria-hidden="true"]')).toHaveLength(0);
  });

  it('danh sách rỗng hiện hướng dẫn tạo token', async () => {
    renderManager();
    expect(await screen.findByText(/Chưa có token nào/)).toBeInTheDocument();
  });

  it('lỗi tải hiện lời lỗi kèm "Thử lại", bấm thì tải lại được', async () => {
    holder.fake.failNext('list', apiError(503, 'SERVICE_UNAVAILABLE', 'Hệ thống đang bận.'));
    holder.fake.seedRow(ME, { name: 'Sau khi thử lại' });
    renderManager();
    expect(await screen.findByText(/Hệ thống đang bận/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Sau khi thử lại')).toBeInTheDocument();
  });
});

describe('AiTokenManager: tạo token, hiện một lần', () => {
  it('không đóng được trước khi sao chép; đóng rồi token thô không còn ở DOM hay cache; WRITE_APPOINTMENT không chọn sẵn', async () => {
    renderManager();
    await screen.findByText(/Chưa có token nào/);

    fireEvent.click(screen.getByRole('button', { name: 'Tạo token' }));
    fireEvent.change(await screen.findByLabelText('Tên token'), { target: { value: 'Bot thử test' } });
    expect(screen.getByRole('checkbox', { name: /Đọc/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Tạo lịch hẹn/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: /Tạo lịch hẹn/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Tạo và nhận token' }));

    const dialog = await screen.findByRole('alertdialog');
    const token = (within(dialog).getByLabelText('Token') as HTMLInputElement).value;
    expect(token).toMatch(/^rem_secret_/);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('chỉ hiện đúng một lần');
    expect(cacheDump()).not.toContain(token);
    expect(holder.fake.rowsOf(ME)[0].scopes).toEqual(['READ', 'WRITE_APPOINTMENT']);

    // Chưa sao chép: Esc không đóng được hộp (token duy nhất chưa ai lưu).
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Sao chép token' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(token));
    expect(await within(dialog).findByRole('button', { name: 'Đã sao chép' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tôi đã lưu token' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Bot thử test')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(token);
    expect(cacheDump()).not.toContain(token);
  });

  it('thiếu tên: báo lỗi form, không gọi API tạo', async () => {
    renderManager();
    await screen.findByText(/Chưa có token nào/);
    fireEvent.click(screen.getByRole('button', { name: 'Tạo token' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo và nhận token' }));
    expect(await screen.findByText('Nhập tên token')).toBeInTheDocument();
    expect(holder.fake.calls).not.toContain('create');
  });

  it('tên trùng: backend trả 409, hiện đúng lời backend và hộp tạo vẫn mở để sửa tên', async () => {
    holder.fake.seedRow(ME, { name: 'Dify' });
    renderManager();
    await screen.findByText('Dify');
    fireEvent.click(screen.getByRole('button', { name: 'Tạo token' }));
    fireEvent.change(await screen.findByLabelText('Tên token'), { target: { value: 'dify' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo và nhận token' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Tên token đã tồn tại trong tài khoản này'));
    expect(screen.getByLabelText('Tên token')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('AiTokenManager: giới hạn 10 token', () => {
  it('đủ 10: nút tạo khóa kèm giải thích; xóa một token thì mở lại', async () => {
    for (let index = 0; index < 10; index += 1) holder.fake.seedRow(ME, { name: `Bot ${index}` });
    renderManager();
    await waitFor(() => expect(screen.getByTestId('ai-token-count')).toHaveTextContent('10/10'));
    expect(screen.getByRole('button', { name: 'Tạo token' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Đã đủ 10 token');

    fireEvent.click(screen.getByRole('button', { name: 'Xóa Bot 3' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Xóa token' }));
    await waitFor(() => expect(screen.getByTestId('ai-token-count')).toHaveTextContent('9/10'));
    expect(screen.getByRole('button', { name: 'Tạo token' })).toBeEnabled();
    expect(screen.queryByText('Bot 3')).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Đã xóa token. Token cũ không đổi được nữa.');
  });
});

describe('AiTokenManager: bật/tắt lạc quan', () => {
  it('tắt: dòng đổi "Đã tắt" NGAY khi API chưa trả lời; backend xác nhận thì giữ nguyên', async () => {
    holder.fake.seedRow(ME, { name: 'n8n' });
    renderManager();
    await screen.findByText('n8n');
    expect(screen.getByText('Hoạt động')).toBeInTheDocument();

    const release = holder.fake.hold('disable');
    fireEvent.click(screen.getByRole('button', { name: 'Tắt n8n' }));
    expect(await screen.findByText('Đã tắt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bật n8n' })).toBeInTheDocument();
    expect(holder.fake.rowsOf(ME)[0].status).toBe('ACTIVE'); // máy chủ chưa xử lý

    release();
    await waitFor(() => expect(holder.fake.rowsOf(ME)[0].status).toBe('DISABLED'));
    expect(screen.getByText('Đã tắt')).toBeInTheDocument();
  });

  it('API lỗi: hoàn về trạng thái cũ và báo lỗi', async () => {
    holder.fake.seedRow(ME, { name: 'n8n' });
    renderManager();
    await screen.findByText('n8n');
    holder.fake.failNext('disable', apiError(500, 'INTERNAL_ERROR', 'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.'));
    fireEvent.click(screen.getByRole('button', { name: 'Tắt n8n' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Hệ thống đang gặp sự cố. Vui lòng thử lại sau.'));
    expect(await screen.findByText('Hoạt động')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tắt n8n' })).toBeInTheDocument();
  });

  it('bật lại token đã tắt; token quá hạn hiện "Hết hạn" dù đang bật', async () => {
    holder.fake.seedRow(ME, { name: 'Cũ', status: 'DISABLED' });
    holder.fake.seedRow(ME, { name: 'Quá hạn', expiresAt: '2020-01-01T00:00:00.000Z' });
    renderManager();
    await screen.findByText('Cũ');
    expect(screen.getByText('Hết hạn', { selector: 'span' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bật Cũ' }));
    await waitFor(() => expect(holder.fake.rowsOf(ME).find((row) => row.name === 'Cũ')?.status).toBe('ACTIVE'));
    expect(await screen.findByRole('button', { name: 'Tắt Cũ' })).toBeInTheDocument();
  });
});

describe('AiTokenManager: xoay vòng, sửa, xóa', () => {
  it('xoay vòng cần xác nhận, rồi hiện token MỚI một lần và không lưu vào cache', async () => {
    holder.fake.seedRow(ME, { name: 'Dify' });
    renderManager();
    await screen.findByText('Dify');
    fireEvent.click(screen.getByRole('button', { name: 'Xoay vòng token Dify' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent('hết hiệu lực ngay');
    expect(holder.fake.calls).not.toContain('rotate');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Xoay vòng' }));

    expect(await screen.findByText(/Token mới: Dify/)).toBeInTheDocument();
    const token = (screen.getByLabelText('Token') as HTMLInputElement).value;
    expect(token).toMatch(/^rem_rotated_/);
    expect(cacheDump()).not.toContain(token);
  });

  it('Huỷ ở hộp xác nhận xóa thì không gọi API', async () => {
    holder.fake.seedRow(ME, { name: 'Dify' });
    renderManager();
    await screen.findByText('Dify');
    fireEvent.click(screen.getByRole('button', { name: 'Xóa Dify' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Huỷ' }));
    expect(holder.fake.calls).not.toContain('delete');
    expect(screen.getByText('Dify')).toBeInTheDocument();
  });

  it('sửa: form nạp giá trị hiện tại, gửi scope mới và bỏ hạn dùng bằng null', async () => {
    holder.fake.seedRow(ME, { name: 'Dify', description: 'cũ', scopes: ['READ'], expiresAt: '2030-05-01T09:00:00.000Z' });
    renderManager();
    await screen.findByText('Dify');
    fireEvent.click(screen.getByRole('button', { name: 'Sửa Dify' }));
    const name = (await screen.findByLabelText('Tên token')) as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe('Dify'));
    expect((screen.getByLabelText(/Hết hạn vào cuối ngày/) as HTMLInputElement).value).not.toBe('');
    fireEvent.change(name, { target: { value: 'Dify v2' } });
    fireEvent.change(screen.getByLabelText(/Hết hạn vào cuối ngày/), { target: { value: '' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Ghi nhật ký/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Đã lưu thay đổi token.'));
    expect(holder.fake.rowsOf(ME)[0]).toMatchObject({ name: 'Dify v2', scopes: ['READ', 'WRITE_CARE_LOG'], expiresAt: null });
    expect(await screen.findByText('Dify v2')).toBeInTheDocument();
  });

  it('xóa token đã bị xóa nơi khác: 404 báo "không còn tồn tại" và danh sách tải lại', async () => {
    holder.fake.seedRow(ME, { name: 'Ma' });
    renderManager();
    await screen.findByText('Ma');
    holder.fake.rowsOf(ME).length = 0; // đã xóa phía máy chủ
    fireEvent.click(screen.getByRole('button', { name: 'Xóa Ma' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Xóa token' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Token không còn tồn tại. Vui lòng tải lại danh sách.'));
    expect(await screen.findByText(/Chưa có token nào/)).toBeInTheDocument();
  });
});

describe('AiTokenManager: Admin xem tài khoản khác', () => {
  it('chỉ hiện token của tài khoản được chọn, không lẫn của tôi', async () => {
    holder.fake.seedRow(ME, { name: 'Của tôi' });
    holder.fake.seedRow({ kind: 'user', userId: 'u2' }, { name: 'Của người khác' });
    renderManager({ kind: 'user', userId: 'u2' });
    expect(await screen.findByText('Của người khác')).toBeInTheDocument();
    expect(screen.queryByText('Của tôi')).not.toBeInTheDocument();
  });
});

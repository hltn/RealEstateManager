import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AxiosError, AxiosHeaders } from 'axios';
import toast from 'react-hot-toast';
import AgentProposalsScreen from './AgentProposalsScreen';
import { confirmAgentProposal, fetchAgentProposals, rejectAgentProposal } from '../api/agentProposals.api';
import type { AgentProposal } from '../types/agentProposal';
import type { PaginatedResponse } from '../types/pagination';

vi.mock('../api/agentProposals.api', () => ({
  fetchAgentProposals: vi.fn(),
  confirmAgentProposal: vi.fn(),
  rejectAgentProposal: vi.fn(),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const CUSTOMER_ID = '665f1c2e8b3a4d0012ab34cd';

const proposal = (patch: Partial<AgentProposal> = {}): AgentProposal => ({
  id: 'p1',
  kind: 'CUSTOMER_STATUS',
  customerId: CUSTOMER_ID,
  customerName: 'Nguyễn Văn An',
  payload: { statusCode: 'NET', version: 3 },
  summary: 'Đổi tình trạng khách sang "Đang chăm"',
  reason: 'Khách vừa nhắn xin xem nhà mẫu',
  status: 'PENDING',
  proposedBy: { id: 'u-ai', displayName: 'Trợ lý AI - Dify' },
  createdAt: '2026-12-03T08:30:00.000Z',
  expiresAt: '2026-12-10T08:30:00.000Z',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  failureCode: null,
  failureMessage: null,
  resultRef: null,
  ...patch,
});

const page = (rows: AgentProposal[]): PaginatedResponse<AgentProposal> => ({
  data: rows,
  meta: { total: rows.length, page: 1, limit: 10, totalPages: rows.length ? 1 : 0 },
});

const httpError = (status: number, body: { errorCode?: string; message?: string }) =>
  new AxiosError('x', 'ERR', undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: body,
  });

/** Promise treo để quan sát trạng thái giữa chừng của Optimistic UI. */
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const fetchMock = vi.mocked(fetchAgentProposals);
const confirmMock = vi.mocked(confirmAgentProposal);
const rejectMock = vi.mocked(rejectAgentProposal);

function renderScreen(url = '/agent-proposals') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <AgentProposalsScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rowOf = (customerName: string) => screen.getByText(customerName).closest('tr') as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue(page([proposal()]));
});

describe('AgentProposalsScreen', () => {
  it('đang tải: hiện skeleton, chưa hiện dòng nào', () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    const { container } = renderScreen();

    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByText('Nguyễn Văn An')).not.toBeInTheDocument();
  });

  it('mặc định lọc PENDING và hiện đủ thông tin một dòng', async () => {
    renderScreen();

    const row = await screen.findByText('Nguyễn Văn An').then((el) => el.closest('tr') as HTMLElement);
    expect(fetchMock.mock.calls[0][0]).toMatchObject({ status: 'PENDING', page: 1 });
    expect(within(row).getByText('Đổi tình trạng')).toBeInTheDocument();
    expect(within(row).getByText('Đổi tình trạng khách sang "Đang chăm"')).toBeInTheDocument();
    expect(within(row).getByText('Khách vừa nhắn xin xem nhà mẫu')).toBeInTheDocument();
    expect(within(row).getByText('Trợ lý AI - Dify')).toBeInTheDocument();
    expect(within(row).getByText(/Đề xuất 15:30 03\/12\/2026/)).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Nguyễn Văn An' })).toHaveAttribute('href', `/crm/customers/${CUSTOMER_ID}`);
  });

  it('đổi bộ lọc trạng thái và loại thì gọi lại với tham số mới, về trang 1', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');

    fireEvent.change(screen.getByLabelText('Lọc theo trạng thái'), { target: { value: 'FAILED' } });
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0]).toMatchObject({ status: 'FAILED', page: 1 }));

    fireEvent.change(screen.getByLabelText('Lọc theo trạng thái'), { target: { value: 'ALL' } });
    fireEvent.change(screen.getByLabelText('Lọc theo loại đề xuất'), { target: { value: 'APPOINTMENT' } });
    await waitFor(() => {
      const last = fetchMock.mock.calls.at(-1)?.[0];
      expect(last).toMatchObject({ kind: 'APPOINTMENT' });
      expect(last?.status).toBeUndefined();
    });
  });

  it('đọc ?customerId= trên URL, bỏ lọc được; id rác bị bỏ qua', async () => {
    const { unmount } = renderScreen(`/agent-proposals?customerId=${CUSTOMER_ID}`);
    await screen.findByText('Nguyễn Văn An');
    expect(fetchMock.mock.calls[0][0]).toMatchObject({ customerId: CUSTOMER_ID });
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ lọc' }));
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)?.[0].customerId).toBeUndefined());
    unmount();

    fetchMock.mockClear();
    renderScreen('/agent-proposals?customerId=bad!id');
    await screen.findByText('Nguyễn Văn An');
    expect(fetchMock.mock.calls[0][0].customerId).toBeUndefined();
  });

  it('xác nhận: không gửi thân (chỉ id), dòng đổi ngay sang Đã xác nhận trước khi máy chủ trả lời, rồi tải lại', async () => {
    const pending = deferred<AgentProposal>();
    confirmMock.mockReturnValue(pending.promise);
    renderScreen();
    await screen.findByText('Nguyễn Văn An');

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' }));

    // Máy chủ chưa trả lời mà dòng đã đổi và hết nút.
    await waitFor(() => expect(within(rowOf('Nguyễn Văn An')).getByText('Đã xác nhận')).toBeInTheDocument());
    expect(within(rowOf('Nguyễn Văn An')).queryByRole('button', { name: /Xác nhận đề xuất/ })).not.toBeInTheDocument();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).toHaveBeenCalledWith('p1');

    fetchMock.mockResolvedValue(page([proposal({ status: 'CONFIRMED' })]));
    pending.resolve(proposal({ status: 'CONFIRMED' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Đã xác nhận đề xuất')));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('xác nhận lỗi: hoàn dòng về Chờ xử lý (kể cả khi tải lại chưa xong) và báo lỗi tiếng Việt', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');
    const refetch = deferred<PaginatedResponse<AgentProposal>>();
    fetchMock.mockReturnValue(refetch.promise);
    confirmMock.mockRejectedValue(httpError(409, { errorCode: 'AGENT_PROPOSAL_EXPIRED', message: 'expired' }));

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('đã hết hạn')));
    // Lần tải lại đang treo nên chỉ có rollback mới đưa nút về.
    expect(within(rowOf('Nguyễn Văn An')).getByText('Chờ xử lý')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('xác nhận gặp xung đột phiên bản: báo đề xuất chuyển sang Không áp dụng được và tải lại', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');
    confirmMock.mockRejectedValue(httpError(409, { errorCode: 'VERSION_CONFLICT', message: 'Khách đã bị sửa' }));
    fetchMock.mockResolvedValue(
      page([proposal({ status: 'FAILED', failureCode: 'VERSION_CONFLICT', failureMessage: 'Khách đã bị sửa' })]),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Không áp dụng được')));
    await waitFor(() => expect(within(rowOf('Nguyễn Văn An')).getByText('Không áp dụng được')).toBeInTheDocument());
  });

  it('đề xuất đã được xử lý nơi khác (NOT_PENDING): báo rõ và danh sách được tải lại', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');
    confirmMock.mockRejectedValue(httpError(409, { errorCode: 'AGENT_PROPOSAL_NOT_PENDING', message: 'x' }));

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('đã được xử lý trước đó')));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('404 và 403 có câu riêng', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');

    confirmMock.mockRejectedValueOnce(httpError(404, { errorCode: 'RESOURCE_NOT_FOUND', message: 'x' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('ngoài phạm vi')));

    confirmMock.mockRejectedValueOnce(httpError(403, { message: 'x' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đề xuất cho Nguyễn Văn An' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('không có quyền')));
  });

  it('từ chối: mở hộp, gửi kèm lý do đã cắt khoảng trắng, dòng đổi ngay sang Đã từ chối', async () => {
    const pending = deferred<AgentProposal>();
    rejectMock.mockReturnValue(pending.promise);
    renderScreen();
    await screen.findByText('Nguyễn Văn An');

    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất cho Nguyễn Văn An' }));
    const reason = await screen.findByLabelText('Lý do (không bắt buộc)');
    expect(reason).toHaveAttribute('maxlength', '500');
    fireEvent.change(reason, { target: { value: '  Khách đã đổi ý  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất' }));

    await waitFor(() => expect(rejectMock).toHaveBeenCalledWith('p1', 'Khách đã đổi ý'));
    await waitFor(() => expect(within(rowOf('Nguyễn Văn An')).getByText('Đã từ chối')).toBeInTheDocument());
    pending.resolve(proposal({ status: 'REJECTED' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Đã từ chối đề xuất.'));
  });

  it('từ chối không nhập lý do: gửi reason undefined; Hủy đóng hộp mà không gọi API', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');

    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất cho Nguyễn Văn An' }));
    await screen.findByLabelText('Lý do (không bắt buộc)');
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    await waitFor(() => expect(screen.queryByLabelText('Lý do (không bắt buộc)')).not.toBeInTheDocument());
    expect(rejectMock).not.toHaveBeenCalled();

    rejectMock.mockResolvedValue(proposal({ status: 'REJECTED' }));
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất cho Nguyễn Văn An' }));
    await screen.findByLabelText('Lý do (không bắt buộc)');
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất' }));
    await waitFor(() => expect(rejectMock).toHaveBeenCalledWith('p1', undefined));
  });

  it('từ chối lỗi: hoàn dòng và báo lỗi', async () => {
    renderScreen();
    await screen.findByText('Nguyễn Văn An');
    fetchMock.mockReturnValue(new Promise(() => undefined));
    rejectMock.mockRejectedValue(httpError(409, { errorCode: 'AGENT_PROPOSAL_NOT_PENDING', message: 'x' }));

    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất cho Nguyễn Văn An' }));
    await screen.findByLabelText('Lý do (không bắt buộc)');
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối đề xuất' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('đã được xử lý trước đó')));
    expect(within(rowOf('Nguyễn Văn An')).getByText('Chờ xử lý')).toBeInTheDocument();
  });

  it('đề xuất FAILED: hiện lý do không áp dụng được bằng tiếng Việt, không có nút xác nhận', async () => {
    fetchMock.mockResolvedValue(
      page([proposal({ status: 'FAILED', failureCode: 'VERSION_CONFLICT', failureMessage: null })]),
    );
    renderScreen();

    const row = await screen.findByText('Nguyễn Văn An').then((el) => el.closest('tr') as HTMLElement);
    expect(within(row).getByText(/Khách đã được sửa sau khi AI đề xuất/)).toBeInTheDocument();
    expect(within(row).getByText(/Hãy tự thực hiện thay đổi này trên màn khách/)).toBeInTheDocument();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
  });

  it('đề xuất tiêu chí và lịch hẹn: nêu giá trị sẽ ghi từ payload', async () => {
    fetchMock.mockResolvedValue(
      page([
        proposal({
          id: 'p2',
          kind: 'CUSTOMER_CRITERIA',
          customerName: 'Trần Thị Bình',
          summary: 'Cập nhật tiêu chí: nhu cầu',
          payload: { version: 2, demand: { isDone: true, description: 'Căn 2PN dưới 3 tỷ' } },
        }),
        proposal({
          id: 'p3',
          kind: 'APPOINTMENT',
          customerName: 'Lê Văn Cường',
          summary: 'Tạo lịch hẹn "Xem nhà mẫu" lúc 15:30 03/12/2026',
          payload: { type: 'SITE_VISIT', startAt: '2026-12-03T08:30:00.000Z', location: 'Nhà mẫu A' },
        }),
      ]),
    );
    renderScreen();

    await screen.findByText('Trần Thị Bình');
    expect(within(rowOf('Trần Thị Bình')).getByText('Nhu cầu: đã đủ, "Căn 2PN dưới 3 tỷ"')).toBeInTheDocument();
    expect(within(rowOf('Lê Văn Cường')).getByText('Địa điểm: Nhà mẫu A')).toBeInTheDocument();
  });

  it('danh sách rỗng: hiện trạng thái trống', async () => {
    fetchMock.mockResolvedValue(page([]));
    renderScreen();

    expect(await screen.findByText('Không có đề xuất nào đang chờ bạn xử lý.')).toBeInTheDocument();
  });

  it('lỗi tải: hiện thông báo và nút Thử lại tải lại được', async () => {
    fetchMock.mockRejectedValueOnce(httpError(500, { message: 'boom' }));
    renderScreen();

    expect(await screen.findByText(/Không thể tải danh sách đề xuất/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Nguyễn Văn An')).toBeInTheDocument();
  });
});

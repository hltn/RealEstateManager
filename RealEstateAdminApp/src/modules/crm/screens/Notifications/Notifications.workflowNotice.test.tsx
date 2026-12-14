/** Thông báo WORKFLOW_NOTICE ở màn Thông báo: kiểu hiển thị riêng, mở đúng nút trên sơ đồ, nút sao chép nội dung nhắn (không lồng nút trong nút). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem } from '@crm/api/http/schedulingApi';
import NotificationsScreen from './index';

const fetchNotifications = vi.fn();
const patchNotificationRead = vi.fn();
const copyTextToClipboard = vi.hoisted(() => vi.fn());

vi.mock('@crm/lib/clipboard', () => ({ copyTextToClipboard: (text: string) => copyTextToClipboard(text) }));
vi.mock('@crm/api/http/schedulingApi', async () => {
  const real = await vi.importActual<typeof import('@crm/api/http/schedulingApi')>('@crm/api/http/schedulingApi');
  return { ...real, fetchNotifications: (...args: unknown[]) => fetchNotifications(...args), patchNotificationRead: (...args: unknown[]) => patchNotificationRead(...args) };
});

const workflowItem = (overrides: Partial<NotificationItem> = {}): NotificationItem => ({
  id: 'n1',
  type: 'WORKFLOW_NOTICE',
  title: 'Agent nhắc nhắn khách',
  body: 'Phan Thu Hà',
  deepLink: '/crm/customers/c1/workflow?node=N38&version=2',
  customerId: 'c1',
  priority: 'NORMAL',
  isRead: false,
  createdAt: '2026-12-09T03:00:00.000Z',
  workflowNotice: { customerName: 'Phan Thu Hà', nodeCode: 'N38', version: 2, text: 'Chào chị Hà, em gửi lại lịch xem nhà ạ.' },
  ...overrides,
});

const Probe = () => {
  const location = useLocation();
  return <span data-testid="where">{`${location.pathname}${location.search}`}</span>;
};

const renderScreen = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/notifications']}>
        <Routes>
          <Route path="/notifications" element={<NotificationsScreen />} />
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  fetchNotifications.mockReset();
  patchNotificationRead.mockReset();
  copyTextToClipboard.mockReset();
  patchNotificationRead.mockResolvedValue(undefined);
  copyTextToClipboard.mockResolvedValue(true);
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} takeRecords() { return []; } });
});

describe('màn Thông báo: WORKFLOW_NOTICE', () => {
  it('hiện kiểu riêng: nhãn loại, mã nút, "Đến giờ nhắn" (nhắn ngay, không có giờ), nội dung cần nhắn', async () => {
    fetchNotifications.mockResolvedValue({ data: [workflowItem()], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } });
    renderScreen();
    const item = await screen.findByTestId('workflow-notice-item');
    expect(within(item).getByText('Agent nhắc nhắn khách')).toBeInTheDocument();
    expect(within(item).getByTestId('workflow-notice-node')).toHaveTextContent('Nút N38');
    expect(within(item).getByTestId('workflow-notice-timing')).toHaveTextContent('Đến giờ nhắn');
    expect(item).toHaveTextContent('Nhắn khách Phan Thu Hà');
    expect(within(item).getByTestId('workflow-notice-text')).toHaveTextContent('Chào chị Hà, em gửi lại lịch xem nhà ạ.');
  });

  it('có hẹn giờ ở tương lai: nhãn "Sẽ nhắc lúc ..." theo giờ Việt Nam', async () => {
    fetchNotifications.mockResolvedValue({
      data: [workflowItem({ workflowNotice: { customerName: 'Phan Thu Hà', nodeCode: 'N38', version: 2, scheduledAt: '2099-12-12T02:00:00.000Z', text: 'x' } })],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
    renderScreen();
    const item = await screen.findByTestId('workflow-notice-item');
    expect(within(item).getByTestId('workflow-notice-timing')).toHaveTextContent('Sẽ nhắc lúc 09:00 ngày 12/12');
    expect(item).toHaveTextContent('Lúc 09:00 ngày 12/12 nhắn khách Phan Thu Hà');
  });

  it('bấm vào thông báo: đánh dấu đã đọc và mở đúng nút/bản trên sơ đồ của khách', async () => {
    fetchNotifications.mockResolvedValue({ data: [workflowItem()], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } });
    renderScreen();
    await userEvent.click(await screen.findByRole('button', { name: /Mở nút N38 của workflow/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/crm/customers/c1/workflow?node=N38&version=2'));
    expect(patchNotificationRead).toHaveBeenCalled();
  });

  it('nút sao chép chép đúng nội dung cần nhắn và KHÔNG mở thông báo', async () => {
    fetchNotifications.mockResolvedValue({ data: [workflowItem()], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } });
    renderScreen();
    await userEvent.click(await screen.findByTestId('workflow-notice-copy'));
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith('Chào chị Hà, em gửi lại lịch xem nhà ạ.'));
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
    expect(patchNotificationRead).not.toHaveBeenCalled();
  });

  it('thông báo cũ thiếu cấu trúc workflowNotice rơi về hiển thị thường theo title/body', async () => {
    fetchNotifications.mockResolvedValue({ data: [workflowItem({ workflowNotice: undefined, title: 'Tiêu đề cũ' })], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } });
    renderScreen();
    expect(await screen.findByText('Tiêu đề cũ')).toBeInTheDocument();
    expect(screen.queryByTestId('workflow-notice-item')).not.toBeInTheDocument();
  });
});

/** Chuông thông báo: WORKFLOW_NOTICE hiện kiểu riêng gọn (nội dung 2 dòng + sao chép), bấm mở đúng nút trên sơ đồ của khách. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@crm/config/featureFlags', () => ({ CRM_FEATURE_FLAGS: { isPrototypeEnabled: true } }));

const fetchNotifications = vi.fn();
const fetchUnreadCount = vi.fn();
const patchNotificationRead = vi.fn();
const copyTextToClipboard = vi.hoisted(() => vi.fn());

vi.mock('@crm/lib/clipboard', () => ({ copyTextToClipboard: (text: string) => copyTextToClipboard(text) }));
vi.mock('@crm/api/http/schedulingApi', async () => {
  const real = await vi.importActual<typeof import('@crm/api/http/schedulingApi')>('@crm/api/http/schedulingApi');
  return {
    ...real,
    fetchNotifications: (...args: unknown[]) => fetchNotifications(...args),
    fetchUnreadCount: (...args: unknown[]) => fetchUnreadCount(...args),
    patchNotificationRead: (...args: unknown[]) => patchNotificationRead(...args),
  };
});

import type { NotificationItem } from '@crm/api/http/schedulingApi';
import { useAuthStore } from '../../stores/auth.store';
import NotificationDropdown from './NotificationDropdown';

const item: NotificationItem = {
  id: 'n1',
  type: 'WORKFLOW_NOTICE',
  title: 'Agent nhắc nhắn khách',
  body: 'Phan Thu Hà',
  deepLink: '/crm/customers/c1/workflow?node=N38&version=2',
  customerId: 'c1',
  priority: 'NORMAL',
  isRead: false,
  createdAt: new Date().toISOString(),
  workflowNotice: { customerName: 'Phan Thu Hà', nodeCode: 'N38', version: 2, text: 'Chào chị Hà, em gửi lại lịch xem nhà ạ.' },
};

const Probe = () => {
  const location = useLocation();
  return <span data-testid="where">{`${location.pathname}${location.search}`}</span>;
};

const renderBell = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/crm/customers']}>
        <NotificationDropdown />
        <Routes>
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  fetchNotifications.mockReset();
  fetchUnreadCount.mockReset();
  patchNotificationRead.mockReset();
  copyTextToClipboard.mockReset();
  fetchUnreadCount.mockResolvedValue(1);
  patchNotificationRead.mockResolvedValue(undefined);
  copyTextToClipboard.mockResolvedValue(true);
  fetchNotifications.mockResolvedValue({ data: [item], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} takeRecords() { return []; } });
  useAuthStore.setState({ accessToken: 't', user: { _id: 'u', email: 'a@b.vn', displayName: 'A', role: 'STAFF' }, isInitialized: true });
});

describe('chuông thông báo: WORKFLOW_NOTICE', () => {
  it('hiện mã nút, nội dung cần nhắn, và bấm vào mở đúng nút/bản trên sơ đồ', async () => {
    renderBell();
    await userEvent.click(screen.getByTestId('notification-bell'));
    const row = await screen.findByTestId('workflow-notice-item');
    expect(within(row).getByTestId('workflow-notice-node')).toHaveTextContent('Nút N38');
    expect(within(row).getByTestId('workflow-notice-text')).toHaveTextContent('Chào chị Hà');
    await userEvent.click(within(row).getByText('Nhắn khách Phan Thu Hà'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/crm/customers/c1/workflow?node=N38&version=2'));
    expect(patchNotificationRead).toHaveBeenCalled();
  });

  it('nút sao chép chép nội dung và không đóng/mở thông báo', async () => {
    renderBell();
    await userEvent.click(screen.getByTestId('notification-bell'));
    await userEvent.click(await screen.findByTestId('workflow-notice-copy'));
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith('Chào chị Hà, em gửi lại lịch xem nhà ạ.'));
    expect(screen.getByTestId('where')).toHaveTextContent('/crm/customers');
    expect(screen.getByTestId('where')).not.toHaveTextContent('workflow');
    expect(patchNotificationRead).not.toHaveBeenCalled();
  });
});

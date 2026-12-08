import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderCrm, signOut } from '../../../../test/renderCrm';
import NotificationsScreen from './index';

// Dữ liệu mẫu của harness dựng quanh 11/11/2026: giữ đồng hồ ở đó để "quá khứ/tương lai" của giờ nhắn khớp seed.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-11T05:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  signOut();
  vi.restoreAllMocks();
});

const noticeItems = () => screen.getAllByTestId('workflow-notice-item');

describe('Thông báo theo workflow: người nhận', () => {
  it.each([
    ['thao', 'chăm chính'],
    ['tuan', 'chăm phụ'],
  ])('%s (%s) thấy cả thông báo đã đến giờ lẫn thông báo hẹn giờ của khách CUST-020', async (userId) => {
    renderCrm(<NotificationsScreen />, { actAs: userId, route: '/notifications' });
    await screen.findAllByTestId('workflow-notice-item');
    const items = noticeItems().filter((item) => within(item).queryByText(/nhắn khách Phan Thu Hà/));
    expect(items).toHaveLength(2);
    const labels = items.map((item) => within(item).getByTestId('workflow-notice-timing').textContent ?? '');
    expect(labels.some((label) => /^Sẽ nhắc lúc \d{2}:\d{2} ngày \d{2}\/\d{2}$/.test(label))).toBe(true);
    expect(labels).toContain('Đến giờ nhắn');
  });

  it('Hạnh (Quản lý nhóm) nhận thông báo của khách CUST-023', async () => {
    renderCrm(<NotificationsScreen />, { actAs: 'hanh', route: '/notifications' });
    await screen.findAllByTestId('workflow-notice-item');
    expect(noticeItems().some((item) => within(item).queryByText(/nhắn khách Ngô Đức Thịnh/))).toBe(true);
  });
});

describe('Thông báo theo workflow: hiển thị và thao tác', () => {
  it('hiện dòng "Lúc ... nhắn khách ...", mã nút, nội dung cần nhắn; bấm mở đúng nút', async () => {
    const user = userEvent.setup();
    renderCrm(<NotificationsScreen />, { actAs: 'tuan', route: '/notifications' });
    await screen.findAllByTestId('workflow-notice-item');
    const item = noticeItems().find((node) => within(node).queryByText('Nút goi-gioi')) as HTMLElement;
    expect(within(item).getByText(/^Lúc \d{2}:\d{2} ngày \d{2}\/\d{2} nhắn khách Phan Thu Hà$/)).toBeInTheDocument();
    expect(within(item).getByTestId('workflow-notice-text')).toHaveTextContent('Với mục tiêu cho thuê');
    await user.click(within(item).getByRole('button', { name: /Mở nút goi-gioi/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/crm/customers/CUST-020/workflow'));
  });

  it('nút sao chép chép đúng nội dung cần nhắn, không điều hướng', async () => {
    const user = userEvent.setup();
    renderCrm(<NotificationsScreen />, { actAs: 'tuan', route: '/notifications' });
    await screen.findAllByTestId('workflow-notice-item');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const item = noticeItems().find((node) => within(node).queryByText('Nút goi-gioi')) as HTMLElement;
    await user.click(within(item).getByTestId('workflow-notice-copy'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Với mục tiêu cho thuê'));
    expect(screen.getByTestId('location')).toHaveTextContent('/notifications');
  });

  it('Quản trị tắt loại thông báo này ở Cài đặt -> hộp thông báo không hiện', async () => {
    renderCrm(<NotificationsScreen />, {
      actAs: 'thao',
      route: '/notifications',
      mutate: (data) => ({ ...data, settings: { ...data.settings, workflowNoticeEnabled: false } }),
    });
    await screen.findAllByText(/Bạn được phân khách mới|Việc cần làm quá hạn/);
    expect(screen.queryByTestId('workflow-notice-item')).not.toBeInTheDocument();
  });
});

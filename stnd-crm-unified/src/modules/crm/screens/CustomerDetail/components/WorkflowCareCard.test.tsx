/** Khu "Chăm sóc theo workflow" ở hồ sơ khách: hai trạng thái xem (người chăm chính thao tác, người khác chỉ xem) + chuyển bản v1 -> v2. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { renderCrm, signOut } from '../../../../../test/renderCrm';
import { SEED_WORKFLOW_CUSTOMER_IDS } from '@crm/workflows/seed';
import { WorkflowCareCard } from './WorkflowCareCard';

afterEach(signOut);

const { early, atMeeting, runningOldVersion } = SEED_WORKFLOW_CUSTOMER_IDS;
const NOT_PRIMARY_NOTE = /Chỉ người chăm chính của khách mới bật\/đổi workflow; agent của bạn không chăm khách này/;

describe('WorkflowCareCard: người chăm chính', () => {
  it('thao tác được: công tắc watch, nút đổi workflow, chế độ NOTIFY, tự nhắn khách bị khóa "Chờ kết nối Zalo", tiến độ và bước gần nhất', async () => {
    renderCrm(<WorkflowCareCard customerId={atMeeting} />, { actAs: 'thao' });
    const card = await screen.findByRole('region', { name: 'Chăm sóc theo workflow' });
    expect(within(card).getByRole('switch', { name: 'Theo dõi bằng workflow' })).toBeChecked();
    expect(within(card).getByRole('button', { name: 'Đổi workflow' })).toBeInTheDocument();
    expect(within(card).queryByTestId('wf-readonly-note')).not.toBeInTheDocument();
    // v1 luôn NOTIFY dù khách này đã bật tự gửi: agent chỉ nhắc nhân viên.
    expect(within(card).getByTestId('wf-effective-mode')).toHaveTextContent('NOTIFY: agent nhắc nhân viên, không nhắn khách');
    expect(within(card).getByText('Chờ kết nối Zalo')).toBeInTheDocument();
    expect(within(card).getByRole('switch', { name: 'Agent tự nhắn khách' })).toBeDisabled();
    expect(within(card).getByRole('progressbar', { name: 'Tiến độ workflow' })).toHaveAttribute('aria-valuenow');
    expect(within(card).getByTestId('wf-latest-step')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Mở sơ đồ/ })).toHaveAttribute('href', `/crm/customers/${atMeeting}/workflow`);
  });

  it('tắt watch phải qua hộp xác nhận rồi đóng tiến độ (DISABLED)', async () => {
    const user = userEvent.setup();
    const { harness } = renderCrm(<WorkflowCareCard customerId={early} />, { actAs: 'thao' });
    await user.click(await screen.findByRole('switch', { name: 'Theo dõi bằng workflow' }));
    await user.click(await screen.findByRole('button', { name: 'Tắt theo dõi' }));
    await waitFor(() => expect(harness.state().customers.find((customer) => customer.id === early)?.agentCare.enabled).toBe(false));
    expect(harness.state().workflowProgress.find((item) => item.customerId === early && item.endedAt !== null)?.endedReason).toBe('DISABLED');
  });
});

describe('WorkflowCareCard: người không phải chăm chính chỉ xem', () => {
  it('Tuấn (phụ trách phụ của CUST-020) thấy giải thích, không có công tắc/đổi workflow nhưng vẫn mở được sơ đồ', async () => {
    renderCrm(<WorkflowCareCard customerId={early} />, { actAs: 'tuan' });
    const card = await screen.findByRole('region', { name: 'Chăm sóc theo workflow' });
    expect(within(card).getByTestId('wf-readonly-note')).toHaveTextContent(NOT_PRIMARY_NOTE);
    expect(within(card).queryByRole('switch', { name: 'Theo dõi bằng workflow' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /workflow$/ })).not.toBeInTheDocument();
    expect(within(card).getByText('Đang watch')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Mở sơ đồ/ })).toBeInTheDocument();
  });

  it.each([
    ['hanh', 'Quản lý nhóm'],
    ['admin', 'Quản trị'],
  ])('%s (%s) chỉ xem: banner "có bản v2" hiện nhưng không có nút chuyển bản', async (userId) => {
    renderCrm(<WorkflowCareCard customerId={runningOldVersion} />, { actAs: userId });
    const card = await screen.findByRole('region', { name: 'Chăm sóc theo workflow' });
    expect(within(card).getByTestId('wf-readonly-note')).toHaveTextContent(NOT_PRIMARY_NOTE);
    expect(within(card).queryByRole('switch', { name: 'Theo dõi bằng workflow' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /workflow$/ })).not.toBeInTheDocument();
    expect(within(card).getByText(/Khách đang chạy bản v1, có bản v2/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Chuyển sang v2' })).not.toBeInTheDocument();
  });
});

describe('WorkflowCareCard: chuyển bản', () => {
  it('banner "đang chạy bản v1, có bản v2": xác nhận xong thì đóng tiến độ cũ (REPLACED) và mở tiến độ mới ở nút đầu', async () => {
    const user = userEvent.setup();
    const { harness } = renderCrm(<WorkflowCareCard customerId={runningOldVersion} />, { actAs: 'thao' });
    expect(await screen.findByText(/Khách đang chạy bản v1, có bản v2/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Chuyển sang v2' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/đóng lại/);
    // Chưa xác nhận thì chưa đổi gì.
    expect(harness.state().workflowProgress.filter((item) => item.customerId === runningOldVersion && item.endedAt === null).map((item) => item.version)).toEqual([1]);
    await user.click(within(dialog).getByRole('button', { name: 'Chuyển sang v2' }));
    await waitFor(() => {
      const open = harness.state().workflowProgress.filter((item) => item.customerId === runningOldVersion && item.endedAt === null);
      expect(open.map((item) => item.version)).toEqual([2]);
    });
    const closed = harness.state().workflowProgress.filter((item) => item.customerId === runningOldVersion && item.endedAt !== null);
    expect(closed.some((item) => item.version === 1 && item.endedReason === 'REPLACED')).toBe(true);
    await waitFor(() => expect(screen.queryByText(/Khách đang chạy bản v1, có bản v2/)).not.toBeInTheDocument());
  });
});

/** Màn `/crm/customers/:id/workflow`: tô tiến độ lên cây, `?node=` chọn nút, lịch sử bước, tiến độ đã đóng, khách chưa watch, chỉ xem với người không chăm chính. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderCrm, signOut } from '../../../../test/renderCrm';
import { createHarness } from '../../../../test/crmHarness';
import { SEED_WORKFLOW_CUSTOMER_IDS } from '@crm/workflows/seed';
import CustomerWorkflowDesktop from './CustomerWorkflow.desktop';
import CustomerWorkflowMobile from './CustomerWorkflow.mobile';

// jsdom không có ResizeObserver / DOMMatrix mà React Flow cần để đo khung.
beforeAll(() => {
  class ResizeObserverStub {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
    },
  );
});
afterAll(() => vi.unstubAllGlobals());
afterEach(signOut);

const { atMeeting, runningOldVersion, replaced } = SEED_WORKFLOW_CUSTOMER_IDS;
const seed = createHarness({ actAs: 'thao' }).state();
const firstVisited = (customerId: string) => seed.workflowProgress.find((item) => item.customerId === customerId && item.endedAt === null)?.visited[0]?.nodeCode as string;

const VARIANTS = [
  { name: 'desktop', Component: CustomerWorkflowDesktop },
  { name: 'mobile', Component: CustomerWorkflowMobile },
] as const;

describe.each(VARIANTS)('Màn workflow của khách ($name)', ({ Component }) => {
  it('người chăm chính: sơ đồ có đánh dấu tiến độ, lịch sử bước, nút đổi workflow, nút/đường quay lại hồ sơ', async () => {
    renderCrm(<Component />, { actAs: 'thao', route: `/crm/customers/${atMeeting}/workflow` });
    expect(await screen.findByRole('region', { name: 'Tóm tắt workflow' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Tiến độ workflow' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-status="CURRENT"]').length).toBe(1);
    expect(document.querySelectorAll('[data-status="VISITED"]').length).toBeGreaterThan(0);
    expect(screen.getByRole('list', { name: 'Lịch sử các bước' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đổi workflow' })).toBeInTheDocument();
    expect(screen.queryByTestId('wf-readonly-note')).not.toBeInTheDocument();
  });

  it('?node= chọn sẵn nút đó: panel chi tiết hiện đúng nút và nút được đánh dấu chọn', async () => {
    const code = firstVisited(atMeeting);
    renderCrm(<Component />, { actAs: 'thao', route: `/crm/customers/${atMeeting}/workflow?node=${code}` });
    const detail = await screen.findByTestId('wf-node-detail');
    expect(within(detail).getByRole('heading', { level: 3 })).toBeInTheDocument();
    expect(screen.getByTestId(`wf-node-${code}`)).toHaveAttribute('aria-pressed', 'true');
  });

  it('?node=&version=1: link từ nhật ký cũ dẫn tới đúng bản v1 khách đang chạy', async () => {
    const code = firstVisited(runningOldVersion);
    renderCrm(<Component />, { actAs: 'thao', route: `/crm/customers/${runningOldVersion}/workflow?node=${code}&version=1` });
    expect(await screen.findByTestId('wf-node-detail')).toBeInTheDocument();
    expect(screen.getByText(/Khách đang chạy bản v1, có bản v2/)).toBeInTheDocument();
  });

  it('mã nút không có trong bản: báo rõ, không chọn nút nào', async () => {
    renderCrm(<Component />, { actAs: 'thao', route: `/crm/customers/${atMeeting}/workflow?node=khong-co-nut-nay` });
    expect(await screen.findByText(/không có trong bản/i)).toBeInTheDocument();
    expect(screen.queryByTestId('wf-node-detail')).not.toBeInTheDocument();
  });

  it.each([
    ['tuan', 'CUST-020'],
    ['hanh', runningOldVersion],
    ['admin', runningOldVersion],
  ])('%s chỉ xem (khách %s): có giải thích, không có nút đổi workflow/chuyển bản', async (userId, customerId) => {
    renderCrm(<Component />, { actAs: userId, route: `/crm/customers/${customerId}/workflow` });
    expect(await screen.findByTestId('wf-readonly-note')).toHaveTextContent('Chỉ người chăm chính của khách mới bật/đổi workflow');
    expect(screen.queryByRole('button', { name: /workflow$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chuyển sang v2' })).not.toBeInTheDocument();
  });

  it('khách chưa watch: hướng dẫn bật theo dõi, không vẽ cây', async () => {
    renderCrm(<Component />, { actAs: 'thao', route: '/crm/customers/CUST-019/workflow' });
    expect(await screen.findByTestId('wf-not-watching')).toHaveTextContent('Khách chưa được theo dõi bằng workflow');
    expect(document.querySelector('[data-testid^="wf-node-"]')).toBeNull();
  });

  it('khách đã đổi bản: xem được tiến độ v1 đã đóng (REPLACED) qua "Các lần theo dõi"', async () => {
    const user = userEvent.setup();
    renderCrm(<Component />, { actAs: 'thao', route: `/crm/customers/${replaced}/workflow` });
    const picker = await screen.findByRole('region', { name: 'Các lần theo dõi' });
    const closedButton = within(picker).getAllByRole('button').find((button) => /v1/.test(button.textContent ?? ''));
    expect(closedButton).toBeDefined();
    await user.click(closedButton as HTMLElement);
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Tóm tắt workflow' })).getByText(/Đã đóng/)).toBeInTheDocument());
  });
});

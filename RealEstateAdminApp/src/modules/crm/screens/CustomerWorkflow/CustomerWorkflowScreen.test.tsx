/**
 * Màn `/crm/customers/:id/workflow`: tô tiến độ lên cây, `?node=` chọn nút, lịch sử bước, tiến độ đã đóng, khách chưa watch, chỉ xem với người không chăm chính.
 * Lớp API được thay bằng bản giả trong bộ nhớ (cùng hình dạng kiểu UI); kiểm chứng với backend thật nằm ở e2e.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerDetail } from '@crm/api';
import { CrmProvider } from '@crm/store/CrmProvider';
import { createCrmStore, createSeedDataState } from '@crm/store/crmStore';
import { FIXED_NOW } from '@crm/test/fixtures';
import simonaRaw from '@crm/workflows/__fixtures__/care-workflow-simona.json?raw';
import type { CareWorkflow, CareWorkflowVersion, CustomerWorkflowProgress, CustomerWorkflowView } from '@crm/workflows/types';
import CustomerWorkflowDesktop from './CustomerWorkflow.desktop';
import CustomerWorkflowMobile from './CustomerWorkflow.mobile';

const fake = vi.hoisted(() => ({
  view: null as unknown,
  workflows: [] as unknown[],
  putAgentCare: vi.fn(),
  switchVersion: vi.fn(),
}));

vi.mock('@crm/api/http/workflowApi', () => ({
  fetchCustomerWorkflow: async () => fake.view,
  fetchWorkflows: async () => ({ data: fake.workflows, meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }),
  putAgentCare: (...args: unknown[]) => fake.putAgentCare(...args),
  postSwitchWorkflowVersion: (...args: unknown[]) => fake.switchVersion(...args),
  fetchWorkflow: vi.fn(),
  fetchWorkflowGuide: vi.fn(),
  downloadWorkflowGuideFile: vi.fn(),
  postWorkflow: vi.fn(),
  postWorkflowVersion: vi.fn(),
  postWorkflowPublish: vi.fn(),
  postWorkflowArchive: vi.fn(),
}));

vi.mock('@crm/api', async () => {
  const real = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return { ...real, useCustomerDetail: () => ({ data: { id: 'c1', fullName: 'Phan Thu Hà' } as unknown as CustomerDetail, isLoading: false, isNotFound: false, error: null, refetch: vi.fn() }) };
});

// jsdom không có ResizeObserver / DOMMatrix mà React Flow cần để đo khung.
beforeAll(() => {
  class ResizeObserverStub {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1; });
});
afterAll(() => vi.unstubAllGlobals());

const graph = JSON.parse(simonaRaw) as { startNode: string; nodes: CareWorkflowVersion['nodes']; edges: CareWorkflowVersion['edges'] };

const workflow = (overrides: Partial<CareWorkflow> = {}): CareWorkflow => ({
  id: 'w1',
  name: 'Simona Heights',
  description: '',
  status: 'ACTIVE',
  currentVersion: 1,
  lastVersion: 1,
  hasPreview: false,
  archivedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...overrides,
});

const versionOf = (version: number): CareWorkflowVersion => ({
  id: `w1:${version}`,
  workflowId: 'w1',
  version,
  status: 'PUBLISHED',
  ...graph,
  warnings: [],
  source: { fileName: 'simona.json', sha256: 'x', sizeBytes: 10 },
  createdAt: '2026-12-01T00:00:00.000Z',
  publishedAt: '2026-12-02T00:00:00.000Z',
});

const progressOf = (overrides: Partial<CustomerWorkflowProgress> = {}): CustomerWorkflowProgress => ({
  id: 'p1',
  customerId: 'c1',
  workflowId: 'w1',
  version: 1,
  currentNode: 'N03',
  visited: [
    { nodeCode: 'N02', at: '2026-12-02T01:00:00.000Z', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'Gọi khách lần 1' },
    { nodeCode: 'N03', at: '2026-12-03T01:00:00.000Z', kind: 'CARE_MESSAGE', delivery: 'NOTIFIED', text: 'Nhắn Zalo giới thiệu' },
  ],
  startedAt: '2026-12-02T00:00:00.000Z',
  endedAt: null,
  endedReason: null,
  ...overrides,
});

const runningView = (overrides: Partial<CustomerWorkflowView> = {}): CustomerWorkflowView => ({
  agentCare: { enabled: true, workflowId: 'w1', version: 1, autoSend: false },
  state: { kind: 'RUNNING', progress: progressOf() },
  workflow: workflow(),
  version: versionOf(1),
  progress: progressOf(),
  nextNodes: [],
  effectiveMode: 'NOTIFY',
  hasNewerVersion: false,
  latestVersion: 1,
  canEdit: true,
  canAct: true,
  readOnlyReason: null,
  closedProgress: [],
  ...overrides,
});

const notWatchingView = (overrides: Partial<CustomerWorkflowView> = {}): CustomerWorkflowView =>
  runningView({ agentCare: { enabled: false, workflowId: null, version: null, autoSend: false }, state: { kind: 'OFF' }, workflow: null, version: null, progress: null, latestVersion: null, ...overrides });

const renderScreen = (variant: 'desktop' | 'mobile', search = '') => {
  const Component = variant === 'desktop' ? CustomerWorkflowDesktop : CustomerWorkflowMobile;
  const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), shouldPersist: false });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/crm/customers/c1/workflow${search}`]}>
        <CrmProvider store={store}>
          <Routes>
            <Route path="/crm/customers/:customerId/workflow" element={<Component />} />
          </Routes>
        </CrmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  fake.view = runningView();
  fake.workflows = [workflow()];
  fake.putAgentCare.mockReset();
  fake.switchVersion.mockReset();
});

describe.each(['desktop', 'mobile'] as const)('Màn workflow của khách (%s)', (variant) => {
  it('lúc tải hiện khung chờ; người chăm chính thấy sơ đồ có đánh dấu tiến độ, lịch sử bước và nút đổi workflow', async () => {
    renderScreen(variant);
    expect(screen.getByLabelText('Đang tải workflow của khách')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Tóm tắt workflow' }, { timeout: 5000 })).toHaveTextContent('Simona Heights');
    expect(screen.getByRole('progressbar', { name: 'Tiến độ workflow' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('[data-status="CURRENT"]').length).toBe(1), { timeout: 5000 });
    expect(document.querySelectorAll('[data-status="VISITED"]').length).toBeGreaterThan(0);
    expect(screen.getByRole('list', { name: 'Lịch sử các bước' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đổi workflow' })).toBeInTheDocument();
    expect(screen.queryByTestId('wf-readonly-note')).not.toBeInTheDocument();
  });

  it('?node= chọn sẵn nút đó: panel chi tiết hiện đúng nút và nút được đánh dấu chọn', async () => {
    renderScreen(variant, '?node=N02&version=1');
    const detail = await screen.findByTestId('wf-node-detail', undefined, { timeout: 5000 });
    expect(within(detail).getByRole('heading', { level: 3 })).toBeInTheDocument();
    expect(await screen.findByTestId('wf-node-N02')).toHaveAttribute('aria-pressed', 'true');
  });

  it('mã nút không có trong bản: báo rõ, không chọn nút nào', async () => {
    renderScreen(variant, '?node=khong-co-nut-nay');
    expect(await screen.findByText(/không có trong bản/i, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByTestId('wf-node-detail')).not.toBeInTheDocument();
  });

  it('người không chăm chính chỉ xem: có lời giải thích, không có nút đổi workflow/chuyển bản', async () => {
    fake.view = runningView({ canEdit: false, canAct: false, readOnlyReason: 'x', hasNewerVersion: true, latestVersion: 2 });
    renderScreen(variant);
    expect(await screen.findByTestId('wf-readonly-note', undefined, { timeout: 5000 })).toHaveTextContent('Chỉ người chăm chính của khách mới bật/đổi workflow');
    expect(screen.queryByRole('button', { name: /workflow$/ })).not.toBeInTheDocument();
    // Dải "có bản mới" vẫn hiện để biết khách chạy bản cũ, nhưng không có nút chuyển.
    expect(screen.getByText(/Khách đang chạy bản v1, có bản v2/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chuyển sang v2' })).not.toBeInTheDocument();
  });

  it('khách chưa watch: hướng dẫn bật theo dõi, không vẽ cây', async () => {
    fake.view = notWatchingView();
    renderScreen(variant);
    expect(await screen.findByTestId('wf-not-watching', undefined, { timeout: 5000 })).toHaveTextContent('Khách chưa được theo dõi bằng workflow');
    expect(document.querySelector('[data-testid^="wf-node-"]')).toBeNull();
  });

  it('tiến độ đã đóng của bản khác: chọn được qua "Các lần theo dõi", chỉ có lịch sử bước (backend không trả đồ thị bản cũ)', async () => {
    fake.view = runningView({
      version: versionOf(2),
      agentCare: { enabled: true, workflowId: 'w1', version: 2, autoSend: false },
      progress: progressOf({ id: 'p2', version: 2 }),
      state: { kind: 'RUNNING', progress: progressOf({ id: 'p2', version: 2 }) },
      closedProgress: [progressOf({ id: 'p1', version: 1, endedAt: '2026-12-04T00:00:00.000Z', endedReason: 'REPLACED' })],
    });
    renderScreen(variant);
    const picker = await screen.findByRole('region', { name: 'Các lần theo dõi' }, { timeout: 5000 });
    const closedButton = within(picker).getAllByRole('button').find((button) => /Đã đóng · v1/.test(button.textContent ?? ''));
    expect(closedButton).toBeDefined();
    fireEvent.click(closedButton as HTMLElement);
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Tóm tắt workflow' })).getByText(/Đã đóng/)).toBeInTheDocument());
    expect(screen.getByTestId('wf-no-graph')).toHaveTextContent('Không có sơ đồ của bản v1');
    expect(screen.getByRole('list', { name: 'Lịch sử các bước' })).toBeInTheDocument();
  });

  it('chuyển bản mới: người chăm chính xác nhận trong hộp thoại, gọi đúng version', async () => {
    fake.view = runningView({ hasNewerVersion: true, latestVersion: 2 });
    fake.switchVersion.mockResolvedValue(runningView());
    renderScreen(variant);
    fireEvent.click(await screen.findByRole('button', { name: 'Chuyển sang v2' }, { timeout: 5000 }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chuyển sang v2' }));
    await waitFor(() => expect(fake.switchVersion).toHaveBeenCalledWith('c1', 2));
  });
});

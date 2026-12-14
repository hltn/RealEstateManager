/**
 * Khu "Chăm sóc theo workflow" ở hồ sơ khách: người chăm chính thao tác (công tắc lạc quan + hoàn tác khi lỗi), người khác chỉ xem, chuyển bản.
 * Lớp API được thay bằng bản giả trong bộ nhớ; hành vi thật với backend nằm ở e2e.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmApiException } from '@crm/api/http/crmErrors';
import { CrmProvider } from '@crm/store/CrmProvider';
import { createCrmStore, createSeedDataState } from '@crm/store/crmStore';
import { FIXED_NOW } from '@crm/test/fixtures';
import simonaRaw from '@crm/workflows/__fixtures__/care-workflow-simona.json?raw';
import type { CareWorkflow, CareWorkflowVersion, CustomerWorkflowProgress, CustomerWorkflowView } from '@crm/workflows/types';
import { WorkflowCareCard } from './WorkflowCareCard';

const fake = vi.hoisted(() => ({
  view: null as unknown,
  putAgentCare: vi.fn(),
  switchVersion: vi.fn(),
}));

vi.mock('@crm/api/http/workflowApi', () => ({
  fetchCustomerWorkflow: async () => fake.view,
  fetchWorkflows: async () => ({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }),
  putAgentCare: (...args: unknown[]) => fake.putAgentCare(...args),
  postSwitchWorkflowVersion: (...args: unknown[]) => fake.switchVersion(...args),
}));

const graph = JSON.parse(simonaRaw) as { startNode: string; nodes: CareWorkflowVersion['nodes']; edges: CareWorkflowVersion['edges'] };

const workflow: CareWorkflow = { id: 'w1', name: 'Simona Heights', description: '', status: 'ACTIVE', currentVersion: 1, lastVersion: 1, hasPreview: false, archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' };
const version: CareWorkflowVersion = { id: 'w1:1', workflowId: 'w1', version: 1, status: 'PUBLISHED', ...graph, warnings: [], source: { fileName: 's.json', sha256: 'x', sizeBytes: 1 }, createdAt: '2026-12-01T00:00:00.000Z', publishedAt: '2026-12-02T00:00:00.000Z' };
const progress: CustomerWorkflowProgress = {
  id: 'p1',
  customerId: 'c1',
  workflowId: 'w1',
  version: 1,
  currentNode: 'N03',
  visited: [{ nodeCode: 'N03', at: '2026-12-03T01:00:00.000Z', kind: 'CARE_MESSAGE', delivery: 'NOTIFIED', text: 'Nhắn Zalo giới thiệu' }],
  startedAt: '2026-12-02T00:00:00.000Z',
  endedAt: null,
  endedReason: null,
};

const runningView = (overrides: Partial<CustomerWorkflowView> = {}): CustomerWorkflowView => ({
  agentCare: { enabled: true, workflowId: 'w1', version: 1, autoSend: false },
  state: { kind: 'RUNNING', progress },
  workflow,
  version,
  progress,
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
const offView = (overrides: Partial<CustomerWorkflowView> = {}): CustomerWorkflowView =>
  runningView({ agentCare: { enabled: false, workflowId: null, version: null, autoSend: false }, state: { kind: 'OFF' }, workflow: null, version: null, progress: null, latestVersion: null, ...overrides });

const renderCard = () => {
  const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), shouldPersist: false });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CrmProvider store={store}>
          <WorkflowCareCard customerId="c1" />
        </CrmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  fake.view = runningView();
  fake.putAgentCare.mockReset();
  fake.switchVersion.mockReset();
});

describe('WorkflowCareCard: người chăm chính', () => {
  it('lúc tải hiện khung chờ; xong thì có công tắc, đổi workflow, NOTIFY, tự nhắn bị khóa, tiến độ, bước gần nhất và link sơ đồ', async () => {
    renderCard();
    expect(screen.getByLabelText('Chăm sóc theo workflow')).toHaveAttribute('aria-busy', 'true');
    await screen.findByTestId('wf-effective-mode');
    const card = screen.getByRole('region', { name: 'Chăm sóc theo workflow' });
    expect(within(card).getByRole('switch', { name: 'Theo dõi bằng workflow' })).toBeChecked();
    expect(within(card).getByRole('button', { name: 'Đổi workflow' })).toBeInTheDocument();
    expect(within(card).queryByTestId('wf-readonly-note')).not.toBeInTheDocument();
    expect(within(card).getByTestId('wf-effective-mode')).toHaveTextContent('NOTIFY: agent nhắc nhân viên, không nhắn khách');
    expect(within(card).getByText('Chờ kết nối Zalo')).toBeInTheDocument();
    expect(within(card).getByRole('switch', { name: 'Agent tự nhắn khách' })).toBeDisabled();
    expect(within(card).getByRole('progressbar', { name: 'Tiến độ workflow' })).toHaveAttribute('aria-valuenow');
    expect(within(card).getByTestId('wf-latest-step')).toHaveTextContent('Nhắn Zalo giới thiệu');
    expect(within(card).getByRole('link', { name: /Mở sơ đồ/ })).toHaveAttribute('href', '/crm/customers/c1/workflow');
  });

  it('tắt watch phải qua hộp xác nhận; xác nhận thì gửi {enabled:false} và công tắc tắt NGAY (lạc quan), trước khi backend trả lời', async () => {
    fake.putAgentCare.mockImplementation(() => new Promise<CustomerWorkflowView>(() => undefined));
    renderCard();
    fireEvent.click(await screen.findByRole('switch', { name: 'Theo dõi bằng workflow' }));
    expect(fake.putAgentCare).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tắt theo dõi' }));
    await waitFor(() => expect(fake.putAgentCare).toHaveBeenCalledWith('c1', { enabled: false }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Theo dõi bằng workflow' })).not.toBeChecked());
    expect(screen.queryByTestId('wf-latest-step')).not.toBeInTheDocument();
  });

  it('backend từ chối (403): hoàn tác công tắc về bật và hiện lý do', async () => {
    fake.putAgentCare.mockRejectedValue(new CrmApiException({ statusCode: 403, errorCode: 'AGENT_CARE_NOT_PRIMARY', message: 'Chỉ người chăm chính mới đổi được.' }));
    renderCard();
    fireEvent.click(await screen.findByRole('switch', { name: 'Theo dõi bằng workflow' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Tắt theo dõi' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chỉ người chăm chính mới đổi được.');
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Theo dõi bằng workflow' })).toBeChecked());
  });

  it('chưa chọn workflow mà bật: không gọi API (backend sẽ 409), nhắc chọn workflow trước', async () => {
    fake.view = offView();
    renderCard();
    fireEvent.click(await screen.findByRole('switch', { name: 'Theo dõi bằng workflow' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy chọn workflow trước khi bật theo dõi.');
    expect(fake.putAgentCare).not.toHaveBeenCalled();
    expect(screen.getByText('Khách chưa được theo dõi bằng workflow nào.')).toBeInTheDocument();
  });

  it('đã có workflow nhưng đang tắt: bật lại gửi {enabled:true} không kèm workflowId', async () => {
    fake.view = offView({ workflow, version, agentCare: { enabled: false, workflowId: 'w1', version: 1, autoSend: false } });
    fake.putAgentCare.mockResolvedValue(runningView());
    renderCard();
    fireEvent.click(await screen.findByRole('switch', { name: 'Theo dõi bằng workflow' }));
    await waitFor(() => expect(fake.putAgentCare).toHaveBeenCalledWith('c1', { enabled: true }));
  });
});

describe('WorkflowCareCard: người không phải chăm chính chỉ xem', () => {
  it('có giải thích, chip "Đang watch", không có công tắc/đổi workflow nhưng vẫn mở được sơ đồ', async () => {
    fake.view = runningView({ canEdit: false, canAct: false, readOnlyReason: 'x' });
    renderCard();
    const note = await screen.findByTestId('wf-readonly-note');
    expect(note).toHaveTextContent('Chỉ người chăm chính của khách mới bật/đổi workflow; agent của bạn không chăm khách này');
    expect(screen.queryByRole('switch', { name: 'Theo dõi bằng workflow' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /workflow$/ })).not.toBeInTheDocument();
    expect(screen.getByText('Đang watch')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Mở sơ đồ/ })).toBeInTheDocument();
  });

  it('banner "có bản v2" hiện nhưng không có nút chuyển bản', async () => {
    fake.view = runningView({ canEdit: false, canAct: false, hasNewerVersion: true, latestVersion: 2 });
    renderCard();
    expect(await screen.findByText(/Khách đang chạy bản v1, có bản v2/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Chuyển sang v2' })).not.toBeInTheDocument();
  });
});

describe('WorkflowCareCard: chuyển bản', () => {
  it('người chăm chính: hộp xác nhận nói tiến độ sẽ đóng lại, xác nhận thì gọi đúng version và banner biến mất sau khi làm mới', async () => {
    fake.view = runningView({ hasNewerVersion: true, latestVersion: 2 });
    fake.switchVersion.mockImplementation(async () => {
      fake.view = runningView();
      return fake.view;
    });
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Chuyển sang v2' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/đóng lại/);
    expect(fake.switchVersion).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chuyển sang v2' }));
    await waitFor(() => expect(fake.switchVersion).toHaveBeenCalledWith('c1', 2));
    await waitFor(() => expect(screen.queryByText(/Khách đang chạy bản v1, có bản v2/)).not.toBeInTheDocument());
  });
});

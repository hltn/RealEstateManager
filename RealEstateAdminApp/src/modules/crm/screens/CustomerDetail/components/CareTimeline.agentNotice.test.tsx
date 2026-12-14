/** Nhật ký chăm sóc có dòng AGENT_NOTICE: nhãn "Agent", chip mã nút kèm bản, link tới đúng nút/bản trên sơ đồ; nhật ký thường không phát sinh truy vấn tên workflow. */
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CareLogView } from '@crm/api';
import { CrmProvider } from '@crm/store/CrmProvider';
import { createCrmStore, createSeedDataState } from '@crm/store/crmStore';
import { FIXED_NOW } from '@crm/test/fixtures';
import { CareTimeline } from './CareTimeline';

const fake = vi.hoisted(() => ({ fetchWorkflows: vi.fn() }));

vi.mock('@crm/api/http/workflowApi', () => ({
  fetchWorkflows: (...args: unknown[]) => fake.fetchWorkflows(...args),
}));

const baseLog: CareLogView = {
  id: 'l1',
  customerId: 'c1',
  author: { id: 'u1', displayName: 'Hạnh' },
  isPrimaryAuthor: true,
  occurredAt: '2026-12-03T02:00:00.000Z',
  content: 'Nhắn khách xác nhận lịch xem nhà',
  contactChannel: 'OTHER',
  contactResult: null,
  nextAction: null,
  source: 'AGENT_NOTICE',
  workflowRef: { workflowId: 'w1', version: 2, nodeCode: 'N38' },
  images: [],
  attachmentIds: [],
  editedAt: null,
  canEdit: false,
} as unknown as CareLogView;

const renderTimeline = (log: CareLogView) => {
  const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), shouldPersist: false });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CrmProvider store={store}>
          <CareTimeline careLogs={[log]} customerId="c1" />
        </CrmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  fake.fetchWorkflows.mockReset();
  fake.fetchWorkflows.mockResolvedValue({ data: [{ id: 'w1', name: 'Simona Heights' }], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } });
});

describe('CareTimeline: nhật ký do Agent tạo', () => {
  it('hiện nhãn "Agent", chip mã nút kèm bản, không có chip kênh/kết quả, và link tới đúng nút/bản (tham số version)', async () => {
    renderTimeline(baseLog);
    const item = screen.getAllByRole('listitem')[0];
    expect(within(item).getByText('Agent')).toBeInTheDocument();
    expect(within(item).getByTitle('Bản v2')).toHaveTextContent('N38');
    const link = await within(item).findByRole('link', { name: 'Xem nút N38 trên sơ đồ Simona Heights' });
    expect(link).toHaveAttribute('href', '/crm/customers/c1/workflow?node=N38&version=2');
  });

  it('workflow không thuộc người xem (không có trong danh sách của họ): dùng nhãn chung "workflow", link vẫn đúng', async () => {
    fake.fetchWorkflows.mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } });
    renderTimeline(baseLog);
    const link = await screen.findByRole('link', { name: 'Xem nút N38 trên sơ đồ workflow' });
    expect(link).toHaveAttribute('href', '/crm/customers/c1/workflow?node=N38&version=2');
  });

  it('nhật ký thường (MANUAL): không có link workflow và không gọi danh sách workflow', () => {
    renderTimeline({ ...baseLog, source: 'MANUAL', workflowRef: null, contactChannel: 'CALL' } as unknown as CareLogView);
    expect(screen.queryByRole('link', { name: /Xem nút/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Agent')).not.toBeInTheDocument();
    expect(fake.fetchWorkflows).not.toHaveBeenCalled();
  });
});

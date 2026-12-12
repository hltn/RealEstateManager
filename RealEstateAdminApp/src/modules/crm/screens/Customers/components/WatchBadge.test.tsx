/** Nhãn "Đang watch" trên danh sách khách: ẩn khi không watch (và không truy vấn workflow), hiện tên rút gọn khi tra được, nhãn chung khi không tra được. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerAgentCare } from '@crm/workflows/types';
import { shortenWorkflowName } from '@crm/workflows/workflowLabels';
import { WatchBadge } from './WatchBadge';

const fake = vi.hoisted(() => ({ fetchWorkflows: vi.fn() }));

vi.mock('@crm/api/http/workflowApi', () => ({ fetchWorkflows: (...args: unknown[]) => fake.fetchWorkflows(...args) }));

const row = (id: string, name: string) => ({ id, name, description: '', status: 'ACTIVE', currentVersion: 1, lastVersion: 1, hasPreview: false, archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' });
const watching = (overrides: Partial<CustomerAgentCare> = {}): CustomerAgentCare => ({ enabled: true, workflowId: 'w1', version: 2, autoSend: false, ...overrides });

const renderBadge = (agentCare: CustomerAgentCare) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WatchBadge agentCare={agentCare} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  fake.fetchWorkflows.mockReset();
  fake.fetchWorkflows.mockResolvedValue({ data: [row('w1', 'Simona Heights')], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } });
});

describe('WatchBadge', () => {
  it('khách không watch: không hiện gì và không gọi danh sách workflow', () => {
    renderBadge(watching({ enabled: false, workflowId: null, version: null }));
    expect(screen.queryByTestId('watch-badge')).not.toBeInTheDocument();
    expect(fake.fetchWorkflows).not.toHaveBeenCalled();
  });

  it('watch workflow của chính người xem: hiện tên (title có tên đầy đủ kèm bản)', async () => {
    renderBadge(watching());
    const badge = await screen.findByTestId('watch-badge');
    await vi.waitFor(() => expect(badge).toHaveTextContent('Đang watch · Simona Heights'));
    expect(badge).toHaveAttribute('title', 'Đang watch · Simona Heights (v2)');
  });

  it('workflow của người khác (không có trong danh sách của người xem): nhãn chung "Workflow", không đoán tên', async () => {
    renderBadge(watching({ workflowId: 'w-of-someone-else' }));
    const badge = await screen.findByTestId('watch-badge');
    expect(badge).toHaveTextContent('Đang watch · Workflow');
    expect(badge).toHaveAttribute('title', 'Đang watch · Workflow (v2)');
  });

  it('backend trả workflowName (workflow của người khác): hiện đúng tên và không gọi danh sách workflow', () => {
    renderBadge(watching({ workflowId: 'w-of-someone-else', workflowName: 'Quy trình của Lan' }));
    const badge = screen.getByTestId('watch-badge');
    expect(badge).toHaveTextContent('Đang watch · Quy trình của Lan');
    expect(badge).toHaveAttribute('title', 'Đang watch · Quy trình của Lan (v2)');
    expect(fake.fetchWorkflows).not.toHaveBeenCalled();
  });
});

describe('shortenWorkflowName', () => {
  it('giữ nguyên tên ngắn, cắt tên dài kèm dấu …', () => {
    expect(shortenWorkflowName('Simona Heights')).toBe('Simona Heights');
    const long = shortenWorkflowName('Chăm sóc khách Simona Heights giai đoạn mở bán');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(18);
  });
});

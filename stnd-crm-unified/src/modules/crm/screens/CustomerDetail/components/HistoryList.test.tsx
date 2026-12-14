// Chip "qua AI: tên token" trong lịch sử thay đổi (B6): đồng bộ với Admin App.
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HistoryList } from './HistoryList';

const entries = vi.hoisted(() => ({ current: [] as unknown[] }));
vi.mock('@crm/api', async () => {
  const real = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return { ...real, useCustomerHistories: () => ({ data: entries.current, isLoading: false }) };
});

const entry = (overrides: Record<string, unknown>) => ({
  id: 'h1',
  action: 'STATUS_CHANGED',
  actor: { id: 'u1', displayName: 'Trần B' },
  actorRole: 'STAFF',
  createdAt: '2026-10-20T03:00:00.000Z',
  source: 'WEB',
  changes: [{ field: 'Tình trạng', from: 'Mới', to: 'Quan tâm' }],
  ...overrides,
});

beforeEach(() => {
  entries.current = [];
});

describe('HistoryList: thao tác do AI làm', () => {
  it('source AI kèm tên token thì hiện "qua AI: tên token"', () => {
    entries.current = [entry({ source: 'AI', agentCredentialName: 'Dify chăm khách' })];
    render(<HistoryList customerId="c1" />);
    expect(screen.getByText('qua AI: Dify chăm khách')).toBeInTheDocument();
  });

  it('bản ghi AI cũ chưa có tên token chỉ hiện "qua AI"; người dùng tự làm thì không có chip', () => {
    entries.current = [entry({ id: 'h1', source: 'AI' }), entry({ id: 'h2', source: 'WEB' })];
    render(<HistoryList customerId="c1" />);
    expect(screen.getAllByText('qua AI')).toHaveLength(1);
    expect(screen.queryByText(/qua AI:/)).toBeNull();
  });
});

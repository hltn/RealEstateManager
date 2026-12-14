/**
 * Danh sách khách + workflow: nhãn "Đang watch" trên dòng bảng và thẻ mobile; chế độ "Chọn nhiều" của thẻ
 * (ô chọn, chạm thẻ = chọn/bỏ chọn, không mở chi tiết).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerListItem } from '@crm/api';
import { DEFAULT_AGENT_CARE, type CustomerAgentCare } from '@crm/workflows/types';

const mocks = vi.hoisted(() => ({ selectCustomer: vi.fn(), fetchWorkflows: vi.fn() }));

vi.mock('@crm/store', () => ({ useCrmActions: () => ({ selectCustomer: mocks.selectCustomer }) }));
vi.mock('@crm/components/TableContactActions', () => ({ TableContactActions: () => null }));
vi.mock('@crm/components/ContactActionGrid', () => ({ ContactActionGrid: () => null }));
vi.mock('@crm/api/http/workflowApi', () => ({ fetchWorkflows: (...args: unknown[]) => mocks.fetchWorkflows(...args) }));

import { CustomerCard } from './CustomerCard';
import { CustomerTableRow } from './CustomerTableRow';

const customer = (agentCare: CustomerAgentCare = DEFAULT_AGENT_CARE): CustomerListItem => ({
  id: 'c1',
  customerCode: 'KH-000001',
  fullName: 'Nguyễn Văn An',
  phoneMasked: '0912 ••• 678',
  purchasePurposes: [],
  status: { id: 'NOT_CONTACTED', code: 'NOT_CONTACTED', label: 'Chưa tiếp cận', listGroup: 'NOT_CONTACTED', tone: 'gray' },
  source: null,
  projects: [],
  area: null,
  tags: [],
  progress: 0,
  criteriaDone: { demand: false, motivation: false, finance: false, timing: false },
  primaryAssignee: null,
  careTeamSize: 0,
  nextAppointmentAt: null,
  lastCareLogAt: null,
  lastUpdatedAt: '2026-10-24T01:00:00.000Z',
  personaCompleteness: 0,
  agentCare,
} as CustomerListItem);
const watching: CustomerAgentCare = { enabled: true, workflowId: 'w1', version: 1, autoSend: false };

const withQuery = (node: ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>;
const inTable = (row: CustomerListItem) =>
  withQuery(
    <table>
      <tbody>
        <CustomerTableRow customer={row} isSelected={false} onToggleSelect={vi.fn()} />
      </tbody>
    </table>,
  );

beforeEach(() => {
  mocks.selectCustomer.mockReset();
  mocks.fetchWorkflows.mockReset();
  mocks.fetchWorkflows.mockResolvedValue({
    data: [{ id: 'w1', name: 'Simona Heights', description: '', status: 'ACTIVE', currentVersion: 1, lastVersion: 1, hasPreview: false, archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }],
    meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
  });
});

describe('nhãn watch trên danh sách', () => {
  it('dòng bảng: khách đang watch có nhãn kèm tên workflow', async () => {
    render(inTable(customer(watching)));
    const badge = await screen.findByTestId('watch-badge');
    await vi.waitFor(() => expect(badge).toHaveTextContent('Đang watch · Simona Heights'));
  });

  it('dòng bảng: khách không watch không có nhãn', () => {
    render(inTable(customer()));
    expect(screen.queryByTestId('watch-badge')).not.toBeInTheDocument();
  });

  it('thẻ mobile: khách đang watch có nhãn; khách không watch thì không', async () => {
    const { unmount } = render(withQuery(<CustomerCard customer={customer(watching)} />));
    expect(await screen.findByTestId('watch-badge')).toHaveTextContent(/^Đang watch · /);
    unmount();
    render(withQuery(<CustomerCard customer={customer()} />));
    expect(screen.queryByTestId('watch-badge')).not.toBeInTheDocument();
  });
});

describe('thẻ khách ở chế độ "Chọn nhiều"', () => {
  it('không truyền onToggleSelect: không có ô chọn, chạm thẻ mở chi tiết khách', () => {
    render(withQuery(<CustomerCard customer={customer()} />));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('article'));
    expect(mocks.selectCustomer).toHaveBeenCalledWith('c1');
  });

  it('có onToggleSelect: ô chọn phản ánh isSelected; chạm thẻ hoặc ô chọn = chọn/bỏ chọn mỗi lần 1 lượt, KHÔNG mở chi tiết', () => {
    const onToggleSelect = vi.fn();
    render(withQuery(<CustomerCard customer={customer()} onToggleSelect={onToggleSelect} isSelected />));
    const box = screen.getByRole('checkbox', { name: 'Chọn Nguyễn Văn An' });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('article'));
    expect(onToggleSelect).toHaveBeenCalledTimes(2);
    expect(onToggleSelect).toHaveBeenLastCalledWith('c1');
    expect(mocks.selectCustomer).not.toHaveBeenCalled();
  });
});

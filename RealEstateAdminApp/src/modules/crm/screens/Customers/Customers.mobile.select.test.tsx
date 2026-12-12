/**
 * `CustomersMobile` - chế độ "Chọn nhiều": nút bật/tắt, thẻ nhận onToggleSelect, thanh hành động chỉ có 2 việc workflow
 * (Gán workflow, Bật/Tắt watch), thoát chế độ thì bỏ chọn hết.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CustomerListItem } from '@crm/api';

const customers = ['c1', 'c2'].map((id) => ({ id, fullName: `Khách ${id}` }) as unknown as CustomerListItem);
const barProps = vi.hoisted(() => ({ last: null as null | { selectedIds: string[]; kinds?: readonly string[] } }));

vi.mock('@crm/api', async () => {
  const actual = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return { ...actual, usePersonaFieldMap: () => ({ get: () => undefined }) };
});
vi.mock('@crm/store', () => ({ useCrmActions: () => ({ navigate: vi.fn(), openAdvancedFilter: vi.fn(), resetFilters: vi.fn() }) }));
vi.mock('../../../../components/common/Pagination', () => ({ Pagination: () => null }));
vi.mock('./components/CustomerStatusPills', () => ({ CustomerStatusPills: () => null }));
vi.mock('./components/BulkActionBar', async () => {
  const actual = await vi.importActual<typeof import('./components/BulkActionBar')>('./components/BulkActionBar');
  return {
    ...actual,
    BulkActionBar: (props: { selectedIds: string[]; kinds?: readonly string[] }) => {
      barProps.last = props;
      return <div data-testid="bulk-bar">{props.selectedIds.join(',')}</div>;
    },
  };
});
vi.mock('./components/CustomerCard', () => ({
  CustomerCard: ({ customer, onToggleSelect, isSelected }: { customer: CustomerListItem; onToggleSelect?: (id: string) => void; isSelected?: boolean }) => (
    <article data-testid={`card-${customer.id}`} data-selectable={onToggleSelect ? 'yes' : 'no'} data-selected={isSelected ? 'yes' : 'no'} onClick={() => onToggleSelect?.(customer.id)} />
  ),
}));
vi.mock('./useCustomerListScreen', async () => {
  const { DEFAULT_FILTERS } = await import('@crm/store/crmReducer');
  return {
    useCustomerListScreen: () => ({
      list: { data: customers, meta: { total: 2, page: 1, limit: 10, totalPages: 1 } },
      counts: { ALL: 2 },
      filters: DEFAULT_FILTERS,
      sort: '-lastUpdatedAt',
      setSort: vi.fn(),
      updateFilters: vi.fn(),
      setPage: vi.fn(),
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }),
  };
});

import { WORKFLOW_BULK_KINDS } from './components/bulkKinds';
import { CustomersMobile } from './Customers.mobile';

describe('CustomersMobile - "Chọn nhiều"', () => {
  it('mặc định thẻ không chọn được và không có thanh hành động', () => {
    render(<CustomersMobile />);
    expect(screen.getByTestId('card-c1')).toHaveAttribute('data-selectable', 'no');
    expect(screen.queryByTestId('bulk-bar')).not.toBeInTheDocument();
  });

  it('bật "Chọn nhiều": thẻ chọn được; chọn khách hiện thanh hành động chỉ với các việc workflow', () => {
    render(<CustomersMobile />);
    fireEvent.click(screen.getByRole('button', { name: 'Chọn nhiều' }));
    expect(screen.getByRole('button', { name: 'Xong chọn nhiều' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('bulk-bar')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-c1'));
    fireEvent.click(screen.getByTestId('card-c2'));
    expect(screen.getByTestId('bulk-bar')).toHaveTextContent('c1,c2');
    expect(screen.getByTestId('card-c1')).toHaveAttribute('data-selected', 'yes');
    expect(barProps.last?.kinds).toBe(WORKFLOW_BULK_KINDS);
    expect([...WORKFLOW_BULK_KINDS]).toEqual(['ASSIGN_WORKFLOW', 'SET_WATCH']);
  });

  it('chạm lại khách đã chọn thì bỏ chọn; "Xong chọn nhiều" bỏ chọn hết và tắt thanh hành động', () => {
    render(<CustomersMobile />);
    fireEvent.click(screen.getByRole('button', { name: 'Chọn nhiều' }));
    fireEvent.click(screen.getByTestId('card-c1'));
    fireEvent.click(screen.getByTestId('card-c1'));
    expect(screen.queryByTestId('bulk-bar')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-c2'));
    fireEvent.click(screen.getByRole('button', { name: 'Xong chọn nhiều' }));
    expect(screen.queryByTestId('bulk-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('card-c2')).toHaveAttribute('data-selectable', 'no');
    expect(screen.getByTestId('card-c2')).toHaveAttribute('data-selected', 'no');
  });
});

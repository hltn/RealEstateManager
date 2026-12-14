/** AdvancedFilterModal: nhóm "Theo dõi bằng workflow" (Tất cả / Đang watch / Không watch) -> tham số `agentCare`; Thiết lập lại xóa nó. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { countActiveAdvancedFilters } from '@crm/lib/customerFilters';
import { DEFAULT_FILTERS } from '@crm/store/crmReducer';
import type { CustomerFilters } from '@crm/types/app';
import { AdvancedFilterModal } from './AdvancedFilterModal';

vi.mock('@crm/api', () => ({
  useCatalogs: () => ({ catalogs: { statuses: [], leadSources: [], areas: [], projects: [], tags: [], contactResults: [] }, users: [], personaFields: [] }),
  useAssigneeFilterOptions: () => [],
  useProjectFilterOptions: () => [],
}));

const setup = (filters: CustomerFilters = DEFAULT_FILTERS) => {
  const handlers = { onApply: vi.fn(), onReset: vi.fn(), onClose: vi.fn() };
  render(<AdvancedFilterModal filters={filters} variant="sheet" {...handlers} />);
  return { ...handlers, group: () => screen.getByRole('group', { name: 'Theo dõi bằng workflow' }) };
};

describe('AdvancedFilterModal: bộ lọc "Theo dõi bằng workflow"', () => {
  it('mặc định chọn "Tất cả": Áp dụng không gửi agentCare', () => {
    const { onApply, group } = setup();
    expect(within(group()).getByRole('button', { name: 'Tất cả' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Áp dụng/ }));
    expect(onApply.mock.calls[0][0].agentCare).toBeUndefined();
  });

  it.each([
    ['Đang watch', true],
    ['Không watch', false],
  ])('chọn "%s" rồi Áp dụng: gửi agentCare=%s', (label, expected) => {
    const { onApply, group } = setup();
    fireEvent.click(within(group()).getByRole('button', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: /Áp dụng/ }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ agentCare: expected }));
  });

  it('đang lọc "Đang watch": nút được bật sẵn; Thiết lập lại đưa về "Tất cả" và báo onReset', () => {
    const { onReset, group } = setup({ ...DEFAULT_FILTERS, agentCare: true });
    expect(within(group()).getByRole('button', { name: 'Đang watch' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Thiết lập lại/ }));
    expect(onReset).toHaveBeenCalled();
    expect(within(group()).getByRole('button', { name: 'Tất cả' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('bộ lọc watch được tính vào số bộ lọc nâng cao đang bật (cả "Không watch" = false)', () => {
    expect(countActiveAdvancedFilters(DEFAULT_FILTERS)).toBe(0);
    expect(countActiveAdvancedFilters({ ...DEFAULT_FILTERS, agentCare: true })).toBe(1);
    expect(countActiveAdvancedFilters({ ...DEFAULT_FILTERS, agentCare: false })).toBe(1);
  });
});

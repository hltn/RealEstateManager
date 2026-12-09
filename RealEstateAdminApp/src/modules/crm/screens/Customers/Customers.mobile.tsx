// Danh sách khách trên điện thoại: khung là của Admin (AppHeader + drawer) + CrmBottomNav của CrmLayout.
// Tab danh sách + ô tìm (không dấu) + sắp xếp + Bộ lọc nâng cao (bottom sheet), thẻ khách, phân trang Admin.
// "Chọn nhiều": hiện ô chọn trên thẻ + thanh hành động chỉ có hai việc workflow (Gán workflow, Bật/Tắt watch), cùng luồng báo cáo từng khách với web.
import { useRef, useState } from 'react';
import { ArrowUpDown, CheckSquare, CircleX, Plus, Search, SearchX, SlidersHorizontal } from 'lucide-react';
import { Pagination } from '../../../../components/common/Pagination';
import { canViewPrimaryAssignee, useCrmActor, usePersonaFieldMap, type CustomerListItem } from '@crm/api';
import { PURCHASE_PURPOSES_FIELD_KEY } from '@crm/data/personaFields';
import { countActiveAdvancedFilters, hasActiveCustomerFilters } from '@crm/lib/customerFilters';
import {
  BUTTON_OUTLINE_BASE_CLASS,
  BUTTON_PRIMARY_CLASS,
  BUTTON_SOFT_BASE_CLASS,
  CARD_CLASS,
  FILTER_INPUT_CLASS,
  PAGE_DESCRIPTION_CLASS,
  PAGE_TITLE_MOBILE_CLASS,
} from '@crm/lib/uiClasses';
import { useCrmActions } from '@crm/store';
import { BulkActionBar } from './components/BulkActionBar';
import { WORKFLOW_BULK_KINDS } from './components/bulkKinds';
import { CustomerCard } from './components/CustomerCard';
import { CustomerListEmptyState } from './components/CustomerListEmptyState';
import { CustomerStatusPills } from './components/CustomerStatusPills';
import { CUSTOMER_SORT_OPTIONS } from './customerListHelpers';
import { useCustomerListScreen } from './useCustomerListScreen';

const MOBILE_PAGE_SIZE = 10;
const QUICK_FILTER_SIZE_CLASS = 'h-9 shrink-0 whitespace-nowrap px-3 text-xs';

export const CustomersMobile = () => {
  const screen = useCustomerListScreen(MOBILE_PAGE_SIZE);
  const { list, counts, filters, sort, setSort, updateFilters, setPage, isLoading, error, refetch } = screen;
  const { navigate, openAdvancedFilter, resetFilters } = useCrmActions();
  const isShowingPrimaryAssignee = canViewPrimaryAssignee(useCrmActor().role);
  const purchasePurposeField = usePersonaFieldMap().get(PURCHASE_PURPOSES_FIELD_KEY);
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** Khách ở các trang đã xem: tên khách trong báo cáo kết quả (chọn được xuyên trang như web). */
  const customerById = useRef(new Map<string, CustomerListItem>());
  list.data.forEach((customer) => customerById.current.set(customer.id, customer));
  const toggleSelect = (customerId: string) => setSelectedIds((current) => (current.includes(customerId) ? current.filter((id) => id !== customerId) : [...current, customerId]));
  const stopSelecting = () => {
    setIsSelecting(false);
    setSelectedIds([]);
  };
  const hasActiveFilters = hasActiveCustomerFilters(filters);
  const advancedCount = countActiveAdvancedFilters(filters);
  const sortIndex = CUSTOMER_SORT_OPTIONS.findIndex((option) => option.value === sort);
  const nextSort = CUSTOMER_SORT_OPTIONS[(sortIndex + 1) % CUSTOMER_SORT_OPTIONS.length];

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={PAGE_TITLE_MOBILE_CLASS}>Quản lý khách hàng</h2>
          <p className={`${PAGE_DESCRIPTION_CLASS} mt-0.5`}>Theo dõi và chăm sóc khách hàng.</p>
        </div>
        <button type="button" onClick={() => navigate('create_customer')} className={`${BUTTON_PRIMARY_CLASS} h-10 shrink-0`}>
          <Plus size={18} aria-hidden="true" />
          Thêm khách
        </button>
      </header>

      <CustomerStatusPills activeTab={filters.listGroup} counts={counts} onChange={(listGroup) => updateFilters({ listGroup })} />

      <section aria-label="Tìm kiếm và bộ lọc" className={`${CARD_CLASS} space-y-2.5 p-3`}>
        <div className="relative">
          <Search size={18} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            inputMode="search"
            aria-label="Tìm khách hàng"
            value={filters.q}
            onChange={(event) => updateFilters({ q: event.target.value })}
            placeholder="Tìm tên, SĐT, mã KH-…"
            className={`${FILTER_INPUT_CLASS} w-full pl-10 pr-10`}
          />
          {filters.q && (
            <button
              type="button"
              aria-label="Xoá từ khoá"
              onClick={() => updateFilters({ q: '' })}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
            >
              <CircleX size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSort(nextSort.value)}
            aria-label={`Sắp xếp: ${CUSTOMER_SORT_OPTIONS[sortIndex]?.label}. Bấm để đổi`}
            className={`${BUTTON_OUTLINE_BASE_CLASS} ${QUICK_FILTER_SIZE_CLASS} gap-1`}
          >
            <ArrowUpDown size={14} aria-hidden="true" />
            {CUSTOMER_SORT_OPTIONS[sortIndex]?.label}
          </button>
          <button
            type="button"
            onClick={openAdvancedFilter}
            className={`${advancedCount > 0 ? BUTTON_SOFT_BASE_CLASS : BUTTON_OUTLINE_BASE_CLASS} ${QUICK_FILTER_SIZE_CLASS} ml-auto gap-1`}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            Bộ lọc nâng cao
            {advancedCount > 0 && (
              <span className="rounded-full bg-brand-500 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">{advancedCount}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => (isSelecting ? stopSelecting() : setIsSelecting(true))}
            aria-pressed={isSelecting}
            className={`${isSelecting ? BUTTON_SOFT_BASE_CLASS : BUTTON_OUTLINE_BASE_CLASS} ${QUICK_FILTER_SIZE_CLASS} w-full gap-1`}
          >
            <CheckSquare size={14} aria-hidden="true" />
            {isSelecting ? 'Xong chọn nhiều' : 'Chọn nhiều'}
          </button>
        </div>
      </section>

      {isSelecting && selectedIds.length > 0 && (
        <BulkActionBar
          selectedIds={selectedIds}
          kinds={WORKFLOW_BULK_KINDS}
          onClear={() => setSelectedIds([])}
          onDeselect={(ids) => setSelectedIds((current) => current.filter((id) => !ids.includes(id)))}
          onDeleteResult={() => undefined}
          getCustomer={(id) => customerById.current.get(id)}
        />
      )}

      <p className="px-1 text-theme-xs text-gray-500 dark:text-gray-400" aria-live="polite">
        {list.meta.total} khách phù hợp
      </p>

      <div className="flex flex-col gap-3">
        {list.data.map((customer) => (
          <CustomerCard
            key={customer.id}
            customer={customer}
            isShowingPrimaryAssignee={isShowingPrimaryAssignee}
            purchasePurposeField={purchasePurposeField}
            onToggleSelect={isSelecting ? toggleSelect : undefined}
            isSelected={selectedIds.includes(customer.id)}
          />
        ))}
        {isLoading &&
          Array.from({ length: 4 }).map((_, index) => <div key={index} aria-hidden="true" className="h-28 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-800" />)}
        {!isLoading && error && (
          <div role="alert" className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-gray-200 p-8 text-center dark:border-white/[0.1]">
            <p className="text-theme-sm font-medium text-gray-700 dark:text-gray-300">{error.message}</p>
            <button type="button" onClick={refetch} className={BUTTON_OUTLINE_BASE_CLASS + ' h-9 px-3 text-xs'}>
              Thử lại
            </button>
          </div>
        )}
        {!isLoading && !error && list.data.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-gray-200 p-8 text-center dark:border-white/[0.1]">
            <SearchX size={28} className="text-gray-400" aria-hidden="true" />
            <CustomerListEmptyState
              hasNoCustomers={counts.ALL === 0 && !hasActiveFilters}
              hasActiveFilters={hasActiveFilters}
              hint="Thử đổi tab, từ khoá hoặc bộ lọc nâng cao."
              onCreateCustomer={() => navigate('create_customer')}
              onClearFilters={resetFilters}
            />
          </div>
        )}
      </div>

      <Pagination meta={list.meta} onPageChange={setPage} itemLabel="khách" />
    </div>
  );
};

export default CustomersMobile;

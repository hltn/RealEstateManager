/** Danh sách khách + workflow: bộ lọc "Đang watch", nhãn watch trên dòng/thẻ, hành động hàng loạt "Gán workflow"/"Bật/Tắt watch" kèm báo cáo từng khách. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderCrm, signOut } from '../../../../test/renderCrm';
import type { CustomerListItem } from '@crm/api';
import { useCrmActions } from '@crm/store';
import { AdvancedFilterModal } from '../../components/AdvancedFilterModal';
import { DEFAULT_FILTERS } from '../../store/crmReducer';
import { SEED_WORKFLOW_CUSTOMER_IDS } from '@crm/workflows/seed';
import { BulkActionBar, WORKFLOW_BULK_KINDS } from './components/BulkActionBar';
import { CustomersDesktop } from './Customers.desktop';
import { CustomersMobile } from './Customers.mobile';

afterEach(signOut);

const { atMeeting } = SEED_WORKFLOW_CUSTOMER_IDS;
/** CUST-019: Thảo chăm chính, chưa watch. CUST-001: do Hạnh chăm chính -> với Thảo là khách của người khác. */
const MINE_NOT_WATCHING = 'CUST-019';
const OTHERS = 'CUST-001';
const NAMES: Record<string, string> = { [MINE_NOT_WATCHING]: 'Lê Quang Huy', [OTHERS]: 'Nguyễn Văn An' };
const getCustomer = (customerId: string) => ({ id: customerId, fullName: NAMES[customerId] ?? customerId, status: { id: 'x', label: '' } }) as unknown as CustomerListItem;

const setupBar = (selectedIds: string[], actAs = 'thao') => {
  const handlers = { onClear: vi.fn(), onDeselect: vi.fn(), onDeleteResult: vi.fn() };
  const rendered = renderCrm(<BulkActionBar selectedIds={selectedIds} getCustomer={getCustomer} {...handlers} />, { actAs });
  return { ...rendered, ...handlers };
};

const choose = async (user: ReturnType<typeof userEvent.setup>, kind: string) => user.selectOptions(screen.getByRole('combobox', { name: 'Hành động hàng loạt' }), kind);

describe('Bộ lọc "Theo dõi bằng workflow"', () => {
  it.each([
    ['Đang watch', true],
    ['Không watch', false],
    ['Tất cả', undefined],
  ])('chọn "%s" rồi Áp dụng: gửi agentCare=%s', async (label, expected) => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    renderCrm(<AdvancedFilterModal filters={{ ...DEFAULT_FILTERS, agentCare: expected === undefined ? true : undefined }} variant="dialog" onApply={onApply} onReset={() => undefined} onClose={() => undefined} />, { actAs: 'thao' });
    const group = screen.getByRole('group', { name: 'Theo dõi bằng workflow' });
    await user.click(within(group).getByRole('button', { name: label }));
    await user.click(screen.getByRole('button', { name: /Áp dụng/ }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ agentCare: expected }));
  });

  const Driver = ({ agentCare }: { agentCare: boolean }) => {
    const { setFilters } = useCrmActions();
    return (
      <button type="button" onClick={() => setFilters({ agentCare })}>
        Lọc thử {String(agentCare)}
      </button>
    );
  };

  it('danh sách web: "Đang watch" chỉ còn khách đang watch (kèm nhãn watch + tên workflow rút gọn), "Không watch" loại họ', async () => {
    const user = userEvent.setup();
    renderCrm(
      <>
        <Driver agentCare />
        <Driver agentCare={false} />
        <CustomersDesktop />
      </>,
      { actAs: 'thao' },
    );
    await user.click(screen.getByRole('button', { name: 'Lọc thử true' }));
    const row = (await screen.findByText('Đỗ Mạnh Cường')).closest('tr') as HTMLElement;
    expect(within(row).getByTestId('watch-badge')).toHaveTextContent(/^Đang watch · /);
    expect(screen.queryByText(NAMES[MINE_NOT_WATCHING])).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Lọc thử false' }));
    await waitFor(() => expect(screen.queryByText('Đỗ Mạnh Cường')).not.toBeInTheDocument());
    expect(screen.queryAllByTestId('watch-badge')).toHaveLength(0);
  });
});

describe('Hành động hàng loạt: Gán workflow', () => {
  it('xác nhận rồi hiện báo cáo từng khách: khách của mình thành công, khách người khác bị bỏ qua "bạn không phải người chăm chính"', async () => {
    const user = userEvent.setup();
    const { harness, onDeselect } = setupBar([MINE_NOT_WATCHING, OTHERS]);
    await choose(user, 'ASSIGN_WORKFLOW');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const picker = await screen.findByRole('dialog', { name: /Gán workflow cho 2 khách/ });
    await user.click(within(picker).getByRole('button', { name: 'Gán cho 2 khách' }));
    const report = await screen.findByRole('dialog', { name: 'Kết quả gán workflow' });
    expect(within(report).getByRole('region', { name: 'Khách bị bỏ qua' })).toHaveTextContent(`${NAMES[OTHERS]}: bỏ qua vì bạn không phải người chăm chính`);
    expect(within(report).getByRole('region', { name: 'Khách đã áp dụng' })).toHaveTextContent(`${NAMES[MINE_NOT_WATCHING]}: đã gán workflow và bật theo dõi`);
    expect(harness.state().customers.find((customer) => customer.id === MINE_NOT_WATCHING)?.agentCare.enabled).toBe(true);
    expect(harness.state().customers.find((customer) => customer.id === OTHERS)?.agentCare.enabled).toBe(false);
    // Đóng báo cáo: chỉ bỏ chọn khách đã xử lý, giữ khách bị bỏ qua.
    await user.click(within(report).getByRole('button', { name: 'Đã hiểu' }));
    expect(onDeselect).toHaveBeenCalledWith([MINE_NOT_WATCHING]);
  });

  it('không khách nào bị bỏ qua: vẫn hiện báo cáo, đóng xong thì xóa chọn', async () => {
    const user = userEvent.setup();
    const { onClear } = setupBar([MINE_NOT_WATCHING]);
    await choose(user, 'ASSIGN_WORKFLOW');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await user.click(await screen.findByRole('button', { name: 'Gán cho 1 khách' }));
    const report = await screen.findByRole('dialog', { name: 'Kết quả gán workflow' });
    expect(within(report).queryByRole('region', { name: 'Khách bị bỏ qua' })).not.toBeInTheDocument();
    await user.click(within(report).getByRole('button', { name: 'Đã hiểu' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('chọn quá 200 khách: nút Áp dụng khóa kèm lời giải thích', async () => {
    const user = userEvent.setup();
    setupBar(Array.from({ length: 201 }, (_, index) => `X-${index}`));
    await choose(user, 'ASSIGN_WORKFLOW');
    expect(screen.getByRole('alert')).toHaveTextContent('tối đa 200 khách');
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
  });
});

describe('Hành động hàng loạt: Bật/Tắt watch', () => {
  it('Bật watch: khách chưa có workflow bị bỏ qua "khách chưa có workflow", khách người khác "bạn không phải người chăm chính"', async () => {
    const user = userEvent.setup();
    setupBar([MINE_NOT_WATCHING, OTHERS]);
    await choose(user, 'SET_WATCH');
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Bật hay tắt watch' }), 'on');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const confirm = await screen.findByRole('dialog', { name: 'Bật watch cho 2 khách?' });
    await user.click(within(confirm).getByRole('button', { name: 'Bật watch' }));
    const report = await screen.findByRole('dialog', { name: 'Kết quả bật watch' });
    const skipped = within(report).getByRole('region', { name: 'Khách bị bỏ qua' });
    expect(skipped).toHaveTextContent(`${NAMES[MINE_NOT_WATCHING]}: bỏ qua vì khách chưa có workflow`);
    expect(skipped).toHaveTextContent(`${NAMES[OTHERS]}: bỏ qua vì bạn không phải người chăm chính`);
  });

  it('Tắt watch: khách đang watch của mình được tắt và nằm trong danh sách thành công', async () => {
    const user = userEvent.setup();
    const { harness } = setupBar([atMeeting]);
    await choose(user, 'SET_WATCH');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Bật hay tắt watch' }), 'off');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await user.click(await screen.findByRole('button', { name: 'Tắt watch' }));
    const report = await screen.findByRole('dialog', { name: 'Kết quả tắt watch' });
    expect(within(report).getByRole('region', { name: 'Khách đã áp dụng' })).toHaveTextContent('đã tắt watch');
    expect(harness.state().customers.find((customer) => customer.id === atMeeting)?.agentCare.enabled).toBe(false);
  });
});

describe('Danh sách trên điện thoại: chọn nhiều', () => {
  it('"Chọn nhiều" hiện ô chọn trên thẻ; chọn khách thì thanh hành động chỉ có hai việc workflow', async () => {
    const user = userEvent.setup();
    renderCrm(<CustomersMobile />, { actAs: 'thao' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Chọn nhiều' }));
    const boxes = await screen.findAllByRole('checkbox');
    await user.click(boxes[0]);
    const select = screen.getByRole('combobox', { name: 'Hành động hàng loạt' });
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['Hành động hàng loạt…', 'Gán workflow', 'Bật/Tắt watch']);
    await user.click(screen.getByRole('button', { name: 'Xong chọn nhiều' }));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('WORKFLOW_BULK_KINDS', () => {
  it('chỉ gồm hai hành động workflow', () => {
    expect([...WORKFLOW_BULK_KINDS]).toEqual(['ASSIGN_WORKFLOW', 'SET_WATCH']);
  });
});

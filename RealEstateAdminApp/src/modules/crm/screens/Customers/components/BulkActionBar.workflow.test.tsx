/**
 * Hành động hàng loạt theo workflow (gán workflow, bật/tắt watch) ở thanh chọn của danh sách khách:
 * hộp xác nhận -> `POST /crm/customer-bulk-operations` -> báo cáo THEO TỪNG KHÁCH (thành công / bỏ qua kèm lý do tiếng Việt).
 * Lớp HTTP được thay bằng bản giả; hành vi thật với backend nằm ở e2e.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomerListItem } from '@crm/api';
import { CrmApiException } from '@crm/api/http/crmErrors';
import type { CrmCatalogs } from '@crm/types/crm';
import { CrmProvider } from '@crm/store/CrmProvider';
import { createCrmStore, createSeedDataState } from '@crm/store/crmStore';
import { FIXED_NOW } from '@crm/test/fixtures';
import { BulkActionBar } from './BulkActionBar';
import { WORKFLOW_BULK_KINDS } from './bulkKinds';

const fake = vi.hoisted(() => ({ postBulkOperation: vi.fn(), fetchWorkflows: vi.fn() }));
const emptyCatalogs: CrmCatalogs = { statuses: [], leadSources: [], areas: [], projects: [], tags: [], contactResults: [] };

vi.mock('@crm/api/http/careApi', async () => {
  const real = await vi.importActual<typeof import('@crm/api/http/careApi')>('@crm/api/http/careApi');
  return { ...real, postBulkOperation: (...args: unknown[]) => fake.postBulkOperation(...args) };
});
vi.mock('@crm/api/http/workflowApi', async () => {
  const real = await vi.importActual<typeof import('@crm/api/http/workflowApi')>('@crm/api/http/workflowApi');
  return { ...real, fetchWorkflows: (...args: unknown[]) => fake.fetchWorkflows(...args) };
});
vi.mock('@crm/api', async () => {
  const real = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return {
    ...real,
    useCrmApi: () => ({ bulkOperation: vi.fn() }),
    useCatalogs: () => ({ catalogs: emptyCatalogs, users: [] }),
    useCareTeamInvitees: () => ({ data: { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } } }),
    useCrmActor: () => ({ userId: 'u1', role: 'STAFF', teamId: null, managedTeamIds: [] }),
  };
});

const workflowRow = { id: 'w1', name: 'Simona Heights', description: '', status: 'ACTIVE', currentVersion: 2, lastVersion: 2, hasPreview: false, archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' };
const names: Record<string, string> = { 'c-mine': 'Lê Quang Huy', 'c-other': 'Nguyễn Văn An' };
const getCustomer = (id: string) => ({ id, fullName: names[id], status: { id: 'S', listGroup: 'INTERESTED' }, primaryAssignee: null }) as unknown as CustomerListItem;

const setup = (selectedIds = ['c-mine', 'c-other'], kinds?: readonly string[]) => {
  const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), initialSession: { currentUserId: 'u1' }, shouldPersist: false });
  const handlers = { onClear: vi.fn(), onDeselect: vi.fn(), onDeleteResult: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        <CrmProvider store={store}>
          <BulkActionBar selectedIds={selectedIds} getCustomer={getCustomer} kinds={kinds as typeof WORKFLOW_BULK_KINDS | undefined} {...handlers} />
        </CrmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return handlers;
};

const choose = (kind: string) => fireEvent.change(screen.getByLabelText('Hành động hàng loạt'), { target: { value: kind } });

/** Đợi danh sách workflow tải xong (nút xác nhận khóa tới lúc có workflow để chọn) rồi bấm Gán. */
const confirmAssign = async (count: number) => {
  await screen.findByText('Simona Heights');
  fireEvent.click(screen.getByRole('button', { name: `Gán cho ${count} khách` }));
};

beforeEach(() => {
  fake.postBulkOperation.mockReset();
  fake.fetchWorkflows.mockReset();
  fake.fetchWorkflows.mockResolvedValue({ data: [workflowRow], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } });
});

describe('Gán workflow hàng loạt', () => {
  it('xác nhận rồi báo cáo từng khách: khách của mình thành công, khách người khác bị bỏ qua kèm lý do; đóng báo cáo chỉ bỏ chọn khách đã xử lý', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: ['c-mine'], failed: [{ customerId: 'c-other', errorCode: 'NOT_PRIMARY_ASSIGNEE' }] });
    const { onDeselect, onClear } = setup();
    choose('ASSIGN_WORKFLOW');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const picker = await screen.findByRole('dialog', { name: /Gán workflow cho 2 khách/ });
    expect(await within(picker).findByText('Simona Heights')).toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('button', { name: 'Gán cho 2 khách' }));

    const report = await screen.findByRole('dialog', { name: 'Kết quả gán workflow' });
    expect(fake.postBulkOperation).toHaveBeenCalledWith({ type: 'ASSIGN_WORKFLOW', customerIds: ['c-mine', 'c-other'], workflowId: 'w1' });
    expect(report).toHaveTextContent('(workflow "Simona Heights")');
    expect(within(report).getByRole('region', { name: 'Khách bị bỏ qua' })).toHaveTextContent('Nguyễn Văn An: bỏ qua vì bạn không phải người chăm chính');
    expect(within(report).getByRole('region', { name: 'Khách đã áp dụng' })).toHaveTextContent('Lê Quang Huy: đã gán workflow và bật theo dõi');
    fireEvent.click(within(report).getByRole('button', { name: 'Đã hiểu' }));
    expect(onDeselect).toHaveBeenCalledWith(['c-mine']);
    expect(onClear).not.toHaveBeenCalled();
  });

  it('không khách nào bị bỏ qua: vẫn hiện báo cáo, đóng xong thì xóa chọn', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: ['c-mine'], failed: [] });
    const { onClear } = setup(['c-mine']);
    choose('ASSIGN_WORKFLOW');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await confirmAssign(1);
    const report = await screen.findByRole('dialog', { name: 'Kết quả gán workflow' });
    expect(within(report).queryByRole('region', { name: 'Khách bị bỏ qua' })).not.toBeInTheDocument();
    fireEvent.click(within(report).getByRole('button', { name: 'Đã hiểu' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('mã lý do lạ do backend thêm sau vẫn đọc được trong báo cáo (không để trống)', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: [], failed: [{ customerId: 'c-other', errorCode: 'SOMETHING_NEW' }] });
    setup(['c-other']);
    choose('ASSIGN_WORKFLOW');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await confirmAssign(1);
    const report = await screen.findByRole('dialog', { name: 'Kết quả gán workflow' });
    expect(within(report).getByRole('region', { name: 'Khách bị bỏ qua' })).toHaveTextContent('bỏ qua vì không thực hiện được (SOMETHING_NEW)');
  });

  it('lỗi cả lô (vd workflow đã lưu trữ): hiện ngay trong hộp chọn, hộp vẫn mở để chọn lại, chưa có báo cáo', async () => {
    fake.postBulkOperation.mockRejectedValue(new CrmApiException({ statusCode: 409, errorCode: 'WORKFLOW_ARCHIVED', message: 'Workflow đã lưu trữ.' }));
    setup(['c-mine']);
    choose('ASSIGN_WORKFLOW');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await confirmAssign(1);
    expect(await screen.findByRole('alert')).toHaveTextContent('Workflow đã lưu trữ.');
    expect(screen.getByRole('dialog', { name: /Gán workflow cho 1 khách/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Kết quả gán workflow' })).not.toBeInTheDocument();
  });

  it('chọn quá 200 khách: nút Áp dụng khóa kèm lời giải thích', () => {
    setup(Array.from({ length: 201 }, (_, index) => `x-${index}`));
    choose('ASSIGN_WORKFLOW');
    expect(screen.getByRole('alert')).toHaveTextContent('tối đa 200 khách');
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
  });
});

describe('Bật/Tắt watch hàng loạt', () => {
  it('phải chọn Bật hoặc Tắt mới Áp dụng được; Bật watch: gửi SET_AGENT_CARE enabled=true, khách chưa có workflow bị bỏ qua kèm lý do', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: ['c-other'], failed: [{ customerId: 'c-mine', errorCode: 'NO_WORKFLOW' }] });
    setup();
    choose('SET_WATCH');
    expect(screen.getByRole('button', { name: 'Áp dụng' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Bật hay tắt watch'), { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const confirm = await screen.findByRole('dialog', { name: 'Bật watch cho 2 khách?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Bật watch' }));
    const report = await screen.findByRole('dialog', { name: 'Kết quả bật watch' });
    expect(fake.postBulkOperation).toHaveBeenCalledWith({ type: 'SET_AGENT_CARE', customerIds: ['c-mine', 'c-other'], enabled: true });
    expect(within(report).getByRole('region', { name: 'Khách bị bỏ qua' })).toHaveTextContent('Lê Quang Huy: bỏ qua vì khách chưa có workflow');
    expect(within(report).getByRole('region', { name: 'Khách đã áp dụng' })).toHaveTextContent('Nguyễn Văn An: đã bật watch');
  });

  it('Tắt watch: hộp xác nhận nói tiến độ sẽ đóng lại, gửi enabled=false', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: ['c-mine'], failed: [] });
    setup(['c-mine']);
    choose('SET_WATCH');
    fireEvent.change(screen.getByLabelText('Bật hay tắt watch'), { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const confirm = await screen.findByRole('dialog', { name: 'Tắt watch cho 1 khách?' });
    expect(confirm).toHaveTextContent(/đóng lại/);
    expect(fake.postBulkOperation).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Tắt watch' }));
    await waitFor(() => expect(fake.postBulkOperation).toHaveBeenCalledWith({ type: 'SET_AGENT_CARE', customerIds: ['c-mine'], enabled: false }));
    expect(await screen.findByRole('dialog', { name: 'Kết quả tắt watch' })).toBeInTheDocument();
  });
});

describe('Giới hạn hành động theo `kinds` (mobile)', () => {
  it('chỉ có hai hành động workflow; mặc định (web) có đủ cả hai cùng các hành động khác', () => {
    setup(['c-mine'], WORKFLOW_BULK_KINDS);
    const labels = Array.from(screen.getByLabelText('Hành động hàng loạt').querySelectorAll('option')).map((option) => option.textContent);
    expect(labels).toEqual(['Hành động hàng loạt…', 'Gán workflow', 'Bật/Tắt watch']);
  });

  it('không truyền kinds: có cả Đổi tình trạng, Gắn thẻ, Xóa lẫn hai hành động workflow', () => {
    setup(['c-mine']);
    const labels = Array.from(screen.getByLabelText('Hành động hàng loạt').querySelectorAll('option')).map((option) => option.textContent);
    expect(labels).toEqual(expect.arrayContaining(['Đổi tình trạng', 'Gắn thẻ', 'Xóa', 'Gán workflow', 'Bật/Tắt watch']));
  });
});

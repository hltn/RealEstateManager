/**
 * Hộp chọn workflow, nút "Chọn/Đổi workflow" và dải "có bản mới": chỉ liệt kê workflow gán được, gán kèm bật theo dõi,
 * lỗi hiện trong hộp (không đóng), chuyển bản phải xác nhận. Lớp HTTP là bản giả; hành vi thật với backend nằm ở e2e.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmApiException } from '@crm/api/http/crmErrors';
import { ChangeWorkflowButton } from './ChangeWorkflowButton';
import { VersionSwitchBanner } from './VersionSwitchBanner';
import { isAssignableWorkflow, WorkflowPickerDialog } from './WorkflowPickerDialog';

const fake = vi.hoisted(() => ({ fetchWorkflows: vi.fn(), putAgentCare: vi.fn(), postSwitchWorkflowVersion: vi.fn(), showToast: vi.fn() }));

vi.mock('@crm/api/http/workflowApi', async () => {
  const real = await vi.importActual<typeof import('@crm/api/http/workflowApi')>('@crm/api/http/workflowApi');
  return {
    ...real,
    fetchWorkflows: (...args: unknown[]) => fake.fetchWorkflows(...args),
    putAgentCare: (...args: unknown[]) => fake.putAgentCare(...args),
    postSwitchWorkflowVersion: (...args: unknown[]) => fake.postSwitchWorkflowVersion(...args),
  };
});
vi.mock('@crm/store', async () => {
  const real = await vi.importActual<typeof import('@crm/store')>('@crm/store');
  return { ...real, useCrmActions: () => ({ showToast: fake.showToast }) };
});

const row = (overrides: Record<string, unknown>) => ({ id: 'w1', name: 'Simona Heights', description: '', status: 'ACTIVE', currentVersion: 2, lastVersion: 2, hasPreview: false, archivedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', ...overrides });
const page = (data: unknown[]) => ({ data, meta: { total: data.length, page: 1, limit: 100, totalPages: 1 } });

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  Object.values(fake).forEach((mock) => mock.mockReset());
  fake.fetchWorkflows.mockResolvedValue(page([row({})]));
  fake.putAgentCare.mockResolvedValue({});
  fake.postSwitchWorkflowVersion.mockResolvedValue({});
});

describe('isAssignableWorkflow', () => {
  it('chỉ workflow ACTIVE đã công bố ít nhất 1 bản mới gán được', () => {
    expect(isAssignableWorkflow(row({}) as never)).toBe(true);
    expect(isAssignableWorkflow(row({ currentVersion: 0 }) as never)).toBe(false);
    expect(isAssignableWorkflow(row({ status: 'ARCHIVED' }) as never)).toBe(false);
  });
});

describe('WorkflowPickerDialog', () => {
  const open = (props: Partial<React.ComponentProps<typeof WorkflowPickerDialog>> = {}) => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    renderWithProviders(<WorkflowPickerDialog isOpen title="Chọn" description="Mô tả" confirmLabel="Gán" onConfirm={onConfirm} onClose={onClose} {...props} />);
    return { onConfirm, onClose };
  };

  it('chỉ liệt kê workflow gán được và tự chọn cái đầu tiên (1 lần bấm là xong)', async () => {
    fake.fetchWorkflows.mockResolvedValue(page([row({ id: 'w-draft', name: 'Chưa công bố', currentVersion: 0 }), row({ id: 'w1' }), row({ id: 'w-old', name: 'Đã lưu trữ', status: 'ARCHIVED' })]));
    const { onConfirm } = open();
    await screen.findByText('Simona Heights');
    expect(screen.queryByText('Chưa công bố')).not.toBeInTheDocument();
    expect(screen.queryByText('Đã lưu trữ')).not.toBeInTheDocument();
    expect(screen.getByText('Bản mới nhất v2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gán' }));
    expect(onConfirm).toHaveBeenCalledWith('w1');
  });

  it('chưa có workflow nào gán được: báo rõ, có link tới "Workflow của tôi", nút xác nhận bị khóa', async () => {
    fake.fetchWorkflows.mockResolvedValue(page([]));
    open();
    expect(await screen.findByText(/chưa có workflow nào đang hoạt động/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mở workflow của tôi' })).toHaveAttribute('href', '/account/workflows');
    expect(screen.getByRole('button', { name: 'Gán' })).toBeDisabled();
  });

  it('có lỗi từ API: hiện trong hộp (role=alert); đang gửi thì khóa cả hai nút', async () => {
    open({ error: 'Không đủ quyền', isSubmitting: true });
    await screen.findByText('Simona Heights');
    expect(screen.getByRole('alert')).toHaveTextContent('Không đủ quyền');
    expect(screen.getByRole('button', { name: 'Huỷ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Đang xử lý…' })).toBeDisabled();
  });
});

describe('ChangeWorkflowButton', () => {
  it('chưa có workflow: nút "Chọn workflow"; gán xong gửi {workflowId, enabled:true}, báo thành công và đóng hộp', async () => {
    renderWithProviders(<ChangeWorkflowButton customerId="c1" currentWorkflowId={null} isWatching={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Chọn workflow' }));
    await screen.findByText('Simona Heights');
    fireEvent.click(screen.getByRole('button', { name: 'Gán và bật theo dõi' }));
    await waitFor(() => expect(fake.putAgentCare).toHaveBeenCalledWith('c1', { workflowId: 'w1', enabled: true }));
    await waitFor(() => expect(fake.showToast).toHaveBeenCalledWith({ title: 'Đã gán workflow và bật theo dõi' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('đang theo dõi một workflow: nút "Đổi workflow" và cảnh báo đóng tiến độ hiện tại', async () => {
    renderWithProviders(<ChangeWorkflowButton customerId="c1" currentWorkflowId="w1" isWatching />);
    fireEvent.click(screen.getByRole('button', { name: 'Đổi workflow' }));
    expect(await screen.findByText(/sẽ đóng tiến độ hiện tại/)).toBeInTheDocument();
  });

  it('backend từ chối (vd không phải người chăm chính): lỗi hiện trong hộp, hộp vẫn mở, không báo thành công', async () => {
    fake.putAgentCare.mockRejectedValue(new CrmApiException({ code: 'AGENT_CARE_NOT_PRIMARY', message: 'Chỉ người chăm chính mới bật được', status: 403 } as never));
    renderWithProviders(<ChangeWorkflowButton customerId="c1" currentWorkflowId={null} isWatching={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Chọn workflow' }));
    await screen.findByText('Simona Heights');
    fireEvent.click(screen.getByRole('button', { name: 'Gán và bật theo dõi' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chỉ người chăm chính mới bật được');
    expect(fake.showToast).not.toHaveBeenCalled();
  });
});

describe('VersionSwitchBanner', () => {
  it('người xem thường: chỉ thấy dải báo, không có nút chuyển', () => {
    renderWithProviders(<VersionSwitchBanner customerId="c1" runningVersion={1} latestVersion={3} canSwitch={false} />);
    expect(screen.getByRole('status')).toHaveTextContent('Khách đang chạy bản v1, có bản v3.');
    expect(screen.queryByRole('button', { name: 'Chuyển sang v3' })).not.toBeInTheDocument();
  });

  it('người chăm chính: bấm chuyển -> xác nhận -> gọi đúng bản mới nhất, báo thành công', async () => {
    renderWithProviders(<VersionSwitchBanner customerId="c1" runningVersion={1} latestVersion={3} canSwitch />);
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang v3' }));
    expect(fake.postSwitchWorkflowVersion).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chuyển sang v3' }));
    await waitFor(() => expect(fake.postSwitchWorkflowVersion).toHaveBeenCalledWith('c1', 3));
    await waitFor(() => expect(fake.showToast).toHaveBeenCalledWith({ title: 'Đã chuyển sang bản v3' }));
  });

  it('chuyển thất bại: lỗi nằm trong hộp xác nhận', async () => {
    fake.postSwitchWorkflowVersion.mockRejectedValue(new CrmApiException({ code: 'WORKFLOW_VERSION_NOT_PUBLISHED', message: 'Bản này chưa công bố', status: 409 } as never));
    renderWithProviders(<VersionSwitchBanner customerId="c1" runningVersion={1} latestVersion={3} canSwitch />);
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang v3' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chuyển sang v3' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bản này chưa công bố');
  });
});

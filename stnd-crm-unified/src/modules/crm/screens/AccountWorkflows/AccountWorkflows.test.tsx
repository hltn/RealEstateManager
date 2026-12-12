/**
 * Màn "Cài đặt workflow" của tôi: danh sách riêng tư theo chủ, tải file JSON (thành công, 422, 415), công bố/lưu trữ có xác nhận,
 * công tắc tự chăm bị khóa. Chạy trên store CRM mock thật (cùng validator và luật upload với backend sẽ có).
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import errorSampleRaw from '../../../../../public/samples/care-workflow-loi.json?raw';
import simonaRaw from '../../../../../public/samples/care-workflow-simona.json?raw';
import { renderCrm } from '../../../../test/renderCrm';
import AccountWorkflowsScreen from './index';

// jsdom không có ResizeObserver / DOMMatrix mà React Flow cần để đo khung.
beforeAll(() => {
  class ResizeObserverStub {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1; });
});

const renderScreen = (actAs: string) =>
  renderCrm(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <AccountWorkflowsScreen />
    </QueryClientProvider>,
    { actAs, route: '/account/workflows' },
  );

const chooseFile = (name: string, content: string, type = 'application/json') => {
  fireEvent.change(screen.getByTestId('wf-file-input'), { target: { files: [new File([content], name, { type })] } });
};

describe('Cài đặt workflow (/account/workflows)', () => {
  it('chỉ liệt kê workflow của tôi, kèm trạng thái và phiên bản (không có số nút, số khách đang chạy)', () => {
    renderScreen('thao');
    const rows = screen.getAllByTestId('wf-row');
    expect(rows.length).toBeGreaterThan(0);
    const simona = rows.find((row) => /Simona/i.test(row.textContent ?? ''));
    expect(simona).toBeDefined();
    expect(simona).toHaveTextContent(/Đang dùng/);
    expect(simona).toHaveTextContent(/Phiên bản hiện tại v\d+/);
    // Backend không trả số nút / số khách đang chạy ở danh sách nên dòng không được hiện hai số này.
    expect(simona).not.toHaveTextContent(/khách đang chạy/);
    expect(simona).not.toHaveTextContent(/\d+ nút/);
    // Workflow riêng của Tuấn không lọt vào danh sách của Thảo.
    expect(screen.queryByText(/Tuấn/)).not.toBeInTheDocument();
  });

  it('người chưa có workflow thấy hướng dẫn thay vì danh sách trống trơn', () => {
    renderScreen('hanh');
    expect(screen.getByTestId('wf-empty')).toHaveTextContent('Bạn chưa có workflow nào');
  });

  it('có đủ 3 nút tài nguyên và công tắc tự chăm bị khóa kèm cảnh báo agent sẽ nhắn khách', () => {
    renderScreen('thao');
    expect(screen.getByRole('link', { name: 'Tải JSON Schema' })).toHaveAttribute('href', expect.stringContaining('care-workflow.schema.json'));
    expect(screen.getByRole('button', { name: 'Sao chép prompt cho AI' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tải file mẫu' })).toHaveAttribute('href', expect.stringContaining('care-workflow-simona.json'));
    const card = screen.getByTestId('wf-autocare');
    expect(within(card).getByRole('switch')).toBeDisabled();
    expect(within(card).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(card).toHaveTextContent('Chờ kết nối Zalo');
    expect(card).toHaveTextContent('TỰ NHẮN TIN cho khách');
  });

  it('tải file hợp lệ: ra bản nháp xem trước, công bố phải qua hộp xác nhận nói rõ bản bị khóa', async () => {
    renderScreen('hanh');
    chooseFile('simona.json', simonaRaw);

    const preview = await screen.findByTestId('wf-preview', undefined, { timeout: 5000 });
    expect(preview).toHaveTextContent('Bản nháp, chưa công bố');
    // Sơ đồ nạp lười: có nút "Xem dạng danh sách" của WorkflowTree sau khi chunk về.
    expect(await within(preview).findByRole('button', { name: 'Xem dạng danh sách' }, { timeout: 5000 })).toBeInTheDocument();

    fireEvent.click(within(preview).getByRole('button', { name: 'Công bố' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('bị khóa vĩnh viễn');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Công bố' }));

    await waitFor(() => expect(screen.getByTestId('wf-preview')).toHaveTextContent('Đã công bố, bất biến'), { timeout: 5000 });
    expect(screen.getAllByTestId('wf-row')[0]).toHaveTextContent('Đang dùng');
  });

  it('file sai luật: màn 422 liệt kê lỗi theo đường dẫn JSON, không tạo workflow', async () => {
    renderScreen('hanh');
    chooseFile('care-workflow-loi.json', errorSampleRaw);

    const list = await screen.findByTestId('wf-error-list', undefined, { timeout: 5000 });
    const items = within(list).getAllByRole('listitem');
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((item) => /^\/(nodes|edges|startNode)/.test(item.textContent ?? ''))).toBe(true);
    expect(screen.getByTestId('wf-empty')).toBeInTheDocument();
  });

  it('file không phải JSON: màn 415 gợi ý chuyển sang JSON bằng prompt mẫu', async () => {
    renderScreen('hanh');
    chooseFile('quy-trinh.html', '<html><body>Quy trình</body></html>', 'text/html');

    const hint = await screen.findByTestId('wf-hint-415', undefined, { timeout: 5000 });
    expect(hint).toHaveTextContent('chuyển tài liệu sang JSON');
    expect(screen.getByTestId('wf-empty')).toBeInTheDocument();
  });

  it('lưu trữ: hộp xác nhận nói khách đang chạy giữ tiến độ, xong thì dòng thành "Đã lưu trữ"', async () => {
    renderScreen('thao');
    const row = screen.getAllByTestId('wf-row').find((item) => within(item).queryByRole('button', { name: /^Lưu trữ/ }));
    expect(row).toBeDefined();
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: /^Lưu trữ/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('giữ nguyên tiến độ');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu trữ' }));
    await waitFor(() => expect(screen.getAllByText('Đã lưu trữ').length).toBeGreaterThan(0), { timeout: 5000 });
  });
});

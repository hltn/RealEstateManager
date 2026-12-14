/**
 * Màn "Cài đặt workflow" của tôi: danh sách riêng tư, tải file (thành công, 422, 415), công bố/lưu trữ có xác nhận, công tắc tự chăm bị khóa.
 * Lớp API được thay bằng bản giả trong bộ nhớ (cùng hình dạng kiểu UI); kiểm chứng hành vi thật với backend nằm ở e2e.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmApiException } from '@crm/api/http/crmErrors';
import simonaRaw from '@crm/workflows/__fixtures__/care-workflow-simona.json?raw';
import type { CareWorkflow, CareWorkflowVersion, WorkflowDetail } from '@crm/workflows/types';
import AccountWorkflowsScreen from './index';

const fake = vi.hoisted(() => ({
  workflows: [] as unknown[],
  details: new Map<string, unknown>(),
  postWorkflow: vi.fn(),
  postWorkflowVersion: vi.fn(),
  postWorkflowPublish: vi.fn(),
  postWorkflowArchive: vi.fn(),
  download: vi.fn(),
}));

vi.mock('@crm/api/http/workflowApi', () => ({
  fetchWorkflows: async (status?: string) => ({ data: (fake.workflows as CareWorkflow[]).filter((item) => (status ? item.status === status : item.status !== 'ARCHIVED')), meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }),
  fetchWorkflow: async (id: string) => fake.details.get(id),
  fetchWorkflowGuide: async () => ({ prompt: 'PROMPT-CHUYEN-DOI', files: [{ key: 'sample', fileName: 'care-workflow-simona.json' }] }),
  downloadWorkflowGuideFile: (key: string) => fake.download(key),
  postWorkflow: (file: File) => fake.postWorkflow(file),
  postWorkflowVersion: (id: string, file: File) => fake.postWorkflowVersion(id, file),
  postWorkflowPublish: (id: string) => fake.postWorkflowPublish(id),
  postWorkflowArchive: (id: string) => fake.postWorkflowArchive(id),
  fetchCustomerWorkflow: vi.fn(),
  putAgentCare: vi.fn(),
  postSwitchWorkflowVersion: vi.fn(),
}));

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

const graph = JSON.parse(simonaRaw) as { startNode: string; nodes: CareWorkflowVersion['nodes']; edges: CareWorkflowVersion['edges'] };

const workflowOf = (overrides: Partial<CareWorkflow> = {}): CareWorkflow => ({
  id: 'w1',
  name: 'Simona Heights',
  description: '',
  status: 'ACTIVE',
  currentVersion: 1,
  lastVersion: 1,
  hasPreview: false,
  archivedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...overrides,
});

const versionOf = (version: number, status: 'DRAFT' | 'PUBLISHED'): CareWorkflowVersion => ({
  id: `w1:${version}`,
  workflowId: 'w1',
  version,
  status,
  ...graph,
  warnings: [],
  source: { fileName: 'simona.json', sha256: 'x', sizeBytes: 10 },
  createdAt: '2026-12-01T00:00:00.000Z',
  publishedAt: status === 'PUBLISHED' ? '2026-12-02T00:00:00.000Z' : null,
});

const summaryOf = (item: CareWorkflowVersion) => ({ id: item.id, version: item.version, status: item.status, nodeCount: item.nodes.length, edgeCount: item.edges.length, warningCount: 0, source: item.source, createdAt: item.createdAt, publishedAt: item.publishedAt });

const draftDetail = (): WorkflowDetail => {
  const draft = versionOf(1, 'DRAFT');
  return { workflow: workflowOf({ status: 'DRAFT', currentVersion: 0, hasPreview: true }), current: null, preview: draft, versions: [summaryOf(draft)] };
};

const publishedDetail = (): WorkflowDetail => {
  const published = versionOf(1, 'PUBLISHED');
  return { workflow: workflowOf(), current: published, preview: null, versions: [summaryOf(published)] };
};

const renderScreen = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AccountWorkflowsScreen />
    </QueryClientProvider>,
  );

const chooseFile = (name: string, content: string, type = 'application/json') => {
  fireEvent.change(screen.getByTestId('wf-file-input'), { target: { files: [new File([content], name, { type })] } });
};

beforeEach(() => {
  fake.workflows = [];
  fake.details = new Map();
  Object.values(fake).forEach((value) => typeof value === 'function' && 'mockReset' in value && (value as ReturnType<typeof vi.fn>).mockReset());
});

describe('Cài đặt workflow (/account/workflows)', () => {
  it('chỉ liệt kê workflow của tôi, kèm trạng thái và phiên bản; lúc tải hiện khung chờ', async () => {
    const detail = publishedDetail();
    fake.workflows = [detail.workflow];
    renderScreen();
    expect(screen.getByLabelText('Đang tải danh sách workflow')).toBeInTheDocument();
    const row = await screen.findByTestId('wf-row');
    expect(row).toHaveTextContent('Simona Heights');
    expect(row).toHaveTextContent(/Đang dùng/);
    expect(row).toHaveTextContent(/Phiên bản hiện tại v1/);
  });

  it('người chưa có workflow thấy hướng dẫn thay vì danh sách trống trơn', async () => {
    renderScreen();
    expect(await screen.findByTestId('wf-empty')).toHaveTextContent('Bạn chưa có workflow nào');
  });

  it('có đủ 3 nút tài nguyên, sao chép prompt lấy từ backend, công tắc tự chăm bị khóa kèm cảnh báo', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderScreen();
    await screen.findByTestId('wf-empty');
    expect(screen.getByRole('button', { name: 'Tải JSON Schema' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tải file mẫu' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sao chép prompt cho AI' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép prompt cho AI' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('PROMPT-CHUYEN-DOI'));
    const card = screen.getByTestId('wf-autocare');
    expect(within(card).getByRole('switch')).toBeDisabled();
    expect(within(card).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(card).toHaveTextContent('Chờ kết nối Zalo');
    expect(card).toHaveTextContent('TỰ NHẮN TIN cho khách');
  });

  it('tải file hợp lệ: ra bản nháp xem trước, công bố phải qua hộp xác nhận nói rõ bản bị khóa', async () => {
    const draft = draftDetail();
    fake.postWorkflow.mockImplementation(async () => {
      fake.workflows = [draft.workflow];
      fake.details.set('w1', draft);
      return draft;
    });
    fake.postWorkflowPublish.mockImplementation(async () => {
      const published = publishedDetail();
      fake.workflows = [published.workflow];
      fake.details.set('w1', published);
      return published;
    });
    renderScreen();
    await screen.findByTestId('wf-empty');
    chooseFile('simona.json', simonaRaw);

    const preview = await screen.findByTestId('wf-preview', undefined, { timeout: 5000 });
    expect(preview).toHaveTextContent('Bản nháp, chưa công bố');
    // Sơ đồ nạp lười: có nút "Xem dạng danh sách" của WorkflowTree sau khi chunk về.
    expect(await within(preview).findByRole('button', { name: 'Xem dạng danh sách' }, { timeout: 5000 })).toBeInTheDocument();
    expect(within(preview).getAllByTestId('wf-version-row')).toHaveLength(1);

    fireEvent.click(within(preview).getByRole('button', { name: 'Công bố' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('bị khóa vĩnh viễn');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Công bố' }));

    await waitFor(() => expect(screen.getByTestId('wf-preview')).toHaveTextContent('Đã công bố, bất biến'), { timeout: 5000 });
    expect(fake.postWorkflowPublish).toHaveBeenCalledWith('w1');
    expect(screen.getAllByTestId('wf-row')[0]).toHaveTextContent('Đang dùng');
  });

  it('file sai luật: màn 422 liệt kê lỗi theo đường dẫn JSON, không tạo workflow', async () => {
    fake.postWorkflow.mockRejectedValue(
      new CrmApiException({ statusCode: 422, errorCode: 'WORKFLOW_VALIDATION_FAILED', message: 'File sai', details: { errors: [{ path: '/nodes/3/code', message: 'Mã nút trùng' }, { path: '/edges/0/to', message: 'Cạnh trỏ sai' }] } }),
    );
    renderScreen();
    await screen.findByTestId('wf-empty');
    chooseFile('care-workflow-loi.json', '{}');

    const list = await screen.findByTestId('wf-error-list', undefined, { timeout: 5000 });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('/nodes/3/code');
    expect(screen.getByTestId('wf-empty')).toBeInTheDocument();
  });

  it('file không phải JSON: màn 415 dùng lời gợi ý của backend', async () => {
    fake.postWorkflow.mockRejectedValue(
      new CrmApiException({ statusCode: 415, errorCode: 'WORKFLOW_FORMAT_UNSUPPORTED', message: 'Không phải JSON', details: { hint: 'Hãy chuyển tài liệu sang JSON bằng prompt mẫu.' } }),
    );
    renderScreen();
    await screen.findByTestId('wf-empty');
    chooseFile('quy-trinh.html', '<html></html>', 'text/html');

    expect(await screen.findByTestId('wf-hint-415', undefined, { timeout: 5000 })).toHaveTextContent('Hãy chuyển tài liệu sang JSON bằng prompt mẫu.');
  });

  it('lưu trữ: hộp xác nhận nói khách đang chạy giữ tiến độ, xong thì dòng biến khỏi danh sách đang dùng', async () => {
    const detail = publishedDetail();
    fake.workflows = [detail.workflow];
    fake.postWorkflowArchive.mockImplementation(async () => {
      fake.workflows = [{ ...detail.workflow, status: 'ARCHIVED' }];
      return { ...detail, workflow: { ...detail.workflow, status: 'ARCHIVED' } };
    });
    renderScreen();
    const row = await screen.findByTestId('wf-row');
    fireEvent.click(within(row).getByRole('button', { name: /^Lưu trữ/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('giữ nguyên tiến độ');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lưu trữ' }));
    await waitFor(() => expect(screen.getByTestId('wf-empty')).toBeInTheDocument(), { timeout: 5000 });
    expect(fake.postWorkflowArchive).toHaveBeenCalledWith('w1');
    fireEvent.click(screen.getByRole('button', { name: 'Xem workflow đã lưu trữ' }));
    expect(await screen.findByText('Đã lưu trữ')).toBeInTheDocument();
  });
});

/** Lớp dữ liệu workflow chăm sóc: đúng route/phương thức của backend và ánh xạ response sang kiểu UI. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();
const post = vi.fn();
const get = vi.fn();
vi.mock('../../../../api/axios', () => ({ default: { request: (config: unknown) => request(config), post: (...args: unknown[]) => post(...args), get: (...args: unknown[]) => get(...args) } }));

import { postBulkOperation } from './careApi';
import { resetIdempotencyKeys } from './crmHttp';
import { downloadWorkflowGuideFile, fetchCustomerWorkflow, fetchWorkflow, fetchWorkflows, postSwitchWorkflowVersion, postWorkflow, postWorkflowPublish, putAgentCare } from './workflowApi';
import { toBulkAgentCareReport, type CustomerWorkflowViewDto, type WorkflowDetailDto, type WorkflowDto, type WorkflowVersionDetailDto } from './workflowMappers';

const workflowDto: WorkflowDto = {
  id: 'w1',
  name: 'Simona',
  description: null,
  status: 'ACTIVE',
  currentVersion: null,
  lastVersion: 1,
  hasPreview: true,
  archivedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const versionDto: WorkflowVersionDetailDto = {
  version: 1,
  status: 'DRAFT',
  nodeCount: 1,
  edgeCount: 0,
  warningCount: 0,
  source: { fileName: 'simona.json', sha256: 'abc', sizeBytes: 10 },
  createdAt: '2026-12-01T00:00:00.000Z',
  publishedAt: null,
  startNode: 'N01',
  nodes: [{ code: 'N01', title: 'Bắt đầu', kind: 'TASK', steps: [], templates: [], situations: [] }],
  edges: [],
  warnings: [],
};

const detailDto: WorkflowDetailDto = { ...workflowDto, current: null, preview: versionDto, versions: [{ ...versionDto }] };

const progressDto = {
  id: 'p1',
  customerId: 'c1',
  workflowId: 'w1',
  version: 1,
  currentNode: 'N01',
  visited: [{ nodeCode: 'N01', at: '2026-12-02T00:00:00.000Z', kind: 'REMINDER' as const, delivery: 'NOTIFIED' as const, text: 'Gọi khách' }],
  startedAt: '2026-12-02T00:00:00.000Z',
  endedAt: null,
  endedReason: null,
};

const viewDto: CustomerWorkflowViewDto = {
  agentCare: { enabled: true, workflowId: 'w1', version: 1, autoSend: false },
  state: { kind: 'RUNNING' },
  workflow: { ...workflowDto, currentVersion: 1 },
  version: { ...versionDto, status: 'PUBLISHED' },
  progress: progressDto,
  nextNodes: [],
  effectiveMode: 'NOTIFY',
  hasNewerVersion: false,
  latestVersion: 1,
  canEdit: true,
  canAct: true,
  readOnlyReason: null,
  closedProgress: [],
};

beforeEach(() => {
  request.mockReset();
  post.mockReset();
  get.mockReset();
  resetIdempotencyKeys();
});

describe('danh sách và chi tiết workflow', () => {
  it('danh sách gửi limit tối đa và bộ lọc status; currentVersion null -> 0, description null -> rỗng', async () => {
    request.mockResolvedValue({ data: { data: [workflowDto], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } } });
    const result = await fetchWorkflows('ARCHIVED');
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'get', url: '/crm/workflows', params: { limit: 100, status: 'ARCHIVED' } }));
    expect(result.data[0]).toMatchObject({ id: 'w1', currentVersion: 0, description: '' });
  });

  it('chi tiết: bản có id ghép workflowId:version, bản xem trước tách khỏi bản hiện hành', async () => {
    request.mockResolvedValue({ data: { data: detailDto } });
    const detail = await fetchWorkflow('w1');
    expect(detail.current).toBeNull();
    expect(detail.preview).toMatchObject({ id: 'w1:1', workflowId: 'w1', version: 1, startNode: 'N01' });
    expect(detail.versions[0]).toMatchObject({ id: 'w1:1', nodeCount: 1, warningCount: 0 });
  });
});

describe('ghi workflow', () => {
  it('công bố: POST /publish có X-Idempotency-Key', async () => {
    request.mockResolvedValue({ data: { data: { ...detailDto, current: { ...versionDto, status: 'PUBLISHED' }, preview: null } } });
    const detail = await postWorkflowPublish('w1');
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'post', url: '/crm/workflows/w1/publish', headers: expect.objectContaining({ 'X-Idempotency-Key': expect.any(String) }) }));
    expect(detail.current?.status).toBe('PUBLISHED');
  });

  it('tải file: multipart trường "file" tới POST /crm/workflows kèm khóa idempotency; bấm đúp cùng file dùng lại khóa', async () => {
    post.mockRejectedValueOnce({ isAxiosError: true, response: undefined, message: 'Network Error' });
    post.mockResolvedValueOnce({ data: { data: detailDto } });
    const file = new File(['{}'], 'simona.json', { type: 'application/json', lastModified: 1 });
    await expect(postWorkflow(file)).rejects.toBeTruthy();
    await postWorkflow(file);
    const [url, form, config] = post.mock.calls[1] as [string, FormData, { headers: Record<string, string> }];
    expect(url).toBe('/crm/workflows');
    expect((form.get('file') as File).name).toBe('simona.json');
    // Lỗi mạng giữ khóa để gửi lại không tạo trùng.
    expect(config.headers['X-Idempotency-Key']).toBe((post.mock.calls[0] as [string, FormData, { headers: Record<string, string> }])[2].headers['X-Idempotency-Key']);
  });

  it('lỗi kiểm tra file 422 giữ details.errors theo đường dẫn JSON', async () => {
    post.mockRejectedValue({
      isAxiosError: true,
      response: { status: 422, data: { statusCode: 422, errorCode: 'WORKFLOW_VALIDATION_FAILED', message: 'Sai', details: { errors: [{ path: 'nodes[0].code', message: 'Mã sai' }] } } },
    });
    await expect(postWorkflow(new File(['{}'], 'x.json'))).rejects.toMatchObject({ apiError: { statusCode: 422, details: { errors: [{ path: 'nodes[0].code', message: 'Mã sai' }] } } });
  });

  it('tải file hướng dẫn về Blob qua route cần đăng nhập', async () => {
    const blob = new Blob(['{}']);
    get.mockResolvedValue({ data: blob });
    await expect(downloadWorkflowGuideFile('sample')).resolves.toBe(blob);
    expect(get).toHaveBeenCalledWith('/crm/workflows/guide/files/sample', { responseType: 'blob' });
  });
});

describe('workflow của một khách', () => {
  it('RUNNING kèm progress -> state mang tiến độ; nút kế giữ {edge, node}', async () => {
    request.mockResolvedValue({ data: { data: viewDto } });
    const view = await fetchCustomerWorkflow('c1');
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'get', url: '/crm/customers/c1/workflow' }));
    expect(view.state).toMatchObject({ kind: 'RUNNING', progress: { currentNode: 'N01' } });
    expect(view.version).toMatchObject({ id: 'w1:1', version: 1 });
    expect(view.canEdit).toBe(true);
  });

  it('RUNNING nhưng thiếu progress -> NO_WORKFLOW (không dựng tổ hợp sai)', async () => {
    request.mockResolvedValue({ data: { data: { ...viewDto, progress: null } } });
    expect((await fetchCustomerWorkflow('c1')).state).toEqual({ kind: 'NO_WORKFLOW' });
  });

  it('bật theo dõi dùng PUT (không PATCH) tới /agent-care', async () => {
    request.mockResolvedValue({ data: { data: viewDto } });
    await putAgentCare('c1', { enabled: true, workflowId: 'w1' });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: 'put', url: '/crm/customers/c1/agent-care', data: { enabled: true, workflowId: 'w1' } }));
  });

  it('chuyển bản: POST /switch-version, thiếu version gửi body rỗng', async () => {
    request.mockResolvedValue({ data: { data: viewDto } });
    await postSwitchWorkflowVersion('c1');
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'post', url: '/crm/customers/c1/agent-care/switch-version', data: {} }));
    await postSwitchWorkflowVersion('c1', 2);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ data: { version: 2 } }));
  });
});

describe('hàng loạt', () => {
  it('ASSIGN_WORKFLOW gửi payload.workflowId; SET_AGENT_CARE gửi payload.enabled', async () => {
    request.mockResolvedValue({ data: { data: { succeeded: [], failed: [] } } });
    await postBulkOperation({ type: 'ASSIGN_WORKFLOW', customerIds: ['c1'], workflowId: 'w1' });
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ data: { type: 'ASSIGN_WORKFLOW', customerIds: ['c1'], payload: { workflowId: 'w1' } } }));
    await postBulkOperation({ type: 'SET_AGENT_CARE', customerIds: ['c1'], enabled: false });
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ data: { type: 'SET_AGENT_CARE', customerIds: ['c1'], payload: { enabled: false } } }));
  });

  it('failed[].errorCode thành skipped[].reason theo từng khách', () => {
    expect(toBulkAgentCareReport({ succeeded: ['c1'], failed: [{ customerId: 'c2', errorCode: 'NOT_PRIMARY_ASSIGNEE' }, { customerId: 'c3', errorCode: 'NO_WORKFLOW' }] })).toEqual({
      succeeded: ['c1'],
      skipped: [
        { customerId: 'c2', reason: 'NOT_PRIMARY_ASSIGNEE' },
        { customerId: 'c3', reason: 'NO_WORKFLOW' },
      ],
    });
  });
});

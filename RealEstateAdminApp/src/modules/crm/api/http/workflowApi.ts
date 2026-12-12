/**
 * API workflow chăm sóc khách (`/crm/workflows`, `/crm/customers/:id/workflow|agent-care`). Workflow là RIÊNG TƯ theo chủ:
 * workflow của người khác trả 404, kể cả với Quản trị. Ghi nhiều bước (tạo/tải bản/công bố/lưu trữ) dùng `X-Idempotency-Key`.
 */
import apiAxios from '../../../../api/axios';
import type { CareWorkflow, CustomerWorkflowView, SetAgentCareInput, WorkflowDetail, WorkflowStatus } from '@crm/workflows/types';
import type { Paginated } from '../types';
import { CrmApiException, normalizeApiError } from './crmErrors';
import { crmHttp, getIdempotencyKey, hashFingerprint, IDEMPOTENCY_HEADER, releaseIdempotencyKey } from './crmHttp';
import {
  toCustomerWorkflowView,
  toWorkflow,
  toWorkflowDetail,
  type CustomerWorkflowViewDto,
  type WorkflowDetailDto,
  type WorkflowDto,
  type WorkflowGuideDto,
} from './workflowMappers';

/** Mỗi tài khoản chỉ có ít workflow; một trang tối đa của backend (100) là đủ, không cần cuộn trang. */
const WORKFLOW_PAGE_LIMIT = 100;

const workflowPath = (workflowId: string): string => `/crm/workflows/${encodeURIComponent(workflowId)}`;
const customerPath = (customerId: string): string => `/crm/customers/${encodeURIComponent(customerId)}`;

/** `GET /crm/workflows`: workflow CỦA TÔI, mới cập nhật trước. Mặc định ẩn workflow đã lưu trữ (`status=ARCHIVED` để xem). */
export const fetchWorkflows = async (status?: WorkflowStatus, signal?: AbortSignal): Promise<Paginated<CareWorkflow>> => {
  const result = await crmHttp.list<WorkflowDto>('/crm/workflows', { params: { limit: WORKFLOW_PAGE_LIMIT, status }, signal });
  return { data: result.data.map(toWorkflow), meta: result.meta };
};

export const fetchWorkflow = async (workflowId: string, signal?: AbortSignal): Promise<WorkflowDetail> =>
  toWorkflowDetail(await crmHttp.get<WorkflowDetailDto>(workflowPath(workflowId), { signal }));

export const fetchWorkflowGuide = (signal?: AbortSignal): Promise<WorkflowGuideDto> => crmHttp.get<WorkflowGuideDto>('/crm/workflows/guide', { signal });

/**
 * Tải file hướng dẫn (JSON Schema, mẫu đúng, mẫu lỗi) về dạng Blob: route cần đăng nhập nên không dùng được link `<a href>` thường.
 * Caller tự kích hoạt tải xuống từ Blob.
 */
export const downloadWorkflowGuideFile = async (key: string): Promise<Blob> => {
  try {
    const response = await apiAxios.get<Blob>(`/crm/workflows/guide/files/${encodeURIComponent(key)}`, { responseType: 'blob' });
    return response.data;
  } catch (error) {
    throw new CrmApiException(normalizeApiError(error));
  }
};

/**
 * Gửi file JSON lên (multipart, trường `file`). Không đi qua `crmHttp` vì body là FormData (băm JSON ra `{}` làm mọi file trùng khóa);
 * khóa idempotency tính theo URL + tên + kích thước + thời điểm sửa file để bấm đúp cùng một file dùng lại khóa (không tạo workflow trùng).
 */
const postWorkflowFile = async (url: string, file: File): Promise<WorkflowDetail> => {
  const fingerprint = hashFingerprint(`post ${url} ${file.name} ${file.size} ${file.lastModified}`);
  const form = new FormData();
  form.append('file', file);
  try {
    const response = await apiAxios.post<{ data: WorkflowDetailDto }>(url, form, { headers: { [IDEMPOTENCY_HEADER]: getIdempotencyKey(fingerprint) } });
    releaseIdempotencyKey(fingerprint);
    return toWorkflowDetail(response.data.data);
  } catch (error) {
    const apiError = normalizeApiError(error);
    // Lỗi kiểm tra file (413/415/422) là kết quả cuối: sửa file rồi gửi lại là một ý định mới.
    if (apiError.statusCode >= 400 && apiError.statusCode < 500 && apiError.errorCode !== 'IDEMPOTENCY_IN_PROGRESS' && apiError.statusCode !== 429) {
      releaseIdempotencyKey(fingerprint);
    }
    throw new CrmApiException(apiError);
  }
};

export const postWorkflow = (file: File): Promise<WorkflowDetail> => postWorkflowFile('/crm/workflows', file);
export const postWorkflowVersion = (workflowId: string, file: File): Promise<WorkflowDetail> => postWorkflowFile(`${workflowPath(workflowId)}/versions`, file);

export const postWorkflowPublish = async (workflowId: string): Promise<WorkflowDetail> =>
  toWorkflowDetail(await crmHttp.post<WorkflowDetailDto>(`${workflowPath(workflowId)}/publish`, undefined, { isIdempotent: true }));

export const postWorkflowArchive = async (workflowId: string): Promise<WorkflowDetail> =>
  toWorkflowDetail(await crmHttp.post<WorkflowDetailDto>(`${workflowPath(workflowId)}/archive`, undefined, { isIdempotent: true }));

// --- Workflow của một khách ---------------------------------------------------------------------------------------------

export const fetchCustomerWorkflow = async (customerId: string, signal?: AbortSignal): Promise<CustomerWorkflowView> =>
  toCustomerWorkflowView(await crmHttp.get<CustomerWorkflowViewDto>(`${customerPath(customerId)}/workflow`, { signal }));

/** `PUT agent-care`: bật/tắt, chọn workflow, autoSend. Chỉ phụ trách chính (403 `AGENT_CARE_NOT_PRIMARY`). Ghi đè theo trạng thái nên an toàn khi gửi lặp. */
export const putAgentCare = async (customerId: string, input: SetAgentCareInput): Promise<CustomerWorkflowView> =>
  toCustomerWorkflowView(await crmHttp.put<CustomerWorkflowViewDto>(`${customerPath(customerId)}/agent-care`, input));

/** `POST agent-care/switch-version`: sang bản đã công bố khác (mặc định mới nhất); đang bật thì tiến độ về nút bắt đầu. */
export const postSwitchWorkflowVersion = async (customerId: string, version?: number): Promise<CustomerWorkflowView> =>
  toCustomerWorkflowView(await crmHttp.post<CustomerWorkflowViewDto>(`${customerPath(customerId)}/agent-care/switch-version`, version === undefined ? {} : { version }));

/**
 * [Prototype] Hook ĐỌC workflow chăm sóc trên store mock — cùng tên/kiểu trả về với hook React Query của app chính sẽ có (`{ data, isLoading, isError, error, refetch }`).
 * Dữ liệu tính đồng bộ từ store nên `isLoading` luôn false; không tồn tại/không có quyền -> `isError` với `error.statusCode` 404 (workflow là riêng tư theo chủ).
 * Hàm GHI nằm ở `useCrmApi()` (`uploadWorkflow`, `publishWorkflow`, `setCustomerAgentCare`...; xem `workflowWrite.ts`).
 */
import { useMemo } from 'react';
import { useCrmRawState } from '@crm/store/hooks';
import type { CareWorkflowVersion, CustomerWorkflowView, WorkflowDetail, WorkflowSummary } from '@crm/workflows/types';
import { useCrmActor, type QueryState } from './hooks';
import type { ApiError, ApiResult } from './types';
import { getCustomerWorkflow, getWorkflowDetail, getWorkflowVersion, listWorkflows } from './workflowQueries';

const noop = () => undefined;

const done = <T>(data: T): QueryState<T> => ({ data, isLoading: false, isFetching: false, isError: false, error: null, refetch: noop });
const failed = <T>(data: T, error: ApiError): QueryState<T> => ({ data, isLoading: false, isFetching: false, isError: true, error, refetch: noop });

/** ApiResult -> QueryState (lỗi giữ `data` = null để màn hiện trạng thái lỗi/404). */
const fromResult = <T>(result: ApiResult<T>): QueryState<T | null> => (result.ok ? done<T | null>(result.data) : failed<T | null>(null, result.error));

/** `GET /crm/workflows` — workflow CỦA TÔI (mới cập nhật trước), kèm số bản, bản nháp và số khách đang theo dõi. */
export const useWorkflows = (): QueryState<WorkflowSummary[]> => {
  const state = useCrmRawState();
  const actor = useCrmActor();
  return useMemo(() => done(listWorkflows(state, actor)), [state, actor]);
};

/** `GET /crm/workflows/:id` — thông tin + danh sách bản. 404 khi không phải của tôi. */
export const useWorkflow = (workflowId: string | null | undefined): QueryState<WorkflowDetail | null> => {
  const state = useCrmRawState();
  const actor = useCrmActor();
  return useMemo(() => (workflowId ? fromResult(getWorkflowDetail(state, actor, workflowId)) : done<WorkflowDetail | null>(null)), [state, actor, workflowId]);
};

/** `GET /crm/workflows/:id/versions/:version` — đủ nút/cạnh (cả bản nháp để xem trước). */
export const useWorkflowVersion = (workflowId: string | null | undefined, version: number | null | undefined): QueryState<CareWorkflowVersion | null> => {
  const state = useCrmRawState();
  const actor = useCrmActor();
  return useMemo(
    () => (workflowId && version !== null && version !== undefined ? fromResult(getWorkflowVersion(state, actor, workflowId, version)) : done<CareWorkflowVersion | null>(null)),
    [state, actor, workflowId, version],
  );
};

/**
 * Workflow của 1 khách: bản đang chạy, tiến độ, các bước kế, chế độ hiệu lực (`effectiveMode`), `canEdit` (người chăm chính), `canAct` (chủ workflow),
 * `hasNewerVersion`. Đọc được bởi mọi người xem được khách; thao tác thì kiểm quyền riêng.
 */
export const useCustomerWorkflow = (customerId: string | null | undefined): QueryState<CustomerWorkflowView | null> => {
  const state = useCrmRawState();
  const actor = useCrmActor();
  return useMemo(() => (customerId ? fromResult(getCustomerWorkflow(state, actor, customerId)) : done<CustomerWorkflowView | null>(null)), [state, actor, customerId]);
};

/**
 * Truy vấn đọc workflow chăm sóc trên store mock (hàm thuần, hook ở `workflows.ts`).
 *
 * Quyền xem (spec 03 §3.5): workflow là RIÊNG TƯ theo chủ — người khác (kể cả Quản trị) nhận 404 chứ không phải 403, để không lộ việc nó tồn tại.
 * Riêng `getCustomerWorkflow` đọc được bởi bất kỳ ai xem được khách (vùng tóm tắt ở màn khách cần hiện "khách đang chạy workflow gì"), nhưng
 * quyền THAO TÁC (`canEdit`, `canAct`) vẫn tách riêng theo người chăm chính / chủ workflow.
 */
import { getPrimaryUserId } from '@crm/lib/customerRules';
import type { CrmDataState } from '@crm/store/crmReducer';
import { isAutoCareAvailable } from '@crm/workflows/types';
import type {
  CareWorkflow,
  CareWorkflowVersion,
  CustomerWorkflowProgress,
  CustomerWorkflowState,
  CustomerWorkflowView,
  WorkflowDetail,
  WorkflowSummary,
  WorkflowVersionSummary,
} from '@crm/workflows/types';
import { nextNodes } from '@crm/workflows/engine';
import type { CrmActor } from './access';
import { findAccessibleCustomer } from './queries';
import type { ApiResult } from './types';

export const WORKFLOW_NOT_FOUND_MESSAGE = 'Không tìm thấy workflow.';
export const AGENT_CARE_NOT_PRIMARY_MESSAGE = 'Chỉ người chăm sóc chính của khách mới bật/tắt và chọn workflow cho khách này.';

const workflowNotFound = <T>(): ApiResult<T> => ({ ok: false, error: { statusCode: 404, errorCode: 'WORKFLOW_NOT_FOUND', message: WORKFLOW_NOT_FOUND_MESSAGE } });

/** Workflow của chính người gọi; không phải của mình thì coi như không tồn tại. */
export const findOwnedWorkflow = (state: CrmDataState, actor: CrmActor, workflowId: string): CareWorkflow | null =>
  state.workflows.find((workflow) => workflow.id === workflowId && workflow.ownerId === actor.userId) ?? null;

export const versionsOf = (state: CrmDataState, workflowId: string): CareWorkflowVersion[] =>
  state.workflowVersions.filter((version) => version.workflowId === workflowId).sort((a, b) => a.version - b.version);

/** Số khách chưa xóa đang bật theo dõi bằng workflow này (và đúng bản nếu có `version`). */
export const countWatching = (state: CrmDataState, workflowId: string, version?: number): number =>
  state.customers.filter(
    (customer) => !customer.deletedAt && customer.agentCare.enabled && customer.agentCare.workflowId === workflowId && (version === undefined || customer.agentCare.version === version),
  ).length;

/** Tiến độ ĐANG CHẠY của khách (mỗi khách tối đa một dòng `endedAt === null`). */
export const findRunningProgress = (state: CrmDataState, customerId: string): CustomerWorkflowProgress | null =>
  state.workflowProgress.find((item) => item.customerId === customerId && item.endedAt === null) ?? null;

const toSummary = (state: CrmDataState, workflow: CareWorkflow): WorkflowSummary => {
  const versions = versionsOf(state, workflow.id);
  const published = versions.filter((version) => version.status === 'PUBLISHED');
  const draft = versions.find((version) => version.status === 'DRAFT') ?? null;
  const shown = published.at(-1) ?? draft;
  return {
    ...workflow,
    nodeCount: shown?.nodes.length ?? 0,
    versionCount: versions.length,
    publishedVersions: published.map((version) => version.version),
    draftVersion: draft?.version ?? null,
    watchingCount: countWatching(state, workflow.id),
  };
};

/** `GET /crm/workflows` — chỉ workflow của người gọi, mới cập nhật trước. */
export const listWorkflows = (state: CrmDataState, actor: CrmActor): WorkflowSummary[] =>
  state.workflows
    .filter((workflow) => workflow.ownerId === actor.userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((workflow) => toSummary(state, workflow));

const toVersionSummary = (state: CrmDataState, version: CareWorkflowVersion): WorkflowVersionSummary => ({
  id: version.id,
  version: version.version,
  status: version.status,
  nodeCount: version.nodes.length,
  edgeCount: version.edges.length,
  warnings: version.warnings,
  createdAt: version.createdAt,
  publishedAt: version.publishedAt,
  watchingCount: countWatching(state, version.workflowId, version.version),
});

/** `GET /crm/workflows/:id` — thông tin + danh sách bản (chưa kèm nút/cạnh). */
export const getWorkflowDetail = (state: CrmDataState, actor: CrmActor, workflowId: string): ApiResult<WorkflowDetail> => {
  const workflow = findOwnedWorkflow(state, actor, workflowId);
  if (!workflow) return workflowNotFound();
  return { ok: true, data: { workflow, versions: versionsOf(state, workflow.id).map((version) => toVersionSummary(state, version)), watchingCount: countWatching(state, workflow.id) } };
};

/** `GET /crm/workflows/:id/versions/:version` — đầy đủ nút/cạnh (cả bản nháp để xem trước). */
export const getWorkflowVersion = (state: CrmDataState, actor: CrmActor, workflowId: string, version: number): ApiResult<CareWorkflowVersion> => {
  if (!findOwnedWorkflow(state, actor, workflowId)) return workflowNotFound();
  const found = state.workflowVersions.find((item) => item.workflowId === workflowId && item.version === version);
  return found ? { ok: true, data: found } : workflowNotFound();
};

/**
 * Trạng thái workflow của 1 khách cho màn khách (vùng tóm tắt, tab Workflow, nút chuyển bản).
 * `OFF` / `NO_WORKFLOW` / `RUNNING` tách thành kiểu hợp nhất thay vì cờ rời để UI không phải đoán tổ hợp cờ vô lý.
 */
export const getCustomerWorkflow = (state: CrmDataState, actor: CrmActor, customerId: string): ApiResult<CustomerWorkflowView> => {
  const customer = findAccessibleCustomer(state, actor, customerId);
  if (!customer) return { ok: false, error: { statusCode: 404, errorCode: 'CUSTOMER_NOT_FOUND', message: 'Không tìm thấy khách hàng hoặc bạn không có quyền xem khách này.' } };

  const care = customer.agentCare;
  const workflow = care.workflowId ? (state.workflows.find((item) => item.id === care.workflowId) ?? null) : null;
  const version = workflow && care.version !== null ? (state.workflowVersions.find((item) => item.workflowId === workflow.id && item.version === care.version) ?? null) : null;
  const running = findRunningProgress(state, customer.id);

  let workflowState: CustomerWorkflowState;
  if (!care.enabled) workflowState = { kind: 'OFF' };
  else if (!workflow || !version || !running) workflowState = { kind: 'NO_WORKFLOW' };
  else workflowState = { kind: 'RUNNING', progress: running };

  const canEdit = getPrimaryUserId(customer.careTeam) === actor.userId;
  const progress = workflowState.kind === 'RUNNING' ? workflowState.progress : null;
  return {
    ok: true,
    data: {
      agentCare: care,
      state: workflowState,
      workflow,
      version,
      progress,
      nextNodes: version && progress ? nextNodes(version, progress) : [],
      effectiveMode: care.enabled && care.autoSend && isAutoCareAvailable() ? 'AUTO' : 'NOTIFY',
      hasNewerVersion: Boolean(workflow && care.version !== null && workflow.currentVersion > care.version),
      latestVersion: workflow && workflow.currentVersion > 0 ? workflow.currentVersion : null,
      canEdit,
      canAct: Boolean(workflow && workflow.ownerId === actor.userId),
      readOnlyReason: canEdit ? null : AGENT_CARE_NOT_PRIMARY_MESSAGE,
      closedProgress: state.workflowProgress
        .filter((item) => item.customerId === customer.id && item.endedAt !== null)
        .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? '')),
    },
  };
};

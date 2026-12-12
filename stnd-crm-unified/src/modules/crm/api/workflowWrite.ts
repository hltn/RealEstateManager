/**
 * Hàm GHI của workflow chăm sóc trên store mock (spread vào `createCore` của `crmWriteApi.ts` nên cũng có trễ giả + `useCrmApi()`).
 *
 * Quy tắc chính (spec 03 §3.3, §3.5):
 * - Workflow riêng tư theo chủ: người khác gọi vào workflow của người khác nhận 404.
 * - CHỈ người chăm sóc chính của khách bật/tắt theo dõi, chọn workflow, bật tự gửi (kể cả Quản trị/Quản lý cũng không được nếu không phải chính).
 * - Bản đã công bố bất biến; khách gắn một version cụ thể và chỉ chuyển bản khi người chăm chính chủ động.
 */
import type { Customer } from '@crm/types/crm';
import type { CrmAction, CrmState } from '@crm/store/crmReducer';
import { getPrimaryUserId } from '@crm/lib/customerRules';
import { advance } from '@crm/workflows/engine';
import { sha256Hex } from '@crm/workflows/sha256';
import { normalizeWorkflowGraph, validateWorkflowFile } from '@crm/workflows/validateWorkflowFile';
import type {
  AdvanceProgressInput,
  BulkAgentCareReport,
  BulkAssignWorkflowReport,
  CareWorkflow,
  CareWorkflowVersion,
  CustomerAgentCare,
  CustomerWorkflowProgress,
  CustomerWorkflowView,
  ProgressEndedReason,
  SetAgentCareInput,
  WorkflowUploadResult,
} from '@crm/workflows/types';
import type { CrmActor } from './access';
import { findOwnedWorkflow, findRunningProgress, getCustomerWorkflow, AGENT_CARE_NOT_PRIMARY_MESSAGE, WORKFLOW_NOT_FOUND_MESSAGE } from './workflowQueries';
import type { ApiResult } from './types';

const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
const fail = <T>(statusCode: number, errorCode: string, message: string, details?: Record<string, unknown>): ApiResult<T> => ({
  ok: false,
  error: { statusCode, errorCode, message, details },
});

/** Số khách tối đa mỗi lần hàng loạt (cùng giới hạn với `customer-bulk-operations`). */
export const MAX_BULK_SIZE = 200;

export interface WorkflowWriteContext {
  getState: () => CrmState;
  dispatch: (action: CrmAction) => void;
  getActor: () => CrmActor;
  now: () => Date;
  generateId: (prefix: string) => string;
  /** Lấy khách trong phạm vi xem (404 nếu ngoài phạm vi). */
  loadCustomer: (customerId: string) => ApiResult<Customer>;
  notify: (userId: string, input: { type: string; title: string; body: string; customerId?: string; deepLink: string }) => void;
  nameOf: (userId: string) => string;
}

/** Kết quả tính thay đổi `agentCare`: giá trị mới + việc cần làm với tiến độ (nếu có). */
interface AgentCareChange {
  next: CustomerAgentCare;
  progress?: { reason: ProgressEndedReason; at: string; open: CustomerWorkflowProgress | null };
}

export const createWorkflowCore = (context: WorkflowWriteContext) => {
  const { getState, dispatch, getActor, now, generateId, loadCustomer, notify, nameOf } = context;

  // ------------------------------------------------------------------ Upload / công bố / lưu trữ (chủ workflow)

  /** Xác thực file và lưu thành BẢN NHÁP; `existing` có thì là upload bản mới cho workflow đó. */
  const saveUpload = (fileText: string, fileName: string, existing: CareWorkflow | null): WorkflowUploadResult => {
    const validated = validateWorkflowFile(fileText, fileName);
    if (!validated.ok) return validated;
    const at = now().toISOString();
    const sha256 = sha256Hex(fileText);
    const graph = normalizeWorkflowGraph(validated.file);
    const versions = getState().workflowVersions.filter((item) => item.workflowId === existing?.id);
    // Đã có bản nháp thì upload lại ghi đè đúng bản nháp đó (không đẻ thêm số hiệu); chưa có thì lấy số kế tiếp.
    const draft = versions.find((item) => item.status === 'DRAFT') ?? null;
    const versionNumber = draft?.version ?? Math.max(0, ...versions.map((item) => item.version)) + 1;

    const workflow: CareWorkflow = {
      id: existing?.id ?? generateId('WFL'),
      name: validated.file.name,
      description: validated.file.description ?? '',
      ownerId: existing?.ownerId ?? getActor().userId,
      status: existing?.status ?? 'DRAFT',
      currentVersion: existing?.currentVersion ?? 0,
      // Tên/mô tả/nguồn là siêu dữ liệu của dòng đầu mục, đổi theo file mới nhất; đồ thị của bản đã công bố thì không bao giờ bị đổi.
      source: { fileName, sha256 },
      warnings: validated.warnings,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
    };
    const version: CareWorkflowVersion = {
      id: draft?.id ?? generateId('WFV'),
      workflowId: workflow.id,
      version: versionNumber,
      status: 'DRAFT',
      ...graph,
      warnings: validated.warnings,
      createdAt: draft?.createdAt ?? at,
      publishedAt: null,
    };
    dispatch({ type: 'workflows/save', workflow, version });
    return { ok: true, preview: { fileName, sha256, file: validated.file, warnings: validated.warnings, workflowId: workflow.id, version: versionNumber } };
  };

  /** `POST /crm/workflows` — tải file JSON lên: hợp lệ thì lưu bản nháp (v1) và trả bản xem trước + cảnh báo; sai thì 415/422 kèm lỗi theo đường dẫn. */
  const uploadWorkflow = (fileText: string, fileName: string): WorkflowUploadResult => saveUpload(fileText, fileName, null);

  /** `POST /crm/workflows/:id/versions` — tải bản mới của workflow (ra bản nháp để xem trước rồi công bố). */
  const uploadWorkflowVersion = (workflowId: string, fileText: string, fileName: string): WorkflowUploadResult => {
    const workflow = findOwnedWorkflow(getState(), getActor(), workflowId);
    if (!workflow) return { ok: false, code: 'WORKFLOW_NOT_FOUND', httpStatus: 404, errors: [{ path: '', message: WORKFLOW_NOT_FOUND_MESSAGE }] };
    return saveUpload(fileText, fileName, workflow);
  };

  /** `POST /crm/workflows/:id/publish` — công bố bản nháp (mặc định: bản nháp hiện có). Công bố xong bản đó bất biến và thành bản mới nhất. */
  const publishWorkflow = (workflowId: string, version?: number): ApiResult<{ workflow: CareWorkflow; version: CareWorkflowVersion }> => {
    const workflow = findOwnedWorkflow(getState(), getActor(), workflowId);
    if (!workflow) return fail(404, 'WORKFLOW_NOT_FOUND', WORKFLOW_NOT_FOUND_MESSAGE);
    if (workflow.status === 'ARCHIVED') return fail(409, 'WORKFLOW_ARCHIVED', 'Workflow đã lưu trữ, không công bố thêm bản.');
    const versions = getState().workflowVersions.filter((item) => item.workflowId === workflowId);
    const target = version === undefined ? versions.find((item) => item.status === 'DRAFT') : versions.find((item) => item.version === version);
    if (!target) return fail(404, 'WORKFLOW_VERSION_NOT_FOUND', 'Không có bản nháp để công bố. Hãy tải file lên trước.');
    if (target.status !== 'DRAFT') return fail(409, 'WORKFLOW_VERSION_NOT_DRAFT', 'Bản này đã được công bố, không công bố lại.');
    const at = now().toISOString();
    const published: CareWorkflowVersion = { ...target, status: 'PUBLISHED', publishedAt: at };
    const updated: CareWorkflow = { ...workflow, status: 'ACTIVE', currentVersion: Math.max(workflow.currentVersion, target.version), updatedAt: at };
    dispatch({ type: 'workflows/save', workflow: updated, version: published });
    return ok({ workflow: updated, version: published });
  };

  /**
   * `POST /crm/workflows/:id/archive` — lưu trữ: không chọn được cho khách mới. Khách đang chạy vẫn chạy tiếp tới khi người chăm chính đổi
   * (tắt ngay sẽ làm mất tiến độ mà họ chưa quyết định). Gọi lại trên workflow đã lưu trữ là thành công (idempotent).
   */
  const archiveWorkflow = (workflowId: string): ApiResult<CareWorkflow> => {
    const workflow = findOwnedWorkflow(getState(), getActor(), workflowId);
    if (!workflow) return fail(404, 'WORKFLOW_NOT_FOUND', WORKFLOW_NOT_FOUND_MESSAGE);
    if (workflow.status === 'ARCHIVED') return ok(workflow);
    const updated: CareWorkflow = { ...workflow, status: 'ARCHIVED', updatedAt: now().toISOString() };
    dispatch({ type: 'workflows/save', workflow: updated });
    return ok(updated);
  };

  // ------------------------------------------------------------------ Theo dõi trên khách (chỉ người chăm chính)

  const isPrimaryOf = (customer: Customer): boolean => getPrimaryUserId(customer.careTeam) === getActor().userId;

  const openProgress = (customerId: string, workflowId: string, version: CareWorkflowVersion, at: string): CustomerWorkflowProgress => ({
    id: generateId('WFP'),
    customerId,
    workflowId,
    version: version.version,
    currentNode: version.startNode,
    visited: [],
    startedAt: at,
    endedAt: null,
    endedReason: null,
  });

  /** Workflow chọn cho khách phải là của mình, đã công bố ít nhất một bản, chưa lưu trữ (trừ khi khách đã dùng sẵn workflow đó). */
  const checkChosenWorkflow = (workflowId: string, currentWorkflowId: string | null): ApiResult<CareWorkflow> => {
    const workflow = findOwnedWorkflow(getState(), getActor(), workflowId);
    if (!workflow) return fail(404, 'WORKFLOW_NOT_FOUND', WORKFLOW_NOT_FOUND_MESSAGE);
    if (workflow.status === 'ARCHIVED' && workflow.id !== currentWorkflowId) return fail(409, 'WORKFLOW_ARCHIVED', 'Workflow đã lưu trữ, không gán cho khách được.');
    if (workflow.currentVersion === 0) return fail(409, 'WORKFLOW_NOT_PUBLISHED', 'Workflow chưa có bản công bố. Hãy công bố trước khi gán cho khách.');
    return ok(workflow);
  };

  /**
   * Tính `agentCare` mới + việc cần làm với tiến độ. Quy ước:
   * - Chọn workflow khác (hoặc bản khác) lúc đang bật: đóng tiến độ cũ `REPLACED`, mở mới ở nút bắt đầu của bản đó.
   * - Chọn lại đúng workflow khách đang dùng: giữ nguyên bản đang chạy (chỉ chuyển bản qua `switchCustomerWorkflowVersion`), tránh tự đổi bản
   *   dưới chân người chăm chính.
   * - Tắt: đóng tiến độ `DISABLED`, giữ workflow đã chọn để bật lại nhanh, tự tắt luôn tự gửi.
   * - Bỏ workflow (`workflowId: null`) lúc đang bật thì tắt luôn; bật mà chưa có workflow -> `WORKFLOW_REQUIRED`.
   */
  const computeAgentCareChange = (customer: Customer, input: SetAgentCareInput): ApiResult<AgentCareChange | null> => {
    const care = customer.agentCare;
    let workflowId = care.workflowId;
    let versionNumber = care.version;
    if (input.workflowId !== undefined) {
      if (input.workflowId === null) {
        workflowId = null;
        versionNumber = null;
      } else {
        const chosen = checkChosenWorkflow(input.workflowId, care.workflowId);
        if (!chosen.ok) return chosen;
        if (chosen.data.id !== care.workflowId) {
          workflowId = chosen.data.id;
          versionNumber = chosen.data.currentVersion;
        }
      }
    }
    let enabled = input.enabled ?? care.enabled;
    if (workflowId === null) {
      if (input.enabled === true) return fail(409, 'WORKFLOW_REQUIRED', 'Hãy chọn workflow trước khi bật chăm sóc theo workflow.');
      enabled = false;
    }
    const next: CustomerAgentCare = { enabled, workflowId, version: versionNumber, autoSend: enabled ? (input.autoSend ?? care.autoSend) : false };
    if (next.enabled === care.enabled && next.workflowId === care.workflowId && next.version === care.version && next.autoSend === care.autoSend) return ok(null);

    const at = now().toISOString();
    if (care.enabled && !next.enabled) return ok({ next, progress: { reason: 'DISABLED', at, open: null } });
    const changedTarget = next.workflowId !== care.workflowId || next.version !== care.version;
    if (next.enabled && (!care.enabled || changedTarget)) {
      const version = getState().workflowVersions.find((item) => item.workflowId === next.workflowId && item.version === next.version);
      if (!version) return fail(404, 'WORKFLOW_NOT_FOUND', WORKFLOW_NOT_FOUND_MESSAGE);
      return ok({ next, progress: { reason: 'REPLACED', at, open: openProgress(customer.id, version.workflowId, version, at) } });
    }
    return ok({ next });
  };

  const commitAgentCare = (customerId: string, change: AgentCareChange) =>
    dispatch({ type: 'agentCare/set', customerId, agentCare: change.next, progress: change.progress });

  const viewOf = (customerId: string): ApiResult<CustomerWorkflowView> => getCustomerWorkflow(getState(), getActor(), customerId);

  /** `PATCH /crm/customers/:id/agent-care` — bật/tắt theo dõi, chọn workflow, bật tự gửi. Không phải người chăm chính: 403 `AGENT_CARE_NOT_PRIMARY`. */
  const setCustomerAgentCare = (customerId: string, input: SetAgentCareInput): ApiResult<CustomerWorkflowView> => {
    const loaded = loadCustomer(customerId);
    if (!loaded.ok) return loaded;
    if (!isPrimaryOf(loaded.data)) return fail(403, 'AGENT_CARE_NOT_PRIMARY', AGENT_CARE_NOT_PRIMARY_MESSAGE);
    const change = computeAgentCareChange(loaded.data, input);
    if (!change.ok) return change;
    if (change.data) commitAgentCare(customerId, change.data);
    return viewOf(customerId);
  };

  /**
   * Áp cùng một thay đổi cho nhiều khách; khách không làm được thì BỎ QUA kèm lý do (không dừng cả lô). Lỗi do đầu vào (workflow không có/đã lưu trữ/chưa
   * công bố) chặn cả lô vì sai với mọi khách.
   */
  const applyBulkAgentCare = (customerIds: string[], input: SetAgentCareInput): ApiResult<BulkAgentCareReport> => {
    if (customerIds.length > MAX_BULK_SIZE) return fail(400, 'VALIDATION_FAILED', `Tối đa ${MAX_BULK_SIZE} khách mỗi lần.`);
    if (typeof input.workflowId === 'string') {
      const chosen = checkChosenWorkflow(input.workflowId, null);
      if (!chosen.ok) return chosen;
    }
    const report: BulkAgentCareReport = { succeeded: [], skipped: [] };
    [...new Set(customerIds)].forEach((customerId) => {
      const loaded = loadCustomer(customerId);
      // Khách ngoài phạm vi xem coi như không thuộc quyền của người gọi.
      if (!loaded.ok || !isPrimaryOf(loaded.data)) {
        report.skipped.push({ customerId, reason: 'NOT_PRIMARY_ASSIGNEE' });
        return;
      }
      const change = computeAgentCareChange(loaded.data, input);
      if (!change.ok) {
        report.skipped.push({ customerId, reason: 'NO_WORKFLOW' });
        return;
      }
      if (change.data) commitAgentCare(customerId, change.data);
      report.succeeded.push(customerId);
    });
    return ok(report);
  };

  /** Bật/tắt theo dõi (và tự gửi) hàng loạt. Bật cho khách chưa có workflow -> bỏ qua `NO_WORKFLOW`; khách không do mình chăm chính -> `NOT_PRIMARY_ASSIGNEE`. */
  const bulkSetAgentCare = (customerIds: string[], input: Pick<SetAgentCareInput, 'enabled' | 'autoSend'>): ApiResult<BulkAgentCareReport> =>
    applyBulkAgentCare(customerIds, { enabled: input.enabled, autoSend: input.autoSend });

  /** Gán workflow cho nhiều khách và BẬT theo dõi luôn (đúng ý "gán để chăm"); `enable: false` chỉ gán chưa bật. */
  const bulkAssignWorkflow = (customerIds: string[], workflowId: string, options: { enable?: boolean } = {}): ApiResult<BulkAssignWorkflowReport> => {
    const result = applyBulkAgentCare(customerIds, { workflowId, enabled: options.enable ?? true });
    if (!result.ok) return result;
    // Gán luôn có workflow nên không còn lý do NO_WORKFLOW; chỉ còn lý do không phải người chăm chính.
    return ok({
      succeeded: result.data.succeeded,
      skipped: result.data.skipped.map((item) => ({ customerId: item.customerId, reason: 'NOT_PRIMARY_ASSIGNEE' as const })),
    });
  };

  /**
   * `POST /crm/customers/:id/agent-care/switch-version` — chuyển khách sang bản đã công bố khác (mặc định: bản mới nhất) của workflow đang dùng.
   * Chuyển = đóng tiến độ cũ `REPLACED`, mở mới ở nút bắt đầu (spec 03 §3.3); tiến độ cũ giữ để tra cứu.
   */
  const switchCustomerWorkflowVersion = (customerId: string, version?: number): ApiResult<CustomerWorkflowView> => {
    const loaded = loadCustomer(customerId);
    if (!loaded.ok) return loaded;
    if (!isPrimaryOf(loaded.data)) return fail(403, 'AGENT_CARE_NOT_PRIMARY', AGENT_CARE_NOT_PRIMARY_MESSAGE);
    const care = loaded.data.agentCare;
    if (care.workflowId === null) return fail(409, 'WORKFLOW_REQUIRED', 'Khách chưa được gán workflow.');
    const workflow = findOwnedWorkflow(getState(), getActor(), care.workflowId);
    if (!workflow) return fail(404, 'WORKFLOW_NOT_FOUND', WORKFLOW_NOT_FOUND_MESSAGE);
    const target = getState().workflowVersions.find(
      (item) => item.workflowId === workflow.id && item.status === 'PUBLISHED' && item.version === (version ?? workflow.currentVersion),
    );
    if (!target) return fail(404, 'WORKFLOW_VERSION_NOT_FOUND', 'Không có bản đã công bố này.');
    if (target.version === care.version) return viewOf(customerId);
    const at = now().toISOString();
    commitAgentCare(customerId, {
      next: { ...care, version: target.version },
      progress: care.enabled ? { reason: 'REPLACED', at, open: openProgress(customerId, workflow.id, target, at) } : undefined,
    });
    return viewOf(customerId);
  };

  // ------------------------------------------------------------------ Đi tiếp bước (giả lập agent / nhân viên)

  /**
   * Ghi 1 lần đi qua nút (giả lập hành động của agent qua token của chủ workflow): chỉ CHỦ workflow gọi được (người khác 403).
   * Gửi bởi agent -> thêm dòng nhật ký `AGENT_NOTICE` (không tính là liên hệ); chỉ nhắc -> thông báo `WORKFLOW_NOTICE` cho người chăm chính.
   * `APPOINTMENT` chỉ ghi vết trong tiến độ: prototype KHÔNG tạo lịch hẹn thật (lịch hẹn thật thuộc luồng nhật ký/lịch hẹn của app).
   */
  const advanceCustomerWorkflow = (input: AdvanceProgressInput): ApiResult<CustomerWorkflowView> => {
    const loaded = loadCustomer(input.customerId);
    if (!loaded.ok) return loaded;
    const state = getState();
    const progress = findRunningProgress(state, input.customerId);
    if (!progress) return fail(409, 'WORKFLOW_NOT_RUNNING', 'Khách chưa chạy workflow nào.');
    const workflow = state.workflows.find((item) => item.id === progress.workflowId);
    if (!workflow || workflow.ownerId !== getActor().userId) return fail(403, 'WORKFLOW_NOT_OWNER', 'Chỉ chủ workflow mới ghi nhận bước đi tiếp.');
    const version = state.workflowVersions.find((item) => item.workflowId === progress.workflowId && item.version === progress.version);
    if (!version) return fail(404, 'WORKFLOW_NOT_FOUND', WORKFLOW_NOT_FOUND_MESSAGE);

    const at = now().toISOString();
    const result = advance(version, progress, input, at);
    if (!result.ok) {
      return result.reason === 'NODE_NOT_FOUND'
        ? fail(400, 'WORKFLOW_NODE_NOT_FOUND', 'Nút đích không có trong workflow.')
        : fail(409, 'WORKFLOW_EDGE_NOT_FOUND', 'Từ nút hiện tại không đi được tới nút này (hoặc mã điều kiện không khớp).');
    }
    const entry = result.progress.visited[result.progress.visited.length - 1];
    let careLogId: string | undefined;
    if (input.delivery === 'SENT_BY_AGENT') {
      careLogId = generateId('LOG');
      dispatch({
        type: 'careLogs/add',
        careLog: {
          id: careLogId,
          customerId: input.customerId,
          authorId: getActor().userId,
          authorName: nameOf(getActor().userId),
          occurredAt: at,
          content: input.text,
          contactChannel: 'ZALO',
          contactResultId: null,
          nextAction: null,
          source: 'AGENT_NOTICE',
          workflowRef: { workflowId: progress.workflowId, version: progress.version, nodeCode: input.toNode },
          createdAt: at,
        },
        meta: { actorId: getActor().userId, now: at, changeLogId: generateId('CHG'), source: 'WEB' },
      });
    }
    dispatch({ type: 'workflowProgress/advance', progressId: progress.id, currentNode: input.toNode, entry: careLogId ? { ...entry, careLogId } : entry });
    if (input.delivery === 'NOTIFIED') {
      const primaryId = getPrimaryUserId(loaded.data.careTeam);
      if (primaryId) {
        notify(primaryId, {
          type: 'WORKFLOW_NOTICE',
          title: 'Đến lượt chăm theo workflow',
          body: `${loaded.data.fullName}: ${input.text}`,
          customerId: input.customerId,
          deepLink: `/crm/customers/${input.customerId}`,
        });
      }
    }
    return viewOf(input.customerId);
  };

  return {
    uploadWorkflow,
    uploadWorkflowVersion,
    publishWorkflow,
    archiveWorkflow,
    setCustomerAgentCare,
    bulkSetAgentCare,
    bulkAssignWorkflow,
    switchCustomerWorkflowVersion,
    advanceCustomerWorkflow,
  };
};

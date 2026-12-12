/**
 * Kho dữ liệu + API mock của workflow chăm sóc: upload/công bố, quyền riêng tư theo chủ, theo dõi trên khách (chỉ người chăm chính),
 * đổi người chăm chính, hàng loạt, và nhật ký AGENT_NOTICE không tính là liên hệ.
 */
import { describe, expect, it } from 'vitest';
import { createHarness, type CrmHarness } from '../../../test/crmHarness';
import { listCustomers } from './queries';
import type { ApiResult } from './types';
import { getCustomerWorkflow, getWorkflowDetail, getWorkflowVersion, listWorkflows } from './workflowQueries';

const dataOf = <T>(result: ApiResult<T>): T => {
  if (!result.ok) throw new Error(`Kỳ vọng thành công nhưng lỗi ${result.error.errorCode}`);
  return result.data;
};
const errorOf = <T>(result: ApiResult<T>) => {
  if (result.ok) throw new Error('Kỳ vọng lỗi nhưng thành công');
  return result.error;
};

/** Workflow nhỏ có vòng lặp (N02 -> N02: "chưa nghe máy" quay lại). */
const MINI = (name = 'Mini') =>
  JSON.stringify({
    schemaVersion: 1,
    name,
    startNode: 'N01',
    nodes: [
      { code: 'N01', title: 'Bắt đầu', kind: 'TASK' },
      { code: 'N02', title: 'Gọi', kind: 'CALL' },
      { code: 'N03', title: 'Xong', kind: 'END' },
    ],
    edges: [
      { from: 'N01', to: 'N02', label: 'Gọi khách' },
      { from: 'N02', to: 'N02', label: 'Chưa nghe máy', condition: { text: 'Không bắt máy', afterDays: 1 } },
      { from: 'N02', to: 'N03', label: 'Nghe máy' },
    ],
  });

/** Người đang thao tác upload + công bố 1 workflow nhỏ, trả id. */
const publishMini = async (harness: CrmHarness) => {
  const uploaded = await harness.api.uploadWorkflow(MINI(), 'mini.json');
  if (!uploaded.ok) throw new Error('upload lỗi');
  dataOf(await harness.api.publishWorkflow(uploaded.preview.workflowId));
  return uploaded.preview.workflowId;
};

const newCustomer = async (harness: CrmHarness) => dataOf(await harness.api.createCustomer({ fullName: 'Khách thử workflow' })).id;

describe('upload / công bố workflow', () => {
  it('upload hợp lệ -> bản nháp v1 (status DRAFT, currentVersion 0), công bố -> ACTIVE v1', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const uploaded = await harness.api.uploadWorkflow(MINI(), 'mini.json');
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok) return;
    expect(uploaded.preview).toMatchObject({ fileName: 'mini.json', version: 1 });
    expect(uploaded.preview.sha256).toMatch(/^[0-9a-f]{64}$/);
    const draft = listWorkflows(harness.state(), harness.actor()).find((item) => item.id === uploaded.preview.workflowId);
    expect(draft).toMatchObject({ status: 'DRAFT', currentVersion: 0, draftVersion: 1, publishedVersions: [] });

    const published = dataOf(await harness.api.publishWorkflow(uploaded.preview.workflowId));
    expect(published.workflow).toMatchObject({ status: 'ACTIVE', currentVersion: 1 });
    expect(published.version).toMatchObject({ status: 'PUBLISHED', version: 1 });
    expect(errorOf(await harness.api.publishWorkflow(uploaded.preview.workflowId, 1)).errorCode).toBe('WORKFLOW_VERSION_NOT_DRAFT');
  });

  it('file sai: 415 với không phải JSON, 422 với JSON sai cấu trúc; không lưu gì', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const before = harness.state().workflows.length;
    const notJson = await harness.api.uploadWorkflow('<html></html>', 'a.html');
    expect(notJson.ok).toBe(false);
    if (!notJson.ok) expect(notJson.httpStatus).toBe(415);
    const invalid = await harness.api.uploadWorkflow(JSON.stringify({ schemaVersion: 1, name: 'x', startNode: 'zz', nodes: [], edges: [] }), 'b.json');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.httpStatus).toBe(422);
      expect(invalid.errors.length).toBeGreaterThan(0);
    }
    expect(harness.state().workflows).toHaveLength(before);
  });

  it('upload bản mới -> nháp v2; upload lại ghi đè đúng nháp; công bố -> currentVersion 2, v1 giữ nguyên', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const v1Before = getWorkflowVersion(harness.state(), harness.actor(), workflowId, 1);
    const second = await harness.api.uploadWorkflowVersion(workflowId, MINI('Mini v2'), 'mini2.json');
    expect(second.ok && second.preview.version).toBe(2);
    const again = await harness.api.uploadWorkflowVersion(workflowId, MINI('Mini v2 sửa'), 'mini2b.json');
    expect(again.ok && again.preview.version).toBe(2);
    expect(harness.state().workflowVersions.filter((item) => item.workflowId === workflowId)).toHaveLength(2);
    dataOf(await harness.api.publishWorkflow(workflowId));
    const detail = dataOf(getWorkflowDetail(harness.state(), harness.actor(), workflowId));
    expect(detail.workflow.currentVersion).toBe(2);
    expect(detail.versions.map((item) => [item.version, item.status])).toEqual([[1, 'PUBLISHED'], [2, 'PUBLISHED']]);
    expect(getWorkflowVersion(harness.state(), harness.actor(), workflowId, 1)).toEqual(v1Before);
  });

  it('lưu trữ: không gán cho khách mới được; gọi lại vẫn thành công', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    expect(dataOf(await harness.api.archiveWorkflow(workflowId)).status).toBe('ARCHIVED');
    expect(dataOf(await harness.api.archiveWorkflow(workflowId)).status).toBe('ARCHIVED');
    const customerId = await newCustomer(harness);
    expect(errorOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true })).errorCode).toBe('WORKFLOW_ARCHIVED');
  });
});

describe('workflow riêng tư theo chủ', () => {
  it('người khác (kể cả Quản trị) nhận 404 khi xem/upload bản/công bố/lưu trữ; danh sách chỉ có của mình', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    ['admin', 'hanh', 'tuan'].forEach((userId) => {
      harness.actAs(userId);
      expect(errorOf(getWorkflowDetail(harness.state(), harness.actor(), workflowId)).statusCode).toBe(404);
      expect(errorOf(getWorkflowVersion(harness.state(), harness.actor(), workflowId, 1)).statusCode).toBe(404);
      expect(listWorkflows(harness.state(), harness.actor()).some((item) => item.id === workflowId)).toBe(false);
    });
    harness.actAs('admin');
    const upload = await harness.api.uploadWorkflowVersion(workflowId, MINI(), 'x.json');
    expect(upload.ok === false && upload.httpStatus).toBe(404);
    expect(errorOf(await harness.api.publishWorkflow(workflowId)).statusCode).toBe(404);
    expect(errorOf(await harness.api.archiveWorkflow(workflowId)).statusCode).toBe(404);
  });
});

describe('theo dõi trên khách (agentCare)', () => {
  it('chỉ người chăm chính: Quản trị/Quản lý/nhân viên khác -> 403 AGENT_CARE_NOT_PRIMARY', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const customerId = await newCustomer(harness);
    for (const userId of ['admin', 'hanh']) {
      harness.actAs(userId);
      const error = errorOf(await harness.api.setCustomerAgentCare(customerId, { enabled: true }));
      expect(error).toMatchObject({ statusCode: 403, errorCode: 'AGENT_CARE_NOT_PRIMARY' });
    }
  });

  it('bật khi chưa có workflow -> 409; chọn workflow + bật -> RUNNING ở nút bắt đầu, chế độ NOTIFY dù bật tự gửi', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    expect(errorOf(await harness.api.setCustomerAgentCare(customerId, { enabled: true })).errorCode).toBe('WORKFLOW_REQUIRED');

    const view = dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true, autoSend: true }));
    expect(view.state.kind).toBe('RUNNING');
    expect(view.progress).toMatchObject({ currentNode: 'N01', version: 1, endedAt: null });
    expect(view.nextNodes.map((item) => item.node.code)).toEqual(['N02']);
    expect(view.effectiveMode).toBe('NOTIFY');
    expect(view.agentCare.autoSend).toBe(true);
    expect(view).toMatchObject({ canEdit: true, canAct: true, hasNewerVersion: false });
  });

  it('tắt -> đóng tiến độ DISABLED, giữ workflow đã chọn, tắt tự gửi; không đổi version hồ sơ', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    const versionBefore = harness.state().customers.find((item) => item.id === customerId)?.version;
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true, autoSend: true }));
    const view = dataOf(await harness.api.setCustomerAgentCare(customerId, { enabled: false }));
    expect(view.state.kind).toBe('OFF');
    expect(view.agentCare).toEqual({ enabled: false, workflowId, version: 1, autoSend: false });
    expect(view.closedProgress[0]).toMatchObject({ endedReason: 'DISABLED' });
    expect(harness.state().workflowProgress.filter((item) => item.customerId === customerId && item.endedAt === null)).toHaveLength(0);
    expect(harness.state().customers.find((item) => item.id === customerId)?.version).toBe(versionBefore);
  });

  it('bản mới công bố -> hasNewerVersion; chuyển bản đóng tiến độ cũ REPLACED và mở mới ở nút đầu', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true }));
    dataOf(await harness.api.advanceCustomerWorkflow({ customerId, toNode: 'N02', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'Gọi khách nhé' }));
    await harness.api.uploadWorkflowVersion(workflowId, MINI('v2'), 'v2.json');
    dataOf(await harness.api.publishWorkflow(workflowId));

    const before = dataOf(getCustomerWorkflow(harness.state(), harness.actor(), customerId));
    expect(before).toMatchObject({ hasNewerVersion: true, latestVersion: 2 });
    expect(before.progress?.currentNode).toBe('N02');

    const after = dataOf(await harness.api.switchCustomerWorkflowVersion(customerId));
    expect(after.agentCare.version).toBe(2);
    expect(after.progress).toMatchObject({ version: 2, currentNode: 'N01' });
    expect(after.hasNewerVersion).toBe(false);
    expect(after.closedProgress[0]).toMatchObject({ version: 1, currentNode: 'N02', endedReason: 'REPLACED' });
  });

  it('đổi người chăm chính: tắt theo dõi + tắt tự gửi + bỏ gắn workflow + đóng tiến độ PRIMARY_CHANGED', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true, autoSend: true }));
    const customer = harness.state().customers.find((item) => item.id === customerId);
    const careTeam = [
      { userId: 'tuan', role: 'PRIMARY' as const, addedAt: '2026-11-11T05:00:00.000Z', addedBy: 'thao' },
      { userId: 'thao', role: 'MEMBER' as const, addedAt: '2026-11-11T05:00:00.000Z', addedBy: 'thao' },
    ];
    expect(customer).toBeDefined();
    harness.store.getState().dispatch({
      type: 'customers/update',
      customerId,
      patch: { careTeam },
      action: 'PRIMARY_CHANGED',
      meta: { actorId: 'hanh', now: '2026-11-12T01:00:00.000Z', changeLogId: 'CHG-T', source: 'WEB' },
    });
    const after = harness.state().customers.find((item) => item.id === customerId);
    expect(after?.agentCare).toEqual({ enabled: false, workflowId: null, version: null, autoSend: false });
    expect(harness.state().workflowProgress.find((item) => item.customerId === customerId)).toMatchObject({ endedReason: 'PRIMARY_CHANGED' });
    expect(harness.state().workflowProgress.filter((item) => item.customerId === customerId && item.endedAt === null)).toHaveLength(0);
  });

  it('bộ lọc agentCare: true chỉ khách đang theo dõi, false loại họ', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true }));
    const watching = listCustomers(harness.state(), harness.actor(), { agentCare: true, limit: 100 }).data.map((item) => item.id);
    const notWatching = listCustomers(harness.state(), harness.actor(), { agentCare: false, limit: 100 }).data.map((item) => item.id);
    expect(watching).toContain(customerId);
    expect(notWatching).not.toContain(customerId);
  });
});

describe('thao tác hàng loạt', () => {
  it('bulkAssignWorkflow: gán + bật cho khách mình chăm chính; khách người khác bỏ qua NOT_PRIMARY_ASSIGNEE', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const mine = await newCustomer(harness);
    harness.actAs('tuan');
    const others = await newCustomer(harness);
    harness.actAs('thao');
    const report = dataOf(await harness.api.bulkAssignWorkflow([mine, others], workflowId));
    expect(report.succeeded).toEqual([mine]);
    expect(report.skipped).toEqual([{ customerId: others, reason: 'NOT_PRIMARY_ASSIGNEE' }]);
    expect(harness.state().customers.find((item) => item.id === mine)?.agentCare).toMatchObject({ enabled: true, workflowId });
  });

  it('bulkSetAgentCare: bật cho khách chưa có workflow -> NO_WORKFLOW; tắt khách đang chạy -> thành công', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const running = await newCustomer(harness);
    const empty = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(running, { workflowId, enabled: true }));
    const enable = dataOf(await harness.api.bulkSetAgentCare([empty], { enabled: true }));
    expect(enable.skipped).toEqual([{ customerId: empty, reason: 'NO_WORKFLOW' }]);
    const disable = dataOf(await harness.api.bulkSetAgentCare([running], { enabled: false }));
    expect(disable.succeeded).toEqual([running]);
  });

  it('quá 200 khách -> 400', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const ids = Array.from({ length: 201 }, (_, index) => `C-${index}`);
    expect(errorOf(await harness.api.bulkSetAgentCare(ids, { enabled: false })).statusCode).toBe(400);
  });
});

describe('đi tiếp bước + nhật ký AGENT_NOTICE', () => {
  it('SENT_BY_AGENT tạo nhật ký AGENT_NOTICE có workflowRef, KHÔNG đổi lastCareLogAt/version khách', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true }));
    const before = harness.state().customers.find((item) => item.id === customerId);
    dataOf(await harness.api.advanceCustomerWorkflow({ customerId, toNode: 'N02', kind: 'CARE_MESSAGE', delivery: 'SENT_BY_AGENT', text: 'Chào anh, em gửi tài liệu', tokenName: 'Agent Zalo' }));
    const after = harness.state().customers.find((item) => item.id === customerId);
    expect(after?.lastCareLogAt).toBe(before?.lastCareLogAt);
    expect(after?.version).toBe(before?.version);
    const log = harness.state().careLogs.find((item) => item.customerId === customerId);
    expect(log).toMatchObject({ source: 'AGENT_NOTICE', workflowRef: { workflowId, version: 1, nodeCode: 'N02' } });
    const entry = harness.state().workflowProgress.find((item) => item.customerId === customerId)?.visited.at(-1);
    expect(entry).toMatchObject({ nodeCode: 'N02', delivery: 'SENT_BY_AGENT', careLogId: log?.id });
  });

  it('nhật ký AGENT_NOTICE không sửa/xóa được; không có cạnh -> 409; người không phải chủ -> 403', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true }));
    dataOf(await harness.api.advanceCustomerWorkflow({ customerId, toNode: 'N02', kind: 'CARE_MESSAGE', delivery: 'SENT_BY_AGENT', text: 'x' }));
    const logId = harness.state().careLogs.find((item) => item.customerId === customerId)?.id ?? '';
    expect(errorOf(await harness.api.deleteCareLog(customerId, logId)).statusCode).toBe(403);
    expect(errorOf(await harness.api.advanceCustomerWorkflow({ customerId, toNode: 'N01', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'x' })).errorCode).toBe('WORKFLOW_EDGE_NOT_FOUND');
    harness.actAs('admin');
    expect(errorOf(await harness.api.advanceCustomerWorkflow({ customerId, toNode: 'N03', kind: 'REMINDER', delivery: 'NOTIFIED', text: 'x' })).errorCode).toBe('WORKFLOW_NOT_OWNER');
  });

  it('người xem khách (không phải chủ) đọc được useCustomerWorkflow nhưng canEdit/canAct = false', async () => {
    const harness = createHarness({ actAs: 'thao' });
    const workflowId = await publishMini(harness);
    const customerId = await newCustomer(harness);
    dataOf(await harness.api.setCustomerAgentCare(customerId, { workflowId, enabled: true }));
    harness.actAs('admin');
    const view = dataOf(getCustomerWorkflow(harness.state(), harness.actor(), customerId));
    expect(view).toMatchObject({ canEdit: false, canAct: false, state: { kind: 'RUNNING' } });
    expect(view.readOnlyReason).toContain('người chăm sóc chính');
  });
});

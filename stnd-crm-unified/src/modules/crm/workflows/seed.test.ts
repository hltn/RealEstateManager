/** Dữ liệu mẫu workflow: dựng được (mọi cạnh hợp lệ), nhất quán với khách/nhật ký, đủ các tình huống cho các màn. */
import { describe, expect, it } from 'vitest';
import { getCustomerWorkflow } from '@crm/api/workflowQueries';
import { createHarness } from '../../../test/crmHarness';
import { WORKFLOW_SEED_CUSTOMER_NAMES } from '@crm/data/mockData';
import { isContactLog } from '@crm/lib/careLogs';
import { isCrmDataState } from '@crm/store/crmStorage';
import { progressPercent } from './engine';
import { SEED_WORKFLOW_CUSTOMER_IDS as C, SEED_WORKFLOW_IDS } from './seed';

describe('seed workflow chăm sóc', () => {
  const state = () => createHarness({ actAs: 'thao' }).state();

  it('state hợp lệ; Simona có v1 + v2 công bố, một bản nháp, một workflow của Tuấn', () => {
    const data = state();
    expect(isCrmDataState(data)).toBe(true);
    const simona = data.workflows.find((workflow) => workflow.id === SEED_WORKFLOW_IDS.simona);
    expect(simona).toMatchObject({ ownerId: 'thao', status: 'ACTIVE', currentVersion: 2 });
    const versionsOf = (id: string) => data.workflowVersions.filter((version) => version.workflowId === id);
    expect(versionsOf(SEED_WORKFLOW_IDS.simona).map((version) => [version.version, version.status])).toEqual([[1, 'PUBLISHED'], [2, 'PUBLISHED']]);
    const [v1, v2] = versionsOf(SEED_WORKFLOW_IDS.simona);
    expect(v1.nodes.length).toBeLessThan(v2.nodes.length);
    expect(v1.nodes.some((node) => node.code.startsWith('th3'))).toBe(false);
    expect(data.workflows.find((workflow) => workflow.id === SEED_WORKFLOW_IDS.draft)).toMatchObject({ status: 'DRAFT', currentVersion: 0 });
    expect(versionsOf(SEED_WORKFLOW_IDS.draft)[0].status).toBe('DRAFT');
    expect(data.workflows.find((workflow) => workflow.id === SEED_WORKFLOW_IDS.tuan)?.ownerId).toBe('tuan');
  });

  it('mỗi khách có tối đa một tiến độ đang chạy và cấu hình agentCare khớp tiến độ', () => {
    const data = state();
    data.customers.forEach((customer) => {
      const running = data.workflowProgress.filter((item) => item.customerId === customer.id && item.endedAt === null);
      expect(running.length).toBeLessThanOrEqual(1);
      if (customer.agentCare.enabled) {
        expect(running).toHaveLength(1);
        expect(running[0]).toMatchObject({ workflowId: customer.agentCare.workflowId, version: customer.agentCare.version });
      }
    });
  });

  it('đủ tình huống: chưa theo dõi, đang chạy v1 khi có v2, đóng REPLACED/DISABLED, tới mục tiêu', () => {
    const data = state();
    const customer = (id: string) => data.customers.find((item) => item.id === id);
    const progressOf = (id: string) => data.workflowProgress.filter((item) => item.customerId === id);
    expect(customer(C.notWatched)?.agentCare.enabled).toBe(false);
    expect(progressOf(C.notWatched)).toHaveLength(0);
    expect(progressOf(C.runningOldVersion).find((item) => item.endedAt === null)?.version).toBe(1);
    expect(progressOf(C.replaced).map((item) => [item.version, item.endedReason])).toEqual(expect.arrayContaining([[1, 'REPLACED'], [2, null]]));
    expect(progressOf(C.disabled)[0].endedReason).toBe('DISABLED');
    expect(customer(C.disabled)?.agentCare).toMatchObject({ enabled: false, workflowId: SEED_WORKFLOW_IDS.simona });
    const meeting = progressOf(C.atMeeting)[0];
    expect(meeting.currentNode).toBe('G2');
    expect(meeting.visited.at(-1)?.kind).toBe('APPOINTMENT');
    const finished = progressOf(C.finished)[0];
    const v2 = data.workflowVersions.find((version) => version.workflowId === SEED_WORKFLOW_IDS.simona && version.version === 2);
    expect(v2 && progressPercent(v2, finished)).toBe(100);
  });

  it('nhật ký AGENT_NOTICE khớp bước agent gửi, không tính là lần liên hệ', () => {
    const data = state();
    const notices = data.careLogs.filter((log) => log.source === 'AGENT_NOTICE');
    expect(notices.length).toBeGreaterThan(5);
    notices.forEach((log) => {
      expect(log.workflowRef).toBeDefined();
      expect(isContactLog(log)).toBe(false);
      const entry = data.workflowProgress.flatMap((item) => item.visited).find((visited) => visited.careLogId === log.id);
      expect(entry).toMatchObject({ nodeCode: log.workflowRef?.nodeCode, delivery: 'SENT_BY_AGENT' });
    });
    // Khách chỉ có nhật ký agent thì chưa có lần chăm sóc thật.
    expect(data.customers.find((item) => item.id === C.early)?.lastCareLogAt).toBeNull();
  });

  it('thông báo WORKFLOW_NOTICE nhắc đúng tên khách; Hạnh thấy khách của Thảo ở chế độ chỉ đọc', () => {
    const data = state();
    data.notifications
      .filter((item) => item.type === 'WORKFLOW_NOTICE')
      .forEach((item) => expect(item.body.startsWith(WORKFLOW_SEED_CUSTOMER_NAMES[item.customerId as string])).toBe(true));
    const hanh = createHarness({ actAs: 'hanh' });
    const result = getCustomerWorkflow(hanh.state(), hanh.actor(), C.viewedByManager);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ canEdit: false, canAct: false, state: { kind: 'RUNNING' } });
    expect(result.data.readOnlyReason).toBeTruthy();
  });
});

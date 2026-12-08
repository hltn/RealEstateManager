import { beforeEach, describe, expect, it } from 'vitest';
import { createSeedDataState } from './crmStore';
import { markWorkflowSeedCurrent, refreshWorkflowSeed, syncWorkflowSeed, WORKFLOW_SEED_REV_KEY, workflowSeedFingerprint } from './workflowSeedRefresh';

const NOW = new Date('2026-12-08T03:00:00Z');

describe('làm mới dữ liệu mẫu workflow', () => {
  beforeEach(() => window.localStorage.clear());

  it('dấu vân tay ổn định giữa hai lần tính', () => {
    expect(workflowSeedFingerprint()).toBe(workflowSeedFingerprint());
  });

  it('chưa có dấu vân tay (dữ liệu cũ): thay mã nút cũ bằng bộ mẫu mới, giữ workflow người dùng tự tải lên', () => {
    const fresh = createSeedDataState(NOW);
    const stale = {
      ...fresh,
      workflowVersions: fresh.workflowVersions.map((version) => ({ ...version, nodes: version.nodes.map((node) => ({ ...node, code: `cu-${node.code}` })) })),
      workflows: [...fresh.workflows, { ...fresh.workflows[0], id: 'WFL-USER', name: 'Của người dùng' }],
    };
    const result = syncWorkflowSeed(stale, NOW);
    expect(result.workflowVersions.every((version) => version.nodes.every((node) => !node.code.startsWith('cu-')))).toBe(true);
    expect(result.workflows.some((workflow) => workflow.id === 'WFL-USER')).toBe(true);
    expect(result.workflows.filter((workflow) => workflow.id === 'WFL-001')).toHaveLength(1);
    expect(window.localStorage.getItem(WORKFLOW_SEED_REV_KEY)).toBe(workflowSeedFingerprint());
  });

  it('dấu vân tay đã khớp: trả nguyên dữ liệu, không làm mới', () => {
    const data = createSeedDataState(NOW);
    markWorkflowSeedCurrent();
    expect(syncWorkflowSeed(data, NOW)).toBe(data);
  });

  it('không nhân đôi nhật ký/thông báo mẫu khi làm mới hai lần và giữ nhật ký không thuộc mẫu', () => {
    const data = createSeedDataState(NOW);
    const once = refreshWorkflowSeed(data, NOW);
    const twice = refreshWorkflowSeed(once, NOW);
    expect(twice.careLogs).toHaveLength(data.careLogs.length);
    expect(twice.notifications).toHaveLength(data.notifications.length);
    expect(twice.customers).toHaveLength(data.customers.length);
  });
});

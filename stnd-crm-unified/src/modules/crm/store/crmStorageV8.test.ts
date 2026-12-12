/** Nâng cấp dữ liệu localStorage v7 -> v8 (workflow chăm sóc): không mất dữ liệu, điền mặc định, giữ bản gốc. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createSeedDataState } from './crmStore';
import { CRM_BACKUP_KEY_PREFIX, CRM_SCHEMA_VERSION, CRM_STORAGE_KEY, isCrmDataState, loadCrmData } from './crmStorage';

const NOW = new Date('2026-11-11T05:00:00Z');

/** Dữ liệu v7: khách chưa có `agentCare`, store chưa có 3 mảng workflow. */
const buildV7Payload = () => {
  const data = createSeedDataState(NOW);
  const { workflows: _w, workflowVersions: _v, workflowProgress: _p, ...rest } = data;
  const customers = data.customers.map(({ agentCare: _removed, ...customer }) => customer);
  return { schemaVersion: 7, data: { ...rest, customers } };
};

describe('loadCrmData: nâng cấp v7 -> v8', () => {
  beforeEach(() => localStorage.clear());

  it('nâng cấp thay vì xóa: khách có agentCare tắt, 3 mảng workflow rỗng, lưu lại v8, giữ bản v7 ở khóa backup', () => {
    const payload = buildV7Payload();
    const raw = JSON.stringify(payload);
    localStorage.setItem(CRM_STORAGE_KEY, raw);
    const loaded = loadCrmData();
    expect(loaded).not.toBeNull();
    expect(loaded?.customers).toHaveLength(payload.data.customers.length);
    expect(loaded?.customers.every((customer) => customer.agentCare.enabled === false && customer.agentCare.workflowId === null)).toBe(true);
    expect(loaded?.workflows).toEqual([]);
    expect(loaded?.workflowVersions).toEqual([]);
    expect(loaded?.workflowProgress).toEqual([]);
    expect(JSON.parse(localStorage.getItem(CRM_STORAGE_KEY) as string).schemaVersion).toBe(CRM_SCHEMA_VERSION);
    expect(localStorage.getItem(`${CRM_BACKUP_KEY_PREFIX}7`)).toBe(raw);
  });

  it('seed hiện tại hợp lệ; agentCare sai kiểu bị từ chối', () => {
    const data = createSeedDataState(NOW);
    expect(isCrmDataState(data)).toBe(true);
    const [first, ...rest] = data.customers;
    expect(isCrmDataState({ ...data, customers: [{ ...first, agentCare: { enabled: 'yes' } }, ...rest] })).toBe(false);
  });
});

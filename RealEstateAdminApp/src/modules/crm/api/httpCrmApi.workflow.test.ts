/** Ghi workflow qua `createHttpCrmApi`: gọi đúng lớp API, luôn làm mới dữ liệu CRM, báo cáo hàng loạt theo từng khách; cộng ánh xạ agentCare/thông báo. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
const put = vi.fn();
vi.mock('./http/crmHttp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./http/crmHttp')>()),
  crmHttp: { raw: vi.fn(), get: vi.fn(), list: vi.fn(), post: (...args: unknown[]) => post(...args), put: (...args: unknown[]) => put(...args), patch: vi.fn(), del: vi.fn() },
}));

import { DEFAULT_AGENT_CARE } from '@crm/workflows/types';
import { CrmApiException } from './http/crmErrors';
import { buildCustomerFilterParams } from './http/customerQuery';
import { toCustomerListItem } from './http/customerMappers';
import type { CustomerListItemDto } from './http/dto';
import { toNotification } from './http/schedulingApi';
import { createHttpCrmApi } from './httpCrmApi';

const invalidate = vi.fn();
const setup = () => createHttpCrmApi({ invalidate, getPersonaFields: () => new Map() });

beforeEach(() => {
  post.mockReset();
  put.mockReset();
  invalidate.mockReset();
});

describe('bulkAssignWorkflow / bulkSetAgentCare', () => {
  it('gửi đúng thao tác, trả báo cáo theo từng khách và làm mới dữ liệu', async () => {
    post.mockResolvedValue({ succeeded: ['c1'], failed: [{ customerId: 'c2', errorCode: 'NOT_PRIMARY_ASSIGNEE' }] });
    const result = await setup().bulkAssignWorkflow(['c1', 'c2'], 'w1');
    expect(post).toHaveBeenCalledWith('/crm/customer-bulk-operations', { type: 'ASSIGN_WORKFLOW', customerIds: ['c1', 'c2'], payload: { workflowId: 'w1' } }, { isIdempotent: true });
    expect(result).toEqual({ ok: true, data: { succeeded: ['c1'], skipped: [{ customerId: 'c2', reason: 'NOT_PRIMARY_ASSIGNEE' }] } });
    expect(invalidate).toHaveBeenCalled();

    post.mockResolvedValue({ succeeded: ['c1'], failed: [] });
    await setup().bulkSetAgentCare(['c1'], { enabled: false });
    expect(post).toHaveBeenLastCalledWith('/crm/customer-bulk-operations', { type: 'SET_AGENT_CARE', customerIds: ['c1'], payload: { enabled: false } }, { isIdempotent: true });
  });

  it('cả lô bị từ chối (vd quá giới hạn) -> ok:false, không có báo cáo giả', async () => {
    post.mockRejectedValue(new CrmApiException({ statusCode: 429, errorCode: 'RATE_LIMITED', message: 'Quá nhiều' }));
    const result = await setup().bulkAssignWorkflow(['c1'], 'w1');
    expect(result.ok).toBe(false);
  });
});

describe('setCustomerAgentCare', () => {
  it('PUT agent-care; khách không phải phụ trách chính -> lỗi AGENT_CARE_NOT_PRIMARY giữ nguyên mã', async () => {
    put.mockRejectedValue(new CrmApiException({ statusCode: 403, errorCode: 'AGENT_CARE_NOT_PRIMARY', message: 'Chỉ phụ trách chính' }));
    const result = await setup().setCustomerAgentCare('c1', { enabled: true });
    expect(put).toHaveBeenCalledWith('/crm/customers/c1/agent-care', { enabled: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.errorCode).toBe('AGENT_CARE_NOT_PRIMARY');
  });
});

describe('ánh xạ agentCare và thông báo', () => {
  const dto = { id: 'c1', customerCode: 'KH-1', fullName: 'An', phoneMasked: '', status: { id: 's', code: 'X', label: 'X', listGroup: 'NOT_CONTACTED', color: 'gray' }, source: null, projects: [], area: null, tags: [], progress: 0, criteriaDone: { demand: false, motivation: false, finance: false, timing: false }, primaryAssignee: null, careTeamSize: 0, nextAppointmentAt: null, lastCareLogAt: null, lastUpdatedAt: '2026-12-01T00:00:00.000Z', personaCompleteness: 0 } as unknown as CustomerListItemDto;

  it('danh sách khách: agentCare từ backend giữ nguyên, thiếu (backend cũ) -> mặc định tắt', () => {
    const on = { enabled: true, workflowId: 'w1', version: 2, autoSend: false };
    expect(toCustomerListItem({ ...dto, agentCare: on }).agentCare).toEqual(on);
    expect(toCustomerListItem(dto).agentCare).toEqual(DEFAULT_AGENT_CARE);
  });

  it('bộ lọc agentCare đi nguyên boolean (false vẫn gửi, undefined thì bỏ)', () => {
    expect(buildCustomerFilterParams({ agentCare: false })).toMatchObject({ agentCare: false });
    expect(buildCustomerFilterParams({ agentCare: true })).toMatchObject({ agentCare: true });
    expect(buildCustomerFilterParams({})).not.toHaveProperty('agentCare', expect.anything());
  });

  it('thông báo WORKFLOW_NOTICE giữ workflowNotice (scheduledAt có thể vắng); loại khác không có field', () => {
    const base = { id: 'n1', type: 'WORKFLOW_NOTICE', title: 'T', body: 'B', priority: 'NORMAL', readAt: null, createdAt: '2026-12-01T00:00:00.000Z' };
    const notice = { customerName: 'An', nodeCode: 'N38', version: 1, text: 'Nhắn khách' };
    expect(toNotification({ ...base, data: { customerId: 'c1', deepLink: '/crm/customers/c1/workflow?node=N38&version=1', workflowNotice: notice } }).workflowNotice).toEqual(notice);
    expect(toNotification({ ...base, type: 'APPOINTMENT_REMINDER', data: { deepLink: '/x' } })).not.toHaveProperty('workflowNotice');
  });
});

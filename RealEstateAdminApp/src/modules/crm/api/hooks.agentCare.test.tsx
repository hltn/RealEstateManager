/**
 * Hook theo dõi workflow: `useAgentCareMutations` (công tắc lạc quan + hoàn lại khi backend từ chối) và
 * `useBulkAgentCareActions` (đúng body gửi lên + báo cáo từng khách).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_CARE, type CustomerWorkflowView } from '@crm/workflows/types';

const fake = vi.hoisted(() => ({ putAgentCare: vi.fn(), postSwitchWorkflowVersion: vi.fn(), postBulkOperation: vi.fn() }));

vi.mock('./http/workflowApi', () => ({
  putAgentCare: (...args: unknown[]) => fake.putAgentCare(...args),
  postSwitchWorkflowVersion: (...args: unknown[]) => fake.postSwitchWorkflowVersion(...args),
}));
vi.mock('./http/careApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./http/careApi')>()),
  postBulkOperation: (...args: unknown[]) => fake.postBulkOperation(...args),
}));

import { crmKeys, useAgentCareMutations, useBulkAgentCareActions } from './hooks';

const CUSTOMER_ID = 'c1';
const viewKey = [...crmKeys.data, 'customer-workflow', CUSTOMER_ID] as const;

const watchingView = (): CustomerWorkflowView =>
  ({
    agentCare: { ...DEFAULT_AGENT_CARE, enabled: true, workflowId: 'w1', version: 1 },
    state: { kind: 'RUNNING' },
    workflow: null,
    version: null,
    progress: { currentNodeCode: 'N1' },
    nextNodes: [{ nodeCode: 'N2' }],
    effectiveMode: 'NOTIFY',
    hasNewerVersion: false,
    latestVersion: 1,
    canEdit: true,
    canAct: true,
    readOnlyReason: null,
    closedProgress: [],
  }) as unknown as CustomerWorkflowView;

let queryClient: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
const cached = () => queryClient.getQueryData<CustomerWorkflowView>(viewKey);

beforeEach(() => {
  Object.values(fake).forEach((mock) => mock.mockReset());
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  queryClient.setQueryData(viewKey, watchingView());
});

describe('useAgentCareMutations.setAgentCare', () => {
  it('tắt watch: màn đổi NGAY (tiến độ đóng) trước khi backend trả lời', async () => {
    let release: (value: unknown) => void = () => undefined;
    fake.putAgentCare.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { result } = renderHook(() => useAgentCareMutations(CUSTOMER_ID), { wrapper });
    act(() => {
      result.current.setAgentCare.mutate({ enabled: false });
    });
    await waitFor(() => expect(cached()?.agentCare.enabled).toBe(false));
    expect(cached()?.state).toEqual({ kind: 'OFF' });
    expect(cached()?.progress).toBeNull();
    expect(cached()?.nextNodes).toEqual([]);
    expect(fake.putAgentCare).toHaveBeenCalledWith(CUSTOMER_ID, { enabled: false });
    await act(async () => release({}));
  });

  it('backend từ chối (vd 403 không phải người chăm chính): hoàn lại đúng trạng thái trước đó và báo lỗi', async () => {
    fake.putAgentCare.mockRejectedValue(new Error('AGENT_CARE_NOT_PRIMARY'));
    const { result } = renderHook(() => useAgentCareMutations(CUSTOMER_ID), { wrapper });
    await act(async () => {
      await result.current.setAgentCare.mutateAsync({ enabled: false }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.setAgentCare.isError).toBe(true));
    expect(cached()?.agentCare.enabled).toBe(true);
    expect(cached()?.state).toEqual({ kind: 'RUNNING' });
    expect(cached()?.nextNodes).toHaveLength(1);
  });

  it('đổi workflow (có workflowId) KHÔNG cập nhật lạc quan: tiến độ mới do backend dựng', async () => {
    let release: (value: unknown) => void = () => undefined;
    fake.putAgentCare.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { result } = renderHook(() => useAgentCareMutations(CUSTOMER_ID), { wrapper });
    act(() => {
      result.current.setAgentCare.mutate({ enabled: true, workflowId: 'w2' });
    });
    await waitFor(() => expect(fake.putAgentCare).toHaveBeenCalledWith(CUSTOMER_ID, { enabled: true, workflowId: 'w2' }));
    expect(cached()).toEqual(watchingView());
    await act(async () => release({}));
  });
});

describe('useBulkAgentCareActions', () => {
  it('gán workflow: gửi ASSIGN_WORKFLOW và đổi failed[].errorCode thành skipped[].reason', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: ['c1'], failed: [{ customerId: 'c2', errorCode: 'NOT_PRIMARY_ASSIGNEE' }] });
    const { result } = renderHook(() => useBulkAgentCareActions(), { wrapper });
    const outcome = await result.current.assignWorkflow(['c1', 'c2'], 'w1');
    expect(fake.postBulkOperation).toHaveBeenCalledWith({ type: 'ASSIGN_WORKFLOW', customerIds: ['c1', 'c2'], workflowId: 'w1' });
    expect(outcome).toEqual({ ok: true, data: { succeeded: ['c1'], skipped: [{ customerId: 'c2', reason: 'NOT_PRIMARY_ASSIGNEE' }] } });
  });

  it('bật/tắt watch: gửi SET_AGENT_CARE kèm enabled', async () => {
    fake.postBulkOperation.mockResolvedValue({ succeeded: ['c1'], failed: [] });
    const { result } = renderHook(() => useBulkAgentCareActions(), { wrapper });
    await result.current.setAgentCare(['c1'], false);
    expect(fake.postBulkOperation).toHaveBeenCalledWith({ type: 'SET_AGENT_CARE', customerIds: ['c1'], enabled: false });
  });

  it('lỗi cả lô (vd mạng) trả ok=false chứ không ném, để hộp thoại hiện lỗi', async () => {
    fake.postBulkOperation.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useBulkAgentCareActions(), { wrapper });
    const outcome = await result.current.setAgentCare(['c1'], true);
    expect(outcome.ok).toBe(false);
  });
});

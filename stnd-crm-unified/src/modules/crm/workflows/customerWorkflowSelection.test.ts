import { describe, expect, it } from 'vitest';
import { readSelectionParams, resolveShownProgress } from './customerWorkflowSelection';
import type { CareWorkflowVersion, CustomerWorkflowProgress, CustomerWorkflowView } from './types';

const version = (n: number) => ({ workflowId: 'WF-1', version: n }) as unknown as CareWorkflowVersion;
const progress = (id: string, n: number, endedAt: string | null): CustomerWorkflowProgress =>
  ({ id, customerId: 'C', workflowId: 'WF-1', version: n, endedAt, endedReason: endedAt ? 'REPLACED' : null }) as unknown as CustomerWorkflowProgress;

const VERSIONS = [version(1), version(2)];
const running = progress('P-2', 2, null);
const closedV1 = progress('P-1', 1, '2026-12-01');
const view = (overrides: Partial<CustomerWorkflowView> = {}) => ({ progress: running, version: version(2), closedProgress: [closedV1], ...overrides }) as unknown as CustomerWorkflowView;

describe('readSelectionParams', () => {
  it('đọc p và v; v không phải số nguyên dương thì bỏ qua', () => {
    expect(readSelectionParams(new URLSearchParams('p=P-1&version=2'))).toEqual({ progressId: 'P-1', version: 2 });
    expect(readSelectionParams(new URLSearchParams('version=abc'))).toEqual({ progressId: null, version: null });
    expect(readSelectionParams(new URLSearchParams('version=-1'))).toEqual({ progressId: null, version: null });
  });
});

describe('resolveShownProgress', () => {
  it('không tham số: tiến độ đang chạy', () => {
    expect(resolveShownProgress(view(), VERSIONS, { progressId: null, version: null })?.progress.id).toBe('P-2');
  });

  it('?p= khớp tiến độ đã đóng thì chọn nó và đánh dấu không còn chạy', () => {
    const shown = resolveShownProgress(view(), VERSIONS, { progressId: 'P-1', version: null });
    expect(shown?.progress.id).toBe('P-1');
    expect(shown?.isRunning).toBe(false);
  });

  it('?version=1 (link từ nhật ký cũ): dẫn tới tiến độ của bản v1 dù khách đã chạy v2', () => {
    expect(resolveShownProgress(view(), VERSIONS, { progressId: null, version: 1 })?.progress.id).toBe('P-1');
  });

  it('?version= không khớp tiến độ nào: về tiến độ đang chạy', () => {
    expect(resolveShownProgress(view(), VERSIONS, { progressId: null, version: 9 })?.progress.id).toBe('P-2');
  });

  it('khách không chạy gì: không chọn gì (màn hiện hướng dẫn bật theo dõi)', () => {
    expect(resolveShownProgress(view({ progress: null, version: null }), VERSIONS, { progressId: null, version: null })).toBeNull();
  });
});

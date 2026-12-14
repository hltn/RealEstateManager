import { describe, expect, it } from 'vitest';
import { readSelectionParams, resolveShownProgress } from './customerWorkflowSelection';
import type { CareWorkflowVersion, CustomerWorkflowProgress, CustomerWorkflowView } from './types';

const version = (n: number) => ({ workflowId: 'WF-1', version: n }) as unknown as CareWorkflowVersion;
const progress = (id: string, n: number, endedAt: string | null): CustomerWorkflowProgress =>
  ({ id, customerId: 'C', workflowId: 'WF-1', version: n, endedAt, endedReason: endedAt ? 'REPLACED' : null }) as unknown as CustomerWorkflowProgress;

const running = progress('P-2', 2, null);
const closedV1 = progress('P-1', 1, '2026-12-01');
const closedV2 = progress('P-3', 2, '2026-11-01');
const view = (overrides: Partial<CustomerWorkflowView> = {}) => ({ progress: running, version: version(2), closedProgress: [closedV1], ...overrides }) as unknown as CustomerWorkflowView;

describe('readSelectionParams', () => {
  it('đọc p và version; version không phải số nguyên dương thì bỏ qua', () => {
    expect(readSelectionParams(new URLSearchParams('p=P-1&version=2'))).toEqual({ progressId: 'P-1', version: 2 });
    expect(readSelectionParams(new URLSearchParams('version=abc'))).toEqual({ progressId: null, version: null });
    expect(readSelectionParams(new URLSearchParams('version=-1'))).toEqual({ progressId: null, version: null });
  });

  it('không đọc tham số "v" của prototype (deep link backend dùng "version")', () => {
    expect(readSelectionParams(new URLSearchParams('v=2'))).toEqual({ progressId: null, version: null });
  });
});

describe('resolveShownProgress', () => {
  it('không tham số: tiến độ đang chạy kèm đồ thị của bản đang gắn', () => {
    const shown = resolveShownProgress(view(), { progressId: null, version: null });
    expect(shown?.progress.id).toBe('P-2');
    expect(shown?.isRunning).toBe(true);
    expect(shown?.version?.version).toBe(2);
  });

  it('?p= khớp tiến độ đã đóng của bản khác: chọn nó, đánh dấu không chạy, không có đồ thị để vẽ', () => {
    const shown = resolveShownProgress(view(), { progressId: 'P-1', version: null });
    expect(shown?.progress.id).toBe('P-1');
    expect(shown?.isRunning).toBe(false);
    expect(shown?.version).toBeNull();
  });

  it('tiến độ đã đóng cùng bản với bản đang gắn thì vẽ được', () => {
    expect(resolveShownProgress(view({ closedProgress: [closedV2] }), { progressId: 'P-3', version: null })?.version?.version).toBe(2);
  });

  it('?version=1 (link từ nhật ký cũ): dẫn tới tiến độ của bản v1 dù khách đã chạy v2', () => {
    expect(resolveShownProgress(view(), { progressId: null, version: 1 })?.progress.id).toBe('P-1');
  });

  it('?version= không khớp tiến độ nào: về tiến độ đang chạy', () => {
    expect(resolveShownProgress(view(), { progressId: null, version: 9 })?.progress.id).toBe('P-2');
  });

  it('khách không chạy gì: không chọn gì (màn hiện hướng dẫn bật theo dõi)', () => {
    expect(resolveShownProgress(view({ progress: null, version: null }), { progressId: null, version: null })).toBeNull();
  });
});

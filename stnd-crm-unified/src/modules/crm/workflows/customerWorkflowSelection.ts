/**
 * Chọn tiến độ nào của khách để vẽ trên màn `/crm/customers/:id/workflow` (hàm thuần, dễ test).
 *
 * Màn này mở được từ nhiều chỗ: nút "Mở sơ đồ" (không tham số), link ở nhật ký/thông báo (`?node=&version=`), và danh sách tiến độ đã đóng (`?p=`).
 * Ứng viên = tiến độ đang chạy + các tiến độ đã đóng. Thứ tự ưu tiên:
 *  1. `?p=<id>` khớp một ứng viên;
 *  2. `?version=<bản>` khớp: đang chạy bản đó thì chọn nó, không thì tiến độ đóng gần nhất của bản đó
 *     (link từ nhật ký cũ phải dẫn tới đúng bản nút đã được gửi, kể cả khi khách đã chuyển sang bản khác);
 *  3. còn lại: tiến độ đang chạy; khách không chạy gì thì KHÔNG chọn gì (màn hiện hướng dẫn bật theo dõi, tiến độ đã đóng chỉ xem khi bấm vào).
 */
import type { CareWorkflowVersion, CustomerWorkflowProgress, CustomerWorkflowView } from './types';

export interface ShownProgress {
  progress: CustomerWorkflowProgress;
  /** Tiến độ đang chạy (chưa đóng). */
  isRunning: boolean;
  version: CareWorkflowVersion;
}

export interface SelectionParams {
  progressId: string | null;
  version: number | null;
}

/** Đọc `?p=` và `?version=` từ query (đúng tên tham số của deep link backend); `version` không phải số nguyên dương thì bỏ qua. */
export const readSelectionParams = (search: URLSearchParams): SelectionParams => {
  const rawVersion = Number(search.get('version'));
  return { progressId: search.get('p'), version: Number.isInteger(rawVersion) && rawVersion > 0 ? rawVersion : null };
};

export const resolveShownProgress = (view: CustomerWorkflowView, allVersions: readonly CareWorkflowVersion[], params: SelectionParams): ShownProgress | null => {
  const running = view.progress && view.version ? { progress: view.progress, isRunning: true, version: view.version } : null;
  // Phiên bản của tiến độ đã đóng tra ở kho (bản đã công bố là bất biến nên luôn khớp đúng thứ khách từng chạy).
  const closed: ShownProgress[] = view.closedProgress.flatMap((progress) => {
    const version = allVersions.find((item) => item.workflowId === progress.workflowId && item.version === progress.version);
    return version ? [{ progress, isRunning: false, version }] : [];
  });
  const candidates = running ? [running, ...closed] : closed;

  if (params.progressId) {
    const byId = candidates.find((item) => item.progress.id === params.progressId);
    if (byId) return byId;
  }
  if (params.version !== null) {
    const byVersion = candidates.find((item) => item.progress.version === params.version);
    if (byVersion) return byVersion;
  }
  return running;
};

/**
 * Chọn tiến độ nào của khách để vẽ trên màn `/crm/customers/:id/workflow` (hàm thuần, dễ test).
 *
 * Màn này mở được từ nhiều chỗ: nút "Mở sơ đồ" (không tham số), link ở nhật ký/thông báo (`?node=&version=`), và danh sách tiến độ đã đóng (`?p=`).
 * Ứng viên = tiến độ đang chạy + các tiến độ đã đóng. Thứ tự ưu tiên:
 *  1. `?p=<id>` khớp một ứng viên;
 *  2. `?version=<bản>` khớp: đang chạy bản đó thì chọn nó, không thì tiến độ đóng gần nhất của bản đó
 *     (link từ nhật ký cũ phải dẫn tới đúng bản nút đã được gửi, kể cả khi khách đã chuyển sang bản khác);
 *  3. còn lại: tiến độ đang chạy; khách không chạy gì thì KHÔNG chọn gì (màn hiện hướng dẫn bật theo dõi, tiến độ đã đóng chỉ xem khi bấm vào).
 *
 * Khác prototype: backend chỉ trả đồ thị của bản khách đang gắn (`view.version`), không có kho mọi bản. Tiến độ đã đóng của một bản khác
 * vì vậy vẫn chọn được nhưng `version` = null: màn chỉ hiện lịch sử bước, không vẽ sơ đồ (đồ thị bản cũ không có để vẽ).
 */
import type { CareWorkflowVersion, CustomerWorkflowProgress, CustomerWorkflowView } from './types';

export interface ShownProgress {
  progress: CustomerWorkflowProgress;
  /** Tiến độ đang chạy (chưa đóng). */
  isRunning: boolean;
  /** Đồ thị của bản tiến độ này chạy; `null` khi backend không có đồ thị đó cho khách (tiến độ đã đóng của bản khác bản đang gắn). */
  version: CareWorkflowVersion | null;
}

export interface SelectionParams {
  progressId: string | null;
  version: number | null;
}

/** Đọc `?p=` và `?version=` từ query; `version` không phải số nguyên dương thì bỏ qua. */
export const readSelectionParams = (search: URLSearchParams): SelectionParams => {
  const rawVersion = Number(search.get('version'));
  return { progressId: search.get('p'), version: Number.isInteger(rawVersion) && rawVersion > 0 ? rawVersion : null };
};

/** Tiến độ cho phép vẽ nếu đồ thị khách đang gắn đúng là bản mà tiến độ đó chạy. */
const graphFor = (view: CustomerWorkflowView, progress: CustomerWorkflowProgress): CareWorkflowVersion | null =>
  view.version && view.version.workflowId === progress.workflowId && view.version.version === progress.version ? view.version : null;

export const resolveShownProgress = (view: CustomerWorkflowView, params: SelectionParams): ShownProgress | null => {
  const running: ShownProgress | null = view.progress ? { progress: view.progress, isRunning: true, version: graphFor(view, view.progress) } : null;
  const closed: ShownProgress[] = view.closedProgress.map((progress) => ({ progress, isRunning: false, version: graphFor(view, progress) }));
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

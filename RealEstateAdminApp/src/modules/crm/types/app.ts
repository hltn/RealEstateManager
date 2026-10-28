import type { GalleryImage } from './crm';

// Định danh màn hình (ViewId...) và bộ lọc danh sách khách là mã dùng chung, nằm ở @stnd/crm-core.
// File này giữ các kiểu UI của riêng web (toast, modal) và re-export phần dùng chung để import cũ không đổi.
export * from '@stnd/crm-core/types/views';
export * from '@stnd/crm-core/types/filters';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

/** Tham số `showToast` — hiển thị qua `react-hot-toast` (Toaster toàn cục ở main.tsx). */
export interface ToastInput {
  title: string;
  message?: string;
  type?: ToastType;
  /** Nút hành động trong toast (vd "Hoàn tác" sau khi đổi sang "Bỏ"). */
  action?: { label: string; onClick: () => void };
  durationMs?: number;
}

/** Modal toàn cục (chỉ 1 modal mở tại 1 thời điểm). */
export type ActiveModal =
  /** `phone` = số đầy đủ đã lấy qua `createPhoneView` (đã ghi log) khi mở modal. */
  | { kind: 'call'; customerId: string; phone: string }
  | { kind: 'zalo'; customerId: string; phone: string }
  | { kind: 'quick_note'; customerId: string }
  | { kind: 'lightbox'; images: GalleryImage[]; startIndex: number; title?: string }
  | { kind: 'advanced_filter' };

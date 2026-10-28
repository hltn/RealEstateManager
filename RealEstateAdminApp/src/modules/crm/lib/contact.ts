import { toTelHref, toZaloHref } from '@stnd/crm-core/lib/contact';

// Phần thuần (toTelHref, toZaloHref, maskIdNumber) nằm ở @stnd/crm-core; file này giữ phần phụ thuộc trình duyệt.
export * from '@stnd/crm-core/lib/contact';

/** Mở trình gọi điện của thiết bị. */
export const openTelLink = (phone: string): void => {
  if (typeof window === 'undefined') return;
  window.location.href = toTelHref(phone);
};

/** Mở Zalo ở tab mới (không gửi dữ liệu khách ra ngoài ngoài SĐT trên URL của chính Zalo). */
export const openZaloChat = (phone: string): void => {
  if (typeof window === 'undefined') return;
  window.open(toZaloHref(phone), '_blank', 'noopener,noreferrer');
};

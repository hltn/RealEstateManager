/**
 * Khóa phóng to/thu nhỏ bằng cử chỉ trên mobile để màn hình không bị xô lệch khi thao tác.
 *
 * Vì sao cần thêm bước này dù viewport đã có `user-scalable=no`: iOS Safari (từ iOS 10) bỏ qua
 * thuộc tính đó, nhưng vẫn bắn các sự kiện `gesture*` khi chụm hai ngón, nên phải chặn tay ở đây.
 * Chỉ chặn cử chỉ chụm; cuộn và chạm bình thường không bị ảnh hưởng.
 */
export function lockZoom(): void {
  const prevent = (e: Event) => e.preventDefault()
  // `passive: false` bắt buộc, nếu không trình duyệt bỏ qua preventDefault
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, prevent, { passive: false })
  }
}

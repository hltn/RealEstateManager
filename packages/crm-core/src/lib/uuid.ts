/**
 * Sinh UUID v4 dạng chuỗi. Ưu tiên `crypto.randomUUID` (trình duyệt ở ngữ cảnh an toàn, Node); môi trường không có
 * (HTTP thường trên mạng LAN, Hermes) rơi về `Math.random` — yếu hơn về mật mã nhưng đủ cho khóa idempotency/id tạm.
 */
export const generateUuid = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
};

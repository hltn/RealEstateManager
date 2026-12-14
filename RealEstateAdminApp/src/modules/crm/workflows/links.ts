/**
 * Đường dẫn dùng chung của menu cá nhân, màn quản lý tài khoản và các màn workflow. Tách riêng để menu, màn Admin, thông báo,
 * nhật ký chăm sóc và route cùng tạo link mà không import chéo nhau. Route thật do màn tương ứng đăng ký (App.tsx, crmRoute.tsx).
 * Cùng tên file với prototype `stnd-crm-unified`.
 */

/** Màn workflow của một khách: `/crm/customers/:id/workflow?node=<mã nút>&version=<phiên bản>` (tham số `version` đúng như deep link backend gửi trong thông báo). */
export const buildCustomerWorkflowPath = (customerId: string, node?: string | null, version?: number | null): string => {
  const params = new URLSearchParams();
  if (node) params.set('node', node);
  if (version != null) params.set('version', String(version));
  const query = params.toString();
  return `/crm/customers/${encodeURIComponent(customerId)}/workflow${query ? `?${query}` : ''}`;
};

/** Màn cài đặt workflow của tôi (menu cá nhân). */
export const ACCOUNT_WORKFLOWS_PATH = '/account/workflows';

/** Màn Token AI của chính tôi; Admin xem của người khác qua `buildUserAiTokensPath`. */
export const ACCOUNT_AI_TOKENS_PATH = '/account/ai-tokens';
export const buildUserAiTokensPath = (userId: string): string => `/users/${encodeURIComponent(userId)}/ai-tokens`;

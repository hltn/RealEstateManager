/**
 * Đường dẫn dùng chung giữa các màn workflow. Tách riêng để màn thông báo, nhật ký chăm sóc, danh sách khách và
 * menu cá nhân cùng tạo link mà không phụ thuộc nhau. Route thật do màn tương ứng đăng ký.
 */

/** Màn workflow của một khách: `/crm/customers/:id/workflow?node=<mã nút>&version=<phiên bản>`. */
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

/**
 * Đường dẫn dùng chung của menu cá nhân và màn quản lý tài khoản. Tách riêng để menu, màn Admin và route cùng tạo link
 * mà không import chéo nhau. Route thật do màn tương ứng đăng ký (App.tsx). Cùng tên file với prototype `stnd-crm-unified`;
 * các đường dẫn workflow sẽ được thêm vào đây ở đợt giao diện workflow.
 */

/** Màn Token AI của chính tôi; Admin xem của người khác qua `buildUserAiTokensPath`. */
export const ACCOUNT_AI_TOKENS_PATH = '/account/ai-tokens';
export const buildUserAiTokensPath = (userId: string): string => `/users/${encodeURIComponent(userId)}/ai-tokens`;

import { createHash, randomBytes } from 'crypto';

/** Nhóm tool được phép của một Agent credential (enum đóng; chỉ THÊM giá trị mới). */
export enum AgentScope {
  READ = 'READ',
  WRITE_CARE_LOG = 'WRITE_CARE_LOG',
  PROPOSE = 'PROPOSE',
  /** Thêm ở W7b: AI tạo lịch hẹn ở nút MEETING của workflow chăm sóc. Không nằm trong mặc định, chủ token chủ động chọn. */
  WRITE_APPOINTMENT = 'WRITE_APPOINTMENT',
}

/**
 * Trạng thái bật/tắt của token (đảo ngược được). `REVOKED` là giá trị của mô hình cũ (thu hồi một chiều): chỉ còn để
 * đọc bản ghi cũ, không có đường nào ghi giá trị này nữa.
 */
export enum AgentCredentialStatus {
  ACTIVE = 'ACTIVE',
  DISABLED = 'DISABLED',
  REVOKED = 'REVOKED',
}

/** Số token chưa xóa tối đa của một tài khoản (quyết định 2026-12-04, kế hoạch 02 mục 6). */
export const MAX_AGENT_CREDENTIALS_PER_OWNER = 10;

const TOKEN_PREFIX = 'rem_';
/** Độ dài phần hiển thị (gồm `rem_`): đủ để Admin nhận ra credential, không đủ để đoán token. */
const DISPLAY_PREFIX_LENGTH = 8;

/** Sinh token `rem_` + 32 byte ngẫu nhiên (base64url). Chỉ trả cho Admin một lần, DB chỉ giữ hash. */
export const generateAgentToken = (): string =>
  `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;

export const agentTokenPrefix = (token: string): string =>
  token.slice(0, DISPLAY_PREFIX_LENGTH);

/**
 * SHA-256 hex của token. Token đã có 256 bit ngẫu nhiên nên không cần muối/argon2;
 * băm tất định cho phép tra thẳng bằng unique index thay vì quét và so từng bản ghi.
 */
export const hashAgentToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

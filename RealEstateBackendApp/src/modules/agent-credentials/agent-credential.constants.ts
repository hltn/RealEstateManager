import { createHash, randomBytes } from 'crypto';

/** Nhóm tool được phép của một Agent credential (enum đóng; chỉ THÊM giá trị mới). */
export enum AgentScope {
  READ = 'READ',
  WRITE_CARE_LOG = 'WRITE_CARE_LOG',
  PROPOSE = 'PROPOSE',
}

export enum AgentCredentialStatus {
  ACTIVE = 'ACTIVE',
  REVOKED = 'REVOKED',
}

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

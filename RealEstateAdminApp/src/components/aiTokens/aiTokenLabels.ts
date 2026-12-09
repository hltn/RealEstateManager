import type { AgentCredential, AgentScope } from '../../types/agentCredential';

/** Nhãn + lời giải thích của từng scope (hiện ở hộp tạo/sửa). Scope chỉ THU HẸP quyền của tài khoản, không bao giờ nới thêm. */
export const SCOPE_INFO: Record<AgentScope, { label: string; description: string; isDefault: boolean }> = {
  READ: { label: 'Đọc', description: 'Xem khách, nhật ký, lịch hẹn và workflow trong phạm vi tài khoản này xem được.', isDefault: true },
  WRITE_CARE_LOG: { label: 'Ghi nhật ký', description: 'Ghi nhật ký chăm sóc vào khách mà tài khoản này được ghi.', isDefault: false },
  PROPOSE: { label: 'Đề xuất / ghi bước chăm', description: 'Tạo nhắc việc và ghi bước chăm theo workflow (chế độ thông báo gửi cho người chăm sóc).', isDefault: false },
  WRITE_APPOINTMENT: {
    label: 'Tạo lịch hẹn',
    description: 'Tạo lịch hẹn ở bước hẹn gặp của workflow. Không chọn sẵn: chỉ bật khi bạn muốn agent đặt lịch hẹn hộ.',
    isDefault: false,
  },
};

export type DerivedTokenStatus = 'ACTIVE' | 'DISABLED' | 'EXPIRED';

/** Hết hạn thắng trạng thái bật: token quá hạn không đổi được dù đang "bật". */
export const deriveTokenStatus = (token: Pick<AgentCredential, 'status' | 'expiresAt'>, now: Date = new Date()): DerivedTokenStatus => {
  if (token.expiresAt && new Date(token.expiresAt).getTime() <= now.getTime()) return 'EXPIRED';
  return token.status;
};

export const TOKEN_STATUS_PRESENTATION: Record<DerivedTokenStatus, { label: string; tone: 'success' | 'gray' | 'warning' }> = {
  ACTIVE: { label: 'Hoạt động', tone: 'success' },
  DISABLED: { label: 'Đã tắt', tone: 'gray' },
  EXPIRED: { label: 'Hết hạn', tone: 'warning' },
};

/** Hạn dùng chọn theo NGÀY, đặt cuối ngày theo giờ máy để "hết hạn ngày X" đúng nghĩa người dùng hiểu. */
export const expiryToIso = (expiresOn: string): string | undefined => (expiresOn ? new Date(`${expiresOn}T23:59:59`).toISOString() : undefined);

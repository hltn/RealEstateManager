/**
 * Chữ tiếng Việt cho màn "Đề xuất của AI": nhãn loại/trạng thái, diễn giải "sẽ đổi gì" từ payload, và dịch lỗi của
 * confirm/reject. Tách khỏi component để test không cần dựng giao diện.
 */
import { isAxiosError } from 'axios';
import type { AgentProposal, AgentProposalKind, AgentProposalStatus } from '../types/agentProposal';

export const KIND_LABELS: Record<AgentProposalKind, string> = {
  CUSTOMER_STATUS: 'Đổi tình trạng',
  CUSTOMER_CRITERIA: 'Cập nhật tiêu chí',
  APPOINTMENT: 'Tạo lịch hẹn',
};

export const STATUS_LABELS: Record<AgentProposalStatus, string> = {
  PENDING: 'Chờ xử lý',
  CONFIRMED: 'Đã xác nhận',
  REJECTED: 'Đã từ chối',
  EXPIRED: 'Hết hạn',
  FAILED: 'Không áp dụng được',
};

const CRITERIA_LABELS = [
  ['demand', 'Nhu cầu'],
  ['motivation', 'Động lực mua'],
  ['finance', 'Tài chính'],
  ['timing', 'Thời điểm'],
] as const;

const APPOINTMENT_TYPE_LABELS: Record<string, string> = {
  SITE_VISIT: 'Xem nhà mẫu / dự án',
  MEETING: 'Gặp mặt',
  DEPOSIT_CONTRACT: 'Đặt cọc / ký hợp đồng',
  CALLBACK: 'Gọi lại',
  OTHER: 'Khác',
};

/** "15:30 03/12/2026" theo giờ Việt Nam, không phụ thuộc múi giờ máy (UTC+7 cố định, không có giờ mùa hè). */
export const formatVnTime = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const local = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())} ${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`;
};

export interface ChangeSummary {
  /** Dòng chính: câu do backend sinh (đã có nhãn tình trạng đích, không chứa SĐT). */
  headline: string;
  /** Chi tiết dựng từ payload để nhân viên thấy đúng giá trị sẽ được ghi. */
  details: string[];
}

/**
 * "Nếu xác nhận thì cái gì sẽ đổi". Payload chỉ chứa giá trị MỚI (backend không gửi giá trị cũ, và đọc giá trị cũ của từng
 * dòng sẽ là N+1), nên màn hình nêu giá trị đề xuất chứ không nêu "cũ -> mới".
 */
export const describeChange = (proposal: Pick<AgentProposal, 'kind' | 'payload' | 'summary'>): ChangeSummary => {
  const { kind, payload, summary } = proposal;
  const details: string[] = [];

  if (kind === 'CUSTOMER_CRITERIA') {
    for (const [key, label] of CRITERIA_LABELS) {
      const criterion = payload[key];
      if (!criterion) continue;
      const parts: string[] = [];
      if (criterion.isDone !== undefined) parts.push(criterion.isDone ? 'đã đủ' : 'chưa đủ');
      if (criterion.description) parts.push(`"${criterion.description}"`);
      details.push(`${label}: ${parts.join(', ') || 'cập nhật'}`);
    }
  }

  if (kind === 'APPOINTMENT') {
    if (payload.type) details.push(`Loại: ${APPOINTMENT_TYPE_LABELS[payload.type] ?? payload.type}`);
    if (payload.startAt) {
      details.push(`Giờ: ${formatVnTime(payload.startAt)}${payload.endAt ? ` - ${formatVnTime(payload.endAt)}` : ''}`);
    }
    if (payload.title) details.push(`Tiêu đề: ${payload.title}`);
    if (payload.location) details.push(`Địa điểm: ${payload.location}`);
    if (payload.projectCode) details.push(`Dự án: ${payload.projectCode}`);
    if (payload.note) details.push(`Ghi chú: ${payload.note}`);
  }

  return { headline: summary, details };
};

/** Mã lỗi nghiệp vụ gốc của đề xuất `FAILED` -> câu dễ hiểu. Mã lạ thì rơi về lời backend. */
const FAILURE_BY_CODE: Record<string, string> = {
  VERSION_CONFLICT: 'Khách đã được sửa sau khi AI đề xuất, nên thay đổi này không còn khớp.',
  CUSTOMER_NOT_FOUND: 'Khách không còn tồn tại hoặc đã ra khỏi phạm vi của bạn.',
  RESOURCE_NOT_FOUND: 'Dữ liệu liên quan không còn tồn tại.',
  VALIDATION_FAILED: 'Dữ liệu đề xuất không còn hợp lệ ở thời điểm xác nhận.',
};

/** Câu hướng dẫn nhân viên khi đề xuất `FAILED` (đề xuất không xác nhận lại được). */
export const FAILED_PROPOSAL_HINT = 'Hãy tự thực hiện thay đổi này trên màn khách nếu vẫn cần.';

export const describeFailure = (code: string | null, message: string | null): string => {
  const known = code ? FAILURE_BY_CODE[code] : undefined;
  if (known) return message && message !== known ? `${known} (${message})` : known;
  return message || (code ? `Mã lỗi: ${code}` : 'Không áp dụng được đề xuất.');
};

export type DecisionAction = 'confirm' | 'reject';

interface ErrorBody {
  errorCode?: string;
  message?: string | string[];
}

/**
 * Dịch lỗi của confirm/reject thành câu cho nhân viên. Sau mọi lỗi nghiệp vụ trạng thái trên máy chủ đã khác (đã xử
 * lý, hết hạn, chuyển FAILED...) nên nơi gọi luôn phải tải lại danh sách, không phụ thuộc vào câu chữ ở đây.
 */
export const describeDecisionError = (error: unknown, action: DecisionAction): string => {
  const verb = action === 'confirm' ? 'xác nhận' : 'từ chối';
  if (!isAxiosError<ErrorBody>(error) || !error.response) {
    return `Không thể ${verb} đề xuất. Kiểm tra kết nối rồi thử lại.`;
  }
  const { status, data } = error.response;
  const code = data?.errorCode;
  const raw = data?.message;
  const message = Array.isArray(raw) ? raw.join(', ') : raw;

  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (code === 'AGENT_PROPOSAL_NOT_PENDING') return 'Đề xuất này đã được xử lý trước đó (đã xác nhận, từ chối hoặc không áp dụng được). Danh sách đã được tải lại.';
  if (code === 'AGENT_PROPOSAL_EXPIRED') return 'Đề xuất đã hết hạn (quá 7 ngày) nên không xử lý được nữa.';
  if (code === 'VERSION_CONFLICT') return `Khách đã được sửa sau khi AI đề xuất nên không áp dụng được. Đề xuất chuyển sang "${STATUS_LABELS.FAILED}"; hãy tự cập nhật trên màn khách.`;
  if (status === 403) return 'Bạn không có quyền xử lý đề xuất này.';
  if (status === 404) return 'Đề xuất không còn tồn tại hoặc khách này ngoài phạm vi của bạn.';
  if (status === 429) return 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.';
  // Lỗi nghiệp vụ gốc lúc thực thi (vd lịch hẹn đã quá giờ): lời backend nói rõ lý do nên giữ nguyên.
  if (action === 'confirm' && status >= 400 && status < 500 && message) return `Không áp dụng được đề xuất: ${message}`;
  return `Không thể ${verb} đề xuất. Vui lòng thử lại.`;
};

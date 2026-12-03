import { getDefaultCrmStore } from '@crm/store/crmStore';
import type { AgentProposal, AgentProposalKind, AgentProposalStatus } from '../../types/agentProposal';
import { AGENT_PROPOSAL_KINDS, AGENT_PROPOSAL_STATUSES } from '../../types/agentProposal';
import type { MockResponse, MockRoute } from '../types';
import { isoMinutesAgo, mockObjectId, ok, paginate } from '../utils';
import { readString } from './shared';

/**
 * [Prototype] `/crm/agent-proposals` — màn "Đề xuất của AI". Dữ liệu mẫu dựng LẦN ĐẦU được hỏi từ khách của store CRM mẫu
 * (để liên kết sang chi tiết khách chạy thật) và nằm trong bộ nhớ tab (mất khi tải lại trang).
 * Xác nhận ở đây chỉ đổi trạng thái đề xuất; prototype không áp thay đổi vào khách mẫu.
 * Lỗi mang `errorCode` như backend thật vì giao diện dựa vào mã đó để chọn câu thông báo.
 */

const MINUTES_PER_DAY = 24 * 60;
const AI = { id: 'agent-user-dify', displayName: 'Trợ lý AI - Dify' };
const HUMAN = { id: 'u-staff', displayName: 'Nhân viên mẫu' };

const failWithCode = (status: number, errorCode: string, message: string, path: string): MockResponse => ({
  status,
  data: { statusCode: status, message, errorCode, timestamp: new Date().toISOString(), path },
});

const baseProposal = (customerId: string, customerName: string, patch: Partial<AgentProposal>): AgentProposal => ({
  id: mockObjectId(),
  kind: 'CUSTOMER_STATUS',
  customerId,
  customerName,
  payload: {},
  summary: '',
  reason: '',
  status: 'PENDING',
  proposedBy: AI,
  createdAt: isoMinutesAgo(30),
  expiresAt: isoMinutesAgo(-7 * MINUTES_PER_DAY + 30),
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  failureCode: null,
  failureMessage: null,
  resultRef: null,
  ...patch,
});

const buildSeed = (): AgentProposal[] => {
  const customers = getDefaultCrmStore().getState().state.customers.slice(0, 5);
  if (customers.length === 0) return [];
  const at = (index: number) => customers[index % customers.length];
  const startAt = isoMinutesAgo(-2 * MINUTES_PER_DAY);
  return [
    baseProposal(at(0).id, at(0).fullName, {
      kind: 'CUSTOMER_STATUS',
      payload: { statusCode: 'NET', version: 1 },
      summary: 'Đổi tình trạng khách sang "Đang chăm"',
      reason: 'Khách vừa nhắn Zalo xin xem nhà mẫu cuối tuần, đã trao đổi nhu cầu.',
      createdAt: isoMinutesAgo(12),
    }),
    baseProposal(at(1).id, at(1).fullName, {
      kind: 'CUSTOMER_CRITERIA',
      payload: { version: 1, demand: { isDone: true, description: 'Căn 2PN dưới 3 tỷ' }, finance: { isDone: false } },
      summary: 'Cập nhật tiêu chí: nhu cầu, tài chính',
      reason: 'Khách nói rõ nhu cầu mua ở thực, ngân sách chưa chốt.',
      createdAt: isoMinutesAgo(95),
    }),
    baseProposal(at(2).id, at(2).fullName, {
      kind: 'APPOINTMENT',
      payload: { type: 'SITE_VISIT', startAt, title: 'Xem nhà mẫu', location: 'Nhà mẫu dự án A' },
      summary: 'Tạo lịch hẹn "Xem nhà mẫu" cho khách',
      reason: 'Khách hẹn chiều thứ bảy, đã xác nhận bằng tin nhắn.',
      createdAt: isoMinutesAgo(180),
    }),
    baseProposal(at(3).id, at(3).fullName, {
      kind: 'CUSTOMER_STATUS',
      payload: { statusCode: 'DEPOSIT', version: 2 },
      summary: 'Đổi tình trạng khách sang "Đã cọc"',
      reason: 'Khách báo đã chuyển khoản cọc.',
      status: 'FAILED',
      failureCode: 'VERSION_CONFLICT',
      failureMessage: 'Khách đã được cập nhật bởi người khác',
      decidedBy: HUMAN,
      decidedAt: isoMinutesAgo(60 * 5),
      createdAt: isoMinutesAgo(60 * 6),
    }),
    baseProposal(at(4).id, at(4).fullName, {
      kind: 'CUSTOMER_CRITERIA',
      payload: { version: 4, timing: { isDone: true, description: 'Mua trong quý này' } },
      summary: 'Cập nhật tiêu chí: thời điểm',
      reason: 'Khách nhắc muốn chốt trong quý.',
      status: 'REJECTED',
      decidedBy: HUMAN,
      decidedAt: isoMinutesAgo(60 * 20),
      decisionReason: 'Khách chưa nói như vậy khi gặp trực tiếp',
      createdAt: isoMinutesAgo(60 * 22),
    }),
  ];
};

let proposals: AgentProposal[] | null = null;
const list = (): AgentProposal[] => (proposals ??= buildSeed());

/** Trạng thái hiệu lực như backend: `PENDING` quá hạn trả `EXPIRED`. */
const effectiveStatus = (proposal: AgentProposal): AgentProposalStatus =>
  proposal.status === 'PENDING' && new Date(proposal.expiresAt).getTime() <= Date.now() ? 'EXPIRED' : proposal.status;

const isKind = (value: string | null): value is AgentProposalKind => AGENT_PROPOSAL_KINDS.some((kind) => kind === value);
const isStatus = (value: string | null): value is AgentProposalStatus => AGENT_PROPOSAL_STATUSES.some((status) => status === value);

/** Chuyển đề xuất PENDING sang trạng thái mới; trả lỗi đúng mã backend khi không còn PENDING. */
const decide = (id: string, path: string, next: 'CONFIRMED' | 'REJECTED', reason?: string): MockResponse => {
  const index = list().findIndex((proposal) => proposal.id === id);
  if (index < 0) return failWithCode(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy đề xuất', path);
  const current = list()[index];
  // Quyết định lặp lại cùng kết quả là no-op (idempotent) như hợp đồng backend.
  if (current.status === next) return ok({ data: current });
  const status = effectiveStatus(current);
  if (status === 'EXPIRED') return failWithCode(409, 'AGENT_PROPOSAL_EXPIRED', 'Đề xuất đã hết hạn', path);
  if (status !== 'PENDING') return failWithCode(409, 'AGENT_PROPOSAL_NOT_PENDING', 'Đề xuất không còn ở trạng thái chờ', path);
  const decided: AgentProposal = {
    ...current,
    status: next,
    decidedBy: HUMAN,
    decidedAt: new Date().toISOString(),
    decisionReason: next === 'REJECTED' ? (reason ?? null) : null,
  };
  proposals = list().map((proposal, i) => (i === index ? decided : proposal));
  return ok({ data: decided });
};

export const agentProposalsRoutes: MockRoute[] = [
  {
    method: 'GET',
    pattern: /^\/crm\/agent-proposals$/,
    handler: ({ query }) => {
      const status = query.get('status');
      const kind = query.get('kind');
      const customerId = query.get('customerId');
      const rows = list()
        .filter((proposal) => !isStatus(status) || effectiveStatus(proposal) === status)
        .filter((proposal) => !isKind(kind) || proposal.kind === kind)
        .filter((proposal) => !customerId || proposal.customerId === customerId)
        .map((proposal) => ({ ...proposal, status: effectiveStatus(proposal) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return ok(paginate(rows, query));
    },
  },
  {
    method: 'POST',
    pattern: /^\/crm\/agent-proposals\/([^/]+)\/confirm$/,
    handler: ({ params, path }) => decide(params[0], path, 'CONFIRMED'),
  },
  {
    method: 'POST',
    pattern: /^\/crm\/agent-proposals\/([^/]+)\/reject$/,
    handler: ({ params, path, body }) => decide(params[0], path, 'REJECTED', readString(body, 'reason')?.trim() || undefined),
  },
];

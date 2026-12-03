import apiAxios from './axios';
import type { AgentProposal, AgentProposalListParams } from '../types/agentProposal';
import type { PaginatedResponse } from '../types/pagination';

/** Backend ghi audit nguồn thao tác theo header này; xác nhận/từ chối phải do nhân viên thật nên luôn là `web`. */
const CLIENT_TYPE_HEADERS = { 'X-Client-Type': 'web' } as const;

/** Danh sách đề xuất — `GET /crm/agent-proposals`. Backend đã lọc theo phạm vi khách người gọi được thấy. */
export async function fetchAgentProposals(
  params: AgentProposalListParams,
  signal?: AbortSignal,
): Promise<PaginatedResponse<AgentProposal>> {
  const { data } = await apiAxios.get<PaginatedResponse<AgentProposal>>('/crm/agent-proposals', { params, signal });
  return data;
}

/** Số đề xuất đang chờ (dùng cho huy hiệu): chỉ đọc `meta.total` của trang 1 cỡ 1, không cần endpoint mới. */
export async function fetchPendingProposalCount(customerId?: string, signal?: AbortSignal): Promise<number> {
  const { meta } = await fetchAgentProposals({ status: 'PENDING', customerId, page: 1, limit: 1 }, signal);
  return meta.total;
}

/**
 * Xác nhận — `POST /crm/agent-proposals/:id/confirm`.
 * KHÔNG gửi thân và KHÔNG đặt `Content-Type`: thân rỗng kèm `application/json` làm Fastify trả 400. Truyền `data = undefined`
 * để axios (adapter xhr) tự bỏ Content-Type; đừng thay bằng `{}`/`null` và đừng thêm header đó vào đây.
 */
export async function confirmAgentProposal(id: string): Promise<AgentProposal> {
  const { data } = await apiAxios.post<{ data: AgentProposal }>(
    `/crm/agent-proposals/${encodeURIComponent(id)}/confirm`,
    undefined,
    { headers: CLIENT_TYPE_HEADERS },
  );
  return data.data;
}

/** Từ chối — `POST /crm/agent-proposals/:id/reject`, lý do tùy chọn (tối đa 500 ký tự). Từ chối lại là no-op. */
export async function rejectAgentProposal(id: string, reason?: string): Promise<AgentProposal> {
  const { data } = await apiAxios.post<{ data: AgentProposal }>(
    `/crm/agent-proposals/${encodeURIComponent(id)}/reject`,
    reason ? { reason } : {},
    { headers: CLIENT_TYPE_HEADERS },
  );
  return data.data;
}

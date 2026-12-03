/**
 * Kiểu dữ liệu "Đề xuất của AI" — mirror `AgentProposalResponseDto` của backend
 * (`RealEstateBackendApp/src/modules/crm/agent-proposals`). Hợp đồng đầy đủ ở docs/09_Module_MCP_AI_Harness mục 4.
 * AI chỉ TẠO đề xuất; chỉ nhân viên thật mới xác nhận/từ chối.
 */

export const AGENT_PROPOSAL_KINDS = ['CUSTOMER_STATUS', 'CUSTOMER_CRITERIA', 'APPOINTMENT'] as const;
export type AgentProposalKind = (typeof AGENT_PROPOSAL_KINDS)[number];

/** Trạng thái HIỆU LỰC: backend trả `EXPIRED` cho đề xuất `PENDING` đã quá hạn. */
export const AGENT_PROPOSAL_STATUSES = ['PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'FAILED'] as const;
export type AgentProposalStatus = (typeof AGENT_PROPOSAL_STATUSES)[number];

export interface AgentProposalActor {
  id: string;
  displayName: string;
}

export interface AgentProposalResultRef {
  entityType: 'CUSTOMER' | 'APPOINTMENT';
  entityId: string;
}

/** Một tiêu chí trong payload `CUSTOMER_CRITERIA`; cả hai trường đều tùy chọn. */
export interface AgentProposalCriterion {
  isDone?: boolean;
  description?: string;
}

/** Payload thay đổi theo `kind`; backend từ chối trường lạ nên mọi trường đều tùy chọn ở phía đọc. */
export interface AgentProposalPayload {
  statusCode?: string;
  version?: number;
  demand?: AgentProposalCriterion;
  motivation?: AgentProposalCriterion;
  finance?: AgentProposalCriterion;
  timing?: AgentProposalCriterion;
  type?: string;
  startAt?: string;
  endAt?: string;
  title?: string;
  location?: string;
  note?: string;
  projectCode?: string;
}

export interface AgentProposal {
  id: string;
  kind: AgentProposalKind;
  customerId: string;
  /** Tên khách, không kèm SĐT. */
  customerName: string;
  payload: AgentProposalPayload;
  /** Một dòng mô tả thay đổi do backend sinh. */
  summary: string;
  /** Lý do AI đưa ra, hiển thị nguyên văn. */
  reason: string;
  status: AgentProposalStatus;
  proposedBy: AgentProposalActor;
  createdAt: string;
  expiresAt: string;
  decidedBy: AgentProposalActor | null;
  decidedAt: string | null;
  decisionReason: string | null;
  /** Chỉ khi `FAILED`: mã lỗi nghiệp vụ gốc. */
  failureCode: string | null;
  failureMessage: string | null;
  resultRef: AgentProposalResultRef | null;
}

export interface AgentProposalListParams {
  status?: AgentProposalStatus;
  kind?: AgentProposalKind;
  customerId?: string;
  page: number;
  limit: number;
}

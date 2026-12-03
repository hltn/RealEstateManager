import { Types } from 'mongoose';
import { AgentProposalStatus } from './agent-proposal.constants';
import { AgentProposalResponseDto } from './dtos/agent-proposal.dto';
import type { AgentProposal } from './schemas/agent-proposal.schema';

export type AgentProposalLean = AgentProposal & { _id: Types.ObjectId };

/**
 * Trạng thái HIỆU LỰC: đề xuất `PENDING` đã quá `expiresAt` coi là `EXPIRED` ngay khi đọc (không cần job quét và GET
 * không ghi DB). Giá trị này là nguồn duy nhất cho phản hồi, bộ lọc `status=EXPIRED` và trần đếm đề xuất đang chờ.
 */
export const effectiveStatus = (
  proposal: Pick<AgentProposal, 'status' | 'expiresAt'>,
  now: Date,
): AgentProposalStatus =>
  proposal.status === AgentProposalStatus.PENDING &&
  proposal.expiresAt.getTime() <= now.getTime()
    ? AgentProposalStatus.EXPIRED
    : proposal.status;

export const toAgentProposalResponse = (
  proposal: AgentProposalLean,
  customerName: string,
  now: Date,
): AgentProposalResponseDto => ({
  id: String(proposal._id),
  kind: proposal.kind,
  customerId: String(proposal.customerId),
  customerName,
  payload: proposal.payload,
  summary: proposal.summary,
  reason: proposal.reason,
  status: effectiveStatus(proposal, now),
  proposedBy: {
    id: String(proposal.proposedById),
    displayName: proposal.proposedByName,
  },
  createdAt: proposal.createdAt.toISOString(),
  expiresAt: proposal.expiresAt.toISOString(),
  decidedBy: proposal.decidedById
    ? {
        id: String(proposal.decidedById),
        displayName: proposal.decidedByName ?? '',
      }
    : null,
  decidedAt: proposal.decidedAt?.toISOString() ?? null,
  decisionReason: proposal.decisionReason ?? null,
  failureCode: proposal.failureCode ?? null,
  failureMessage: proposal.failureMessage ?? null,
  resultRef: proposal.resultRef
    ? {
        entityType: proposal.resultRef.entityType,
        entityId: String(proposal.resultRef.entityId),
      }
    : null,
});

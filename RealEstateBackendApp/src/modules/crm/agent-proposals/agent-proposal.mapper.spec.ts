import { Types } from 'mongoose';
import {
  AgentProposalKind,
  AgentProposalResultEntity,
  AgentProposalStatus,
} from './agent-proposal.constants';
import {
  AgentProposalLean,
  effectiveStatus,
  toAgentProposalResponse,
} from './agent-proposal.mapper';

const NOW = new Date('2030-01-10T00:00:00.000Z');
const HOUR = 3_600_000;

const proposal = (over: Partial<AgentProposalLean> = {}): AgentProposalLean =>
  ({
    _id: new Types.ObjectId(),
    kind: AgentProposalKind.CUSTOMER_STATUS,
    customerId: new Types.ObjectId(),
    payload: { statusCode: 'NET', version: 0 },
    summary: 'Đổi tình trạng khách sang "Khách net"',
    reason: 'Khách xác nhận cần tư vấn thêm',
    status: AgentProposalStatus.PENDING,
    proposedById: new Types.ObjectId(),
    proposedByName: 'Trợ lý AI',
    agentCredentialId: new Types.ObjectId(),
    expiresAt: new Date(NOW.getTime() + HOUR),
    createdAt: new Date(NOW.getTime() - HOUR),
    updatedAt: new Date(NOW.getTime() - HOUR),
    ...over,
  }) as AgentProposalLean;

describe('effectiveStatus', () => {
  it('PENDING còn hạn giữ PENDING', () => {
    expect(effectiveStatus(proposal(), NOW)).toBe(AgentProposalStatus.PENDING);
  });

  it('PENDING đúng lúc hết hạn (expiresAt = now) coi là EXPIRED', () => {
    expect(effectiveStatus(proposal({ expiresAt: NOW }), NOW)).toBe(
      AgentProposalStatus.EXPIRED,
    );
  });

  it.each([
    AgentProposalStatus.CONFIRMED,
    AgentProposalStatus.REJECTED,
    AgentProposalStatus.FAILED,
  ])('%s quá hạn vẫn giữ nguyên (trạng thái cuối không đổi)', (status) => {
    expect(
      effectiveStatus(proposal({ status, expiresAt: new Date(0) }), NOW),
    ).toBe(status);
  });
});

describe('toAgentProposalResponse', () => {
  it('đề xuất chờ: người quyết định/kết quả là null, trạng thái hiệu lực, id dạng chuỗi', () => {
    const row = proposal();
    const dto = toAgentProposalResponse(row, 'Nguyễn A', NOW);
    expect(dto).toMatchObject({
      id: String(row._id),
      customerId: String(row.customerId),
      customerName: 'Nguyễn A',
      status: 'PENDING',
      proposedBy: { id: String(row.proposedById), displayName: 'Trợ lý AI' },
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      failureCode: null,
      resultRef: null,
    });
    expect(dto.expiresAt).toBe(row.expiresAt.toISOString());
  });

  it('đề xuất quá hạn chưa ai chạm tới trả status EXPIRED', () => {
    expect(
      toAgentProposalResponse(proposal({ expiresAt: new Date(0) }), '', NOW)
        .status,
    ).toBe('EXPIRED');
  });

  it('đã xác nhận: trả người quyết định và resultRef', () => {
    const decidedBy = new Types.ObjectId();
    const entityId = new Types.ObjectId();
    const dto = toAgentProposalResponse(
      proposal({
        status: AgentProposalStatus.CONFIRMED,
        decidedById: decidedBy,
        decidedByName: 'Nhân viên B',
        decidedAt: NOW,
        resultRef: {
          entityType: AgentProposalResultEntity.APPOINTMENT,
          entityId,
        },
      }),
      '',
      NOW,
    );
    expect(dto.decidedBy).toEqual({
      id: String(decidedBy),
      displayName: 'Nhân viên B',
    });
    expect(dto.decidedAt).toBe(NOW.toISOString());
    expect(dto.resultRef).toEqual({
      entityType: 'APPOINTMENT',
      entityId: String(entityId),
    });
  });
});

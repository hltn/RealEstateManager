import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import {
  AGENT_PROPOSAL_MAX_PENDING_PER_KIND,
  AgentProposalStatus,
} from './agent-proposal.constants';

/** 404 cho đề xuất không tồn tại HOẶC thuộc khách ngoài phạm vi người gọi (không lộ sự tồn tại). */
export const proposalNotFound = (): BusinessException =>
  new BusinessException(
    ErrorCode.RESOURCE_NOT_FOUND,
    'Không tìm thấy đề xuất',
    HttpStatus.NOT_FOUND,
  );

export const proposalLimitExceeded = (): BusinessException =>
  new BusinessException(
    ErrorCode.AGENT_PROPOSAL_LIMIT_EXCEEDED,
    `Đã có ${AGENT_PROPOSAL_MAX_PENDING_PER_KIND} đề xuất cùng loại đang chờ nhân viên xử lý cho khách này; chờ họ xác nhận hoặc từ chối rồi mới đề xuất tiếp`,
    HttpStatus.CONFLICT,
    { limit: AGENT_PROPOSAL_MAX_PENDING_PER_KIND },
  );

export const proposalExpired = (): BusinessException =>
  new BusinessException(
    ErrorCode.AGENT_PROPOSAL_EXPIRED,
    'Đề xuất đã hết hạn, không thể xử lý nữa',
    HttpStatus.CONFLICT,
  );

/** Đề xuất đã ở trạng thái cuối khác với điều người gọi muốn (vd xác nhận đề xuất đã bị từ chối). */
export const proposalNotPending = (
  status: AgentProposalStatus,
): BusinessException =>
  new BusinessException(
    ErrorCode.AGENT_PROPOSAL_NOT_PENDING,
    'Đề xuất đã được xử lý, không thể xử lý lại',
    HttpStatus.CONFLICT,
    { status },
  );

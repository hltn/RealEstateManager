import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsMongoId,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Trim } from '../../../../common/decorators/trim.decorator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto';
import {
  AGENT_PROPOSAL_REASON_MAX_LENGTH,
  AgentProposalKind,
  AgentProposalResultEntity,
  AgentProposalStatus,
} from '../agent-proposal.constants';

// Chặn ký tự điều khiển trừ xuống dòng: lý do hiển thị nguyên văn cho nhân viên.
// eslint-disable-next-line no-control-regex
const PLAIN_TEXT = /^[^\u0000-\u0009\u000B-\u001F\u007F]+$/;

/**
 * Body tạo đề xuất (chỉ JWT của Agent credential có scope `PROPOSE`). `payload` tùy theo `kind` và được backend validate
 * bằng DTO của route người dùng tương ứng: `CUSTOMER_STATUS` = body PATCH /crm/customers/:id/status,
 * `CUSTOMER_CRITERIA` = body PATCH /crm/customers/:id/criteria, `APPOINTMENT` = body POST /crm/appointments (không có `customerId`).
 */
export class CreateAgentProposalDto {
  @ApiProperty({ enum: AgentProposalKind })
  @IsEnum(AgentProposalKind)
  kind: AgentProposalKind;

  @ApiProperty({
    description: 'Khách hàng được đề xuất (agent phải thấy khách này)',
  })
  @IsMongoId()
  customerId: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'Nội dung thay đổi, theo `kind`. Trường lạ bị từ chối (400 VALIDATION_FAILED, field `payload.<trường>`)',
  })
  @IsObject()
  payload: Record<string, unknown>;

  @ApiProperty({
    maxLength: AGENT_PROPOSAL_REASON_MAX_LENGTH,
    description:
      'Vì sao AI đề xuất, văn bản thuần (nhân viên đọc lý do này khi quyết định)',
  })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(AGENT_PROPOSAL_REASON_MAX_LENGTH)
  @Matches(PLAIN_TEXT, { message: 'reason chỉ gồm văn bản thuần' })
  reason: string;
}

/** Body từ chối (tùy chọn). */
export class RejectAgentProposalDto {
  @ApiPropertyOptional({ maxLength: AGENT_PROPOSAL_REASON_MAX_LENGTH })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(AGENT_PROPOSAL_REASON_MAX_LENGTH)
  @Matches(PLAIN_TEXT, { message: 'reason chỉ gồm văn bản thuần' })
  reason?: string;
}

export class ListAgentProposalsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: AgentProposalStatus,
    description:
      '`EXPIRED` gồm cả đề xuất quá hạn mà chưa ai chạm tới; `PENDING` chỉ gồm đề xuất còn hạn',
  })
  @IsOptional()
  @IsEnum(AgentProposalStatus)
  status?: AgentProposalStatus;

  @ApiPropertyOptional({ enum: AgentProposalKind })
  @IsOptional()
  @IsEnum(AgentProposalKind)
  kind?: AgentProposalKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  customerId?: string;
}

export class AgentProposalActorDto {
  @ApiProperty() id: string;
  @ApiProperty() displayName: string;
}

export class AgentProposalResultRefDto {
  @ApiProperty({ enum: AgentProposalResultEntity })
  entityType: AgentProposalResultEntity;
  @ApiProperty() entityId: string;
}

export class AgentProposalResponseDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: AgentProposalKind }) kind: AgentProposalKind;
  @ApiProperty() customerId: string;
  @ApiProperty({ description: 'Tên khách (không kèm SĐT)' })
  customerName: string;
  @ApiProperty({ type: 'object', additionalProperties: true })
  payload: Record<string, unknown>;
  @ApiProperty({ description: 'Mô tả một dòng của thay đổi được đề xuất' })
  summary: string;
  @ApiProperty({ description: 'Lý do AI đưa ra' }) reason: string;
  @ApiProperty({
    enum: AgentProposalStatus,
    description:
      'Trạng thái HIỆU LỰC: `PENDING` quá `expiresAt` được trả là `EXPIRED`',
  })
  status: AgentProposalStatus;
  @ApiProperty({ type: AgentProposalActorDto })
  proposedBy: AgentProposalActorDto;
  @ApiProperty() createdAt: string;
  @ApiProperty() expiresAt: string;
  @ApiProperty({ type: AgentProposalActorDto, nullable: true })
  decidedBy: AgentProposalActorDto | null;
  @ApiProperty({ nullable: true, type: String }) decidedAt: string | null;
  @ApiProperty({ nullable: true, type: String }) decisionReason: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Chỉ khi `FAILED`: mã lỗi nghiệp vụ gốc',
  })
  failureCode: string | null;
  @ApiProperty({ nullable: true, type: String }) failureMessage: string | null;
  @ApiProperty({ type: AgentProposalResultRefDto, nullable: true })
  resultRef: AgentProposalResultRefDto | null;
}

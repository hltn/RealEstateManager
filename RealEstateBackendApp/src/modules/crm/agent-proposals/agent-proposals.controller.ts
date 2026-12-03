import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiPaginatedResponse,
} from '../../../common/decorators/api-response.decorators';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CRM_ROLES } from '../../../common/enums/user-role.enum';
import { CrmFeatureGuard } from '../../../common/guards/crm-feature.guard';
import { ParseObjectIdPipe } from '../../../common/pipes/parse-object-id.pipe';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { runCrmIdempotent } from '../common/idempotency.helper';
import { AgentProposalDecisionsService } from './agent-proposal-decisions.service';
import { AgentProposalsService } from './agent-proposals.service';
import {
  AgentProposalResponseDto,
  CreateAgentProposalDto,
  ListAgentProposalsQueryDto,
  RejectAgentProposalDto,
} from './dtos/agent-proposal.dto';

/**
 * Đề xuất thay đổi của trợ lý AI chờ nhân viên duyệt (MCP Giai đoạn 3). AI chỉ TẠO đề xuất (`POST`, JWT Agent scope
 * `PROPOSE`); khách/lịch hẹn chỉ đổi khi một NGƯỜI DÙNG THẬT bấm xác nhận. `confirm`/`reject` không nằm trong scope nào
 * của Agent credential (bảng `agent-scope-policy`) và service từ chối thêm một lần nữa nếu JWT là của Agent.
 */
@ApiTags('CRM - Agent proposals')
@ApiBearerAuth()
@UseGuards(CrmFeatureGuard)
@Controller('crm/agent-proposals')
export class AgentProposalsController {
  constructor(
    private readonly proposals: AgentProposalsService,
    private readonly decisions: AgentProposalDecisionsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post()
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'AI tạo đề xuất thay đổi (đổi tình trạng / cập nhật tiêu chí / tạo lịch hẹn) chờ nhân viên xác nhận; không đổi khách hay lịch hẹn. Chỉ JWT Agent scope PROPOSE. Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(AgentProposalResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 404, description: 'CUSTOMER_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'AGENT_PROPOSAL_LIMIT_EXCEEDED | VERSION_CONFLICT',
  })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAgentProposalDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      'POST /crm/agent-proposals',
      idempotencyKey,
      async () => ({ data: await this.proposals.create(user, dto) }),
    );
  }

  @Get()
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'Danh sách đề xuất của AI theo phạm vi khách của người gọi; lọc theo status/customerId/kind. Trạng thái hết hạn được tính lúc đọc',
  })
  @ApiPaginatedResponse(AgentProposalResponseDto)
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListAgentProposalsQueryDto,
  ) {
    return this.proposals.list(user, query);
  }

  @Get(':id')
  @Roles(...CRM_ROLES)
  @ApiOperation({ summary: 'Chi tiết một đề xuất (404 nếu ngoài phạm vi)' })
  @ApiDataResponse(AgentProposalResponseDto)
  async get(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.proposals.get(user, id) };
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'Nhân viên xác nhận: áp thay đổi bằng quyền của chính người xác nhận (chỉ JWT người dùng). Xác nhận lại đề xuất đã CONFIRMED trả kết quả cũ',
  })
  @ApiDataResponse(AgentProposalResponseDto)
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  @ApiResponse({
    status: 409,
    description:
      'AGENT_PROPOSAL_EXPIRED | AGENT_PROPOSAL_NOT_PENDING | VERSION_CONFLICT (đề xuất chuyển FAILED)',
  })
  async confirm(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Headers('x-client-type') clientType?: string,
  ) {
    return { data: await this.decisions.confirm(user, id, clientType) };
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'Nhân viên từ chối đề xuất (lý do tùy chọn, chỉ JWT người dùng). Từ chối lại đề xuất đã REJECTED trả kết quả cũ',
  })
  @ApiDataResponse(AgentProposalResponseDto)
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  @ApiResponse({
    status: 409,
    description: 'AGENT_PROPOSAL_EXPIRED | AGENT_PROPOSAL_NOT_PENDING',
  })
  async reject(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: RejectAgentProposalDto,
    @Headers('x-client-type') clientType?: string,
  ) {
    return { data: await this.decisions.reject(user, id, dto, clientType) };
  }
}

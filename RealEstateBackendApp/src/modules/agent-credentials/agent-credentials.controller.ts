import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiDataResponse,
  ApiPaginatedResponse,
} from '../../common/decorators/api-response.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { AdminOnly } from '../crm/common/access/admin-only.decorator';
import { AgentCredentialsService } from './agent-credentials.service';
import {
  AgentCredentialResponseDto,
  AgentCredentialWithTokenDto,
  CreateAgentCredentialDto,
} from './dtos/agent-credential.dto';

/** Quản lý Agent credential của AI harness (chỉ Quản trị, đọc role theo DB). */
@ApiTags('Agent credentials')
@ApiBearerAuth()
@AdminOnly()
@Controller('agent-credentials')
export class AgentCredentialsController {
  constructor(private readonly credentials: AgentCredentialsService) {}

  @Get()
  @ApiOperation({
    summary: 'Danh sách Agent credential (không trả token/hash, chỉ tiền tố)',
  })
  @ApiPaginatedResponse(AgentCredentialResponseDto)
  list(@Query() query: PaginationQueryDto) {
    return this.credentials.list(query);
  }

  @Post()
  @ApiOperation({
    summary:
      'Tạo credential + user dịch vụ (cùng transaction); token chỉ hiện một lần trong response',
  })
  @ApiDataResponse(AgentCredentialWithTokenDto, HttpStatus.CREATED)
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAgentCredentialDto,
  ) {
    return { data: await this.credentials.create(user, dto) };
  }

  @Post(':id/rotate')
  @ApiOperation({
    summary:
      'Xoay vòng token (token cũ hết hiệu lực ngay); token mới hiện một lần',
  })
  @ApiDataResponse(AgentCredentialWithTokenDto, HttpStatus.CREATED)
  async rotate(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.credentials.rotate(user, id) };
  }

  @Post(':id/revoke')
  @ApiOperation({
    summary:
      'Thu hồi credential (không xóa). JWT đã cấp còn sống tối đa AGENT_ACCESS_EXPIRES_IN (mặc định 10 phút)',
  })
  @ApiDataResponse(AgentCredentialResponseDto, HttpStatus.CREATED)
  async revoke(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.credentials.revoke(user, id) };
  }
}

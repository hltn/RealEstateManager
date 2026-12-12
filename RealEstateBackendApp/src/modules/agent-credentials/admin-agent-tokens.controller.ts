import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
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
} from '../../common/decorators/api-response.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { IdempotencyService } from '../../common/services/idempotency.service';
import { AdminOnly } from '../crm/common/access/admin-only.decorator';
import { runCrmIdempotent } from '../crm/common/idempotency.helper';
import { AgentCredentialsService } from './agent-credentials.service';
import {
  AgentCredentialResponseDto,
  AgentCredentialWithTokenDto,
  CreateAgentCredentialDto,
  UpdateAgentCredentialDto,
} from './dtos/agent-credential.dto';

const NOT_FOUND_DOC =
  'AGENT_CREDENTIAL_NOT_FOUND (cả khi token tồn tại nhưng thuộc người khác)';

/**
 * Admin quản lý token của tài khoản khác (đọc role theo DB qua `ActiveAdminGuard`). Nằm trong danh sách cấm cứng của
 * chính sách agent (`/users`), nên JWT của AI không gọi được dù chủ token là Admin.
 */
@ApiTags('Agent tokens')
@ApiBearerAuth()
@AdminOnly()
@Controller('users/:userId/agent-tokens')
export class AdminAgentTokensController {
  constructor(
    private readonly credentials: AgentCredentialsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  @ApiOperation({ summary: '[Admin] Danh sách token AI của một tài khoản' })
  @ApiPaginatedResponse(AgentCredentialResponseDto)
  list(
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.credentials.list(userId, query);
  }

  @Post()
  @ApiOperation({
    summary:
      '[Admin] Tạo token AI cho một tài khoản có vai trò CRM. Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(AgentCredentialWithTokenDto, HttpStatus.CREATED)
  @ApiResponse({
    status: 409,
    description:
      'AGENT_CREDENTIAL_LIMIT_EXCEEDED | AGENT_CREDENTIAL_NAME_TAKEN | AGENT_CREDENTIAL_OWNER_INVALID',
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Body() dto: CreateAgentCredentialDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      // Gắn userId vào route để cùng một key dùng cho hai tài khoản khác nhau không phát lại nhầm response.
      `POST /users/${userId}/agent-tokens`,
      idempotencyKey,
      async () => ({ data: await this.credentials.create(user, userId, dto) }),
    );
  }

  @Patch(':id')
  @ApiOperation({ summary: '[Admin] Sửa token của một tài khoản' })
  @ApiDataResponse(AgentCredentialResponseDto)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateAgentCredentialDto,
  ) {
    return { data: await this.credentials.update(user, userId, id, dto) };
  }

  @Post(':id/rotate')
  @ApiOperation({ summary: '[Admin] Xoay vòng token của một tài khoản' })
  @ApiDataResponse(AgentCredentialWithTokenDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async rotate(
    @CurrentUser() user: JwtPayload,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.credentials.rotate(user, userId, id) };
  }

  @Post(':id/enable')
  @ApiOperation({ summary: '[Admin] Bật lại token của một tài khoản' })
  @ApiDataResponse(AgentCredentialResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async enable(
    @CurrentUser() user: JwtPayload,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.credentials.setEnabled(user, userId, id, true) };
  }

  @Post(':id/disable')
  @ApiOperation({ summary: '[Admin] Tắt token của một tài khoản' })
  @ApiDataResponse(AgentCredentialResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async disable(
    @CurrentUser() user: JwtPayload,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return {
      data: await this.credentials.setEnabled(user, userId, id, false),
    };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '[Admin] Xóa (mềm) token của một tài khoản' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Param('id', ParseObjectIdPipe) id: string,
  ): Promise<void> {
    return this.credentials.remove(user, userId, id);
  }
}

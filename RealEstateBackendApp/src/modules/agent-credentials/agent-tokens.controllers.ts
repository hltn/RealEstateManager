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
import { Roles } from '../../common/decorators/roles.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { CRM_ROLES } from '../../common/enums/user-role.enum';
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
 * Hai controller mỏng cùng gọi `AgentCredentialsService`: chỉ khác cách xác định chủ token. `me` lấy chủ từ JWT
 * (không có tham số chủ để giả mạo); `admin` lấy từ đường dẫn và chỉ Admin vào được. Cả hai nằm trong danh sách
 * cấm cứng của chính sách Agent (`agent-scope-policy`), nên AI không tự quản lý token của mình.
 */
@ApiTags('Agent tokens')
@ApiBearerAuth()
@Roles(...CRM_ROLES)
@Controller('me/agent-tokens')
export class MeAgentTokensController {
  constructor(
    private readonly credentials: AgentCredentialsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Danh sách token AI của tôi (không trả token/hash, chỉ tiền tố)',
  })
  @ApiPaginatedResponse(AgentCredentialResponseDto)
  list(@CurrentUser() user: JwtPayload, @Query() query: PaginationQueryDto) {
    return this.credentials.list(user.sub, query);
  }

  @Post()
  @ApiOperation({
    summary:
      'Tạo token AI cho tôi (tối đa 10, tên không trùng). Token chỉ hiện một lần trong response. Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(AgentCredentialWithTokenDto, HttpStatus.CREATED)
  @ApiResponse({
    status: 409,
    description:
      'AGENT_CREDENTIAL_LIMIT_EXCEEDED | AGENT_CREDENTIAL_NAME_TAKEN',
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAgentCredentialDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      'POST /me/agent-tokens',
      idempotencyKey,
      async () => ({
        data: await this.credentials.create(user, user.sub, dto),
      }),
    );
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Sửa tên/mô tả/scope/hạn dùng token của tôi' })
  @ApiDataResponse(AgentCredentialResponseDto)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateAgentCredentialDto,
  ) {
    return { data: await this.credentials.update(user, user.sub, id, dto) };
  }

  @Post(':id/rotate')
  @ApiOperation({
    summary:
      'Xoay vòng token (token cũ hết hiệu lực ngay); token mới hiện một lần',
  })
  @ApiDataResponse(AgentCredentialWithTokenDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async rotate(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.credentials.rotate(user, user.sub, id) };
  }

  @Post(':id/enable')
  @ApiOperation({ summary: 'Bật lại token' })
  @ApiDataResponse(AgentCredentialResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async enable(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return {
      data: await this.credentials.setEnabled(user, user.sub, id, true),
    };
  }

  @Post(':id/disable')
  @ApiOperation({
    summary:
      'Tắt token (đảo ngược được). JWT đã cấp còn sống tối đa AGENT_ACCESS_EXPIRES_IN (mặc định 10 phút)',
  })
  @ApiDataResponse(AgentCredentialResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  async disable(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return {
      data: await this.credentials.setEnabled(user, user.sub, id, false),
    };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Xóa (mềm) token của tôi' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: NOT_FOUND_DOC })
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ): Promise<void> {
    return this.credentials.remove(user, user.sub, id);
  }
}

/** Admin quản lý token của tài khoản khác (đọc role theo DB qua `ActiveAdminGuard`). */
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

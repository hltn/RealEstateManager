import {
  Body,
  Controller,
  Headers,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiDataResponse } from '../../../common/decorators/api-response.decorators';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CRM_ROLES } from '../../../common/enums/user-role.enum';
import { CrmFeatureGuard } from '../../../common/guards/crm-feature.guard';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { runCrmIdempotent } from '../common/idempotency.helper';
import { AiRemindersService } from './ai-reminders.service';
import {
  CreateReminderDto,
  ReminderResponseDto,
} from './dtos/create-reminder.dto';

/**
 * Nhắc việc do trợ lý AI tạo cho nhân viên (Giai đoạn 1 chăm sóc khách bằng AI). Chỉ JWT đổi từ Agent credential có scope
 * `PROPOSE` gọi được (bảng `agent-scope-policy`); người dùng thường nhận 403 `INSUFFICIENT_ROLE`.
 */
@ApiTags('CRM - Reminders')
@ApiBearerAuth()
@UseGuards(CrmFeatureGuard)
@Controller('crm/reminders')
export class RemindersController {
  constructor(
    private readonly aiReminders: AiRemindersService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post()
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'AI tạo nhắc việc cho nhân viên về một khách (chỉ thông báo nhân viên, không ghi nhật ký, không sửa khách). Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(ReminderResponseDto, HttpStatus.CREATED)
  @ApiResponse({
    status: 400,
    description: 'USER_NOT_ASSIGNABLE | VALIDATION_FAILED',
  })
  @ApiResponse({ status: 409, description: 'AI_REMINDER_LIMIT_EXCEEDED' })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateReminderDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      'POST /crm/reminders',
      idempotencyKey,
      async () => ({ data: await this.aiReminders.create(user, dto) }),
    );
  }
}

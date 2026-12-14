import {
  Body,
  Controller,
  Headers,
  HttpStatus,
  Param,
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
import { ParseObjectIdPipe } from '../../../common/pipes/parse-object-id.pipe';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { runCrmIdempotent } from '../common/idempotency.helper';
import {
  RecordWorkflowStepDto,
  WorkflowStepResponseDto,
} from './dtos/workflow-step.dto';
import {
  CreateWorkflowAppointmentDto,
  WorkflowAppointmentResponseDto,
} from './dtos/workflow-appointment.dto';
import { WorkflowAppointmentsService } from './workflow-appointments.service';
import { WorkflowStepsService } from './workflow-steps.service';

/**
 * Agent ghi bước chăm theo workflow trên một khách (tài liệu 03, mục 3.7). Chỉ JWT của Agent credential (scope
 * `PROPOSE`); người dùng thường gọi sẽ nhận 403 `INSUFFICIENT_ROLE`.
 */
@ApiTags('CRM - Customer workflow')
@ApiBearerAuth()
@UseGuards(CrmFeatureGuard)
@Controller('crm/customers/:id/workflow')
export class WorkflowStepsController {
  constructor(
    private readonly steps: WorkflowStepsService,
    private readonly workflowAppointments: WorkflowAppointmentsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Post('steps')
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'AI ghi một bước chăm theo workflow: nhắc nhân viên nhắn khách (NOTIFY_STAFF, thông báo cả nhóm chăm sóc, có thể hẹn giờ) hoặc báo đã tự nhắn (SENT_BY_AGENT, chế độ AUTO). Ghi nhật ký AGENT_NOTICE, không làm mới "lần chăm gần nhất". Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(WorkflowStepResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 403, description: 'AGENT_NOT_WORKFLOW_OWNER' })
  @ApiResponse({
    status: 409,
    description:
      'AGENT_CARE_NOT_ENABLED | AGENT_MODE_MISMATCH | AGENT_AUTO_UNAVAILABLE | WORKFLOW_STEP_INVALID | WORKFLOW_STEP_DUPLICATED | AI_REMINDER_LIMIT_EXCEEDED',
  })
  recordStep(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: RecordWorkflowStepDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      `POST /crm/customers/${id}/workflow/steps`,
      idempotencyKey,
      async () => ({ data: await this.steps.recordStep(user, id, dto) }),
    );
  }

  @Post('appointments')
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'AI tạo lịch hẹn gặp khách ở nút MEETING của workflow (scope WRITE_APPOINTMENT). Một transaction: lịch hẹn (luật lịch hẹn hiện có, người thực hiện mặc định là người chăm chính) + tiến độ + nhật ký AGENT_NOTICE + thông báo cả nhóm chăm sóc + audit nguồn AI. Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(WorkflowAppointmentResponseDto, HttpStatus.CREATED)
  @ApiResponse({
    status: 400,
    description: 'VALIDATION_FAILED, USER_NOT_ASSIGNABLE',
  })
  @ApiResponse({ status: 403, description: 'AGENT_NOT_WORKFLOW_OWNER' })
  @ApiResponse({
    status: 409,
    description:
      'AGENT_CARE_NOT_ENABLED | WORKFLOW_STEP_INVALID (nút không phải MEETING hoặc không đi tới được) | WORKFLOW_STEP_DUPLICATED',
  })
  createAppointment(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: CreateWorkflowAppointmentDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      `POST /crm/customers/${id}/workflow/appointments`,
      idempotencyKey,
      async () => ({
        data: await this.workflowAppointments.createAppointment(user, id, dto),
      }),
    );
  }
}

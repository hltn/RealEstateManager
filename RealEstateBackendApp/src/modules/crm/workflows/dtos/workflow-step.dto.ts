import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Trim } from '../../../../common/decorators/trim.decorator';
import {
  CONDITION_CODE_PATTERN,
  NODE_CODE_PATTERN,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from '../workflow.constants';

/** Độ dài tối đa nội dung cần nhắn / đã nhắn khách (kịch bản workflow có thể dài hơn một nhắc việc thường). */
export const WORKFLOW_STEP_TEXT_MAX_LENGTH = 2000;

/** Cách gửi nhận trên đường dây: `NOTIFY_STAFF` được lưu thành `NOTIFIED` trong tiến độ. */
export enum WorkflowStepDelivery {
  NOTIFY_STAFF = 'NOTIFY_STAFF',
  SENT_BY_AGENT = 'SENT_BY_AGENT',
}

/** Loại bước agent ghi qua `workflow/steps` (bước hẹn gặp đi qua route `workflow/appointments`). */
export enum WorkflowStepKind {
  CARE_MESSAGE = WorkflowVisitedKind.CARE_MESSAGE,
  REMINDER = WorkflowVisitedKind.REMINDER,
}

/**
 * Thân `POST /crm/customers/:id/workflow/steps` (tài liệu 03, mục 3.7). Chỉ nhận trường khai báo
 * (`forbidNonWhitelisted`); `scheduledAt` là GIỜ NHẮN KHÁCH, khác lịch hẹn gặp khách.
 */
export class RecordWorkflowStepDto {
  @ApiProperty({
    example: 'N02',
    description: 'Nút đích, phải nằm trong nextNodes',
  })
  @IsString()
  @Matches(NODE_CODE_PATTERN, { message: 'nodeCode không hợp lệ' })
  nodeCode: string;

  @ApiProperty({ enum: WorkflowStepKind })
  @IsEnum(WorkflowStepKind)
  kind: WorkflowStepKind;

  @ApiProperty({
    enum: WorkflowStepDelivery,
    description:
      'NOTIFY_STAFF: nhắc nhân viên (chế độ NOTIFY). SENT_BY_AGENT: agent báo đã tự nhắn khách (chế độ AUTO, chưa khả dụng ở v1)',
  })
  @IsEnum(WorkflowStepDelivery)
  delivery: WorkflowStepDelivery;

  @ApiProperty({
    maxLength: WORKFLOW_STEP_TEXT_MAX_LENGTH,
    description:
      'Nội dung cần nhắn khách (NOTIFY) hoặc đã nhắn khách (AUTO), nguyên văn',
  })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(WORKFLOW_STEP_TEXT_MAX_LENGTH)
  // Cho xuống dòng/tab (tin nhắn nhiều dòng), chặn các ký tự điều khiển khác.
  // eslint-disable-next-line no-control-regex
  @Matches(/^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+$/, {
    message: 'text chỉ gồm văn bản thuần',
  })
  text: string;

  @ApiPropertyOptional({
    description:
      'Giờ nhắn khách (ISO 8601). Ở tương lai (tối đa 90 ngày) thì thông báo đến đúng giờ đó; vắng mặt thì gửi ngay. Không dùng cho SENT_BY_AGENT',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledAt?: string;

  @ApiPropertyOptional({ example: 'N01#da-nghe-may' })
  @IsOptional()
  @IsString()
  @Matches(CONDITION_CODE_PATTERN, { message: 'conditionCode không hợp lệ' })
  conditionCode?: string;
}

export class WorkflowStepNextNodeDto {
  @ApiProperty() nodeCode: string;
  @ApiProperty() title: string;
  @ApiProperty() kind: string;
  @ApiPropertyOptional() conditionCode?: string;
}

export class WorkflowStepNoticeDto {
  @ApiProperty({
    enum: ['IMMEDIATE', 'SCHEDULED', 'NONE'],
    description:
      'IMMEDIATE: đã gửi thông báo. SCHEDULED: sẽ gửi lúc fireAt. NONE: không gửi (agent tự nhắn khách)',
  })
  mode: 'IMMEDIATE' | 'SCHEDULED' | 'NONE';
  @ApiPropertyOptional() reminderId?: string;
  @ApiPropertyOptional() fireAt?: string;
}

export class WorkflowStepResponseDto {
  @ApiProperty() nodeCode: string;
  @ApiProperty({ enum: WorkflowVisitedKind }) kind: WorkflowVisitedKind;
  @ApiProperty({ enum: WorkflowVisitedDelivery })
  delivery: WorkflowVisitedDelivery;
  @ApiProperty({ description: 'Nút hiện tại của khách sau bước này' })
  currentNode: string;
  @ApiProperty() careLogId: string;
  @ApiProperty({ type: WorkflowStepNoticeDto }) notice: WorkflowStepNoticeDto;
  @ApiProperty({ type: [WorkflowStepNextNodeDto] })
  nextNodes: WorkflowStepNextNodeDto[];
}

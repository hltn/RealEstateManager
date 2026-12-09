import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';
import { CreateAppointmentDto } from '../../appointments/dtos/appointment.dto';
import {
  CONDITION_CODE_PATTERN,
  NODE_CODE_PATTERN,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from '../workflow.constants';
import { WorkflowStepNextNodeDto } from './workflow-step.dto';

/**
 * Thân `POST /crm/customers/:id/workflow/appointments` (tài liệu 03, mục 3.7). Dùng lại ĐÚNG các trường và luật kiểm của
 * DTO tạo lịch hẹn hiện có (giờ, nơi hẹn, ghi chú, người thực hiện, dự án, nhắc trước), chỉ bỏ `customerId` (đã nằm trên
 * đường dẫn) và `assigneeId` (trường cũ đã deprecated, AI chỉ dùng `assigneeIds`). Không gửi `assigneeIds` thì người thực
 * hiện là người chăm chính của khách.
 */
export class CreateWorkflowAppointmentDto extends OmitType(
  CreateAppointmentDto,
  ['customerId', 'assigneeId'] as const,
) {
  @ApiProperty({
    example: 'N07',
    description: 'Nút hẹn gặp (kind MEETING), phải nằm trong nextNodes',
  })
  @IsString()
  @Matches(NODE_CODE_PATTERN, { message: 'nodeCode không hợp lệ' })
  nodeCode: string;

  @ApiPropertyOptional({
    example: 'N06#dong-y',
    description: 'Mã điều kiện của cạnh, khi có nhiều cạnh tới cùng nút',
  })
  @IsOptional()
  @IsString()
  @Matches(CONDITION_CODE_PATTERN, { message: 'conditionCode không hợp lệ' })
  conditionCode?: string;
}

export class WorkflowAppointmentNoticeDto {
  @ApiProperty({
    enum: ['IMMEDIATE', 'NONE'],
    description:
      'IMMEDIATE: đã báo cho nhóm chăm sóc. NONE: không có ai để báo (nhóm rỗng)',
  })
  mode: 'IMMEDIATE' | 'NONE';
}

export class WorkflowAppointmentResponseDto {
  @ApiProperty() nodeCode: string;
  @ApiProperty({ enum: WorkflowVisitedKind })
  kind: WorkflowVisitedKind.APPOINTMENT;
  @ApiProperty({ enum: WorkflowVisitedDelivery })
  delivery: WorkflowVisitedDelivery.NONE;
  @ApiProperty({ description: 'Nút hiện tại của khách sau bước này' })
  currentNode: string;
  @ApiProperty() appointmentId: string;
  @ApiProperty() startAt: string;
  @ApiPropertyOptional({ nullable: true, type: String }) endAt: string | null;
  @ApiProperty({ type: [String] }) assigneeIds: string[];
  @ApiProperty({ description: 'Nhật ký AGENT_NOTICE ghi kèm' })
  careLogId: string;
  @ApiProperty({ type: WorkflowAppointmentNoticeDto })
  notice: WorkflowAppointmentNoticeDto;
  @ApiProperty({ type: [WorkflowStepNextNodeDto] })
  nextNodes: WorkflowStepNextNodeDto[];
}

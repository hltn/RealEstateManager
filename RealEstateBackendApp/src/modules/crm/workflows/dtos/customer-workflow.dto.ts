import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsMongoId,
  IsOptional,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  WorkflowEffectiveMode,
  WorkflowProgressEndedReason,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from '../workflow.constants';
import {
  WorkflowResponseDto,
  WorkflowVersionDetailResponseDto,
} from './workflow.dto';

/**
 * Thân `PUT /crm/customers/:id/agent-care`. Mọi trường tùy chọn (chỉ gửi cái cần đổi), hình dạng khớp
 * `SetAgentCareInput` của prototype `stnd-crm-unified`. `workflowId: null` là bỏ workflow (đang bật thì tắt luôn).
 */
export class SetAgentCareDto {
  @ApiPropertyOptional({ description: 'Bật/tắt theo dõi bằng workflow' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Workflow của người gọi (đã công bố, chưa lưu trữ); null để bỏ workflow',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsMongoId()
  workflowId?: string | null;

  @ApiPropertyOptional({
    description:
      'Cho agent tự gửi cho khách. Chỉ được LƯU; chưa có tác dụng khi tính năng tự gửi chưa khả dụng (chế độ luôn NOTIFY)',
  })
  @IsOptional()
  @IsBoolean()
  autoSend?: boolean;
}

/** Thân `POST /crm/customers/:id/agent-care/switch-version`. Bỏ trống = bản công bố mới nhất. */
export class SwitchWorkflowVersionDto {
  @ApiPropertyOptional({
    description: 'Số hiệu bản đã công bố; mặc định mới nhất',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class CustomerAgentCareDto {
  @ApiProperty() enabled: boolean;
  @ApiProperty({ nullable: true, type: String }) workflowId: string | null;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Tên workflow đang gán (chỉ tên, không lộ nút/bước). Ai xem được khách đều thấy, vì đã đọc được workflow của khách qua GET .../workflow',
  })
  workflowName?: string | null;
  @ApiProperty({ nullable: true, type: Number }) version: number | null;
  @ApiProperty() autoSend: boolean;
}

export class WorkflowVisitedResponseDto {
  @ApiProperty({ example: 'N03' }) nodeCode: string;
  @ApiProperty() at: string;
  @ApiProperty({ enum: WorkflowVisitedKind }) kind: WorkflowVisitedKind;
  @ApiProperty({ enum: WorkflowVisitedDelivery })
  delivery: WorkflowVisitedDelivery;
  @ApiPropertyOptional() scheduledAt?: string;
  @ApiPropertyOptional() appointmentId?: string;
  @ApiProperty() text: string;
  @ApiPropertyOptional() conditionCode?: string;
  @ApiPropertyOptional() careLogId?: string;
  @ApiPropertyOptional() byCredentialId?: string;
  @ApiPropertyOptional() tokenName?: string;
}

export class CustomerWorkflowProgressResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() customerId: string;
  @ApiProperty() workflowId: string;
  @ApiProperty() version: number;
  @ApiProperty() currentNode: string;
  @ApiProperty({ type: [WorkflowVisitedResponseDto] })
  visited: WorkflowVisitedResponseDto[];
  @ApiProperty() startedAt: string;
  @ApiProperty({ nullable: true, type: String }) endedAt: string | null;
  @ApiProperty({ enum: WorkflowProgressEndedReason, nullable: true })
  endedReason: WorkflowProgressEndedReason | null;
}

export class CustomerWorkflowStateDto {
  @ApiProperty({
    enum: ['OFF', 'NO_WORKFLOW', 'RUNNING'],
    description:
      'OFF: không theo dõi. NO_WORKFLOW: đang bật nhưng thiếu workflow/bản/tiến độ. RUNNING: đang chạy (xem `progress`)',
  })
  kind: 'OFF' | 'NO_WORKFLOW' | 'RUNNING';
}

export class NextNodeResponseDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Cạnh đi ra từ nút hiện tại',
  })
  edge: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Nút đích',
  })
  node: Record<string, unknown>;
}

/**
 * Tổng hợp workflow của một khách (`GET /crm/customers/:id/workflow`). Ai xem được khách đều đọc được (kể cả
 * agent có scope READ); quyền THAO TÁC tách riêng: `canEdit` (phụ trách chính) và `canAct` (chủ workflow).
 */
export class CustomerWorkflowViewDto {
  @ApiProperty({ type: CustomerAgentCareDto }) agentCare: CustomerAgentCareDto;
  @ApiProperty({ type: CustomerWorkflowStateDto })
  state: CustomerWorkflowStateDto;
  @ApiProperty({ type: WorkflowResponseDto, nullable: true })
  workflow: WorkflowResponseDto | null;
  @ApiProperty({
    type: WorkflowVersionDetailResponseDto,
    nullable: true,
    description: 'Bản khách đang chạy (đúng số hiệu đã gắn)',
  })
  version: WorkflowVersionDetailResponseDto | null;
  @ApiProperty({ type: CustomerWorkflowProgressResponseDto, nullable: true })
  progress: CustomerWorkflowProgressResponseDto | null;
  @ApiProperty({ type: [NextNodeResponseDto] })
  nextNodes: NextNodeResponseDto[];
  @ApiProperty({
    enum: WorkflowEffectiveMode,
    description:
      'Chế độ hiệu lực tính mỗi request. Agent đọc để chọn `delivery` đúng',
  })
  effectiveMode: WorkflowEffectiveMode;
  @ApiProperty({ description: 'Có bản công bố mới hơn bản khách đang chạy' })
  hasNewerVersion: boolean;
  @ApiProperty({ nullable: true, type: Number }) latestVersion: number | null;
  @ApiProperty({ description: 'Người gọi là phụ trách chính của khách' })
  canEdit: boolean;
  @ApiProperty({
    description:
      'Người gọi (hoặc chủ token) sở hữu workflow đang gắn: agent chỉ ghi được bước khi true',
  })
  canAct: boolean;
  @ApiProperty({ nullable: true, type: String }) readOnlyReason: string | null;
  @ApiProperty({
    type: [CustomerWorkflowProgressResponseDto],
    description: 'Tiến độ đã đóng, mới đóng trước (tối đa 20)',
  })
  closedProgress: CustomerWorkflowProgressResponseDto[];
}

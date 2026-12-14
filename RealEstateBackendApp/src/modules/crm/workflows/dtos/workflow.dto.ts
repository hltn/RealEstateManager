import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto';
import {
  WorkflowStatus,
  WorkflowVersionStatus,
  WorkflowWarningCode,
} from '../workflow.constants';

export class ListWorkflowsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: WorkflowStatus,
    description:
      'Lọc theo trạng thái. Bỏ trống: chỉ DRAFT và ACTIVE (workflow đã lưu trữ ẩn như xóa mềm); ARCHIVED để xem workflow đã lưu trữ',
  })
  @IsOptional()
  @IsEnum(WorkflowStatus)
  status?: WorkflowStatus;
}

export class WorkflowSourceResponseDto {
  @ApiPropertyOptional({ nullable: true, example: 'care-workflow-simona.json' })
  fileName: string | null;

  @ApiProperty({ description: 'SHA-256 (hex) của nội dung file đã tải lên' })
  sha256: string;

  @ApiProperty({ example: 48213 })
  sizeBytes: number;
}

export class WorkflowWarningResponseDto {
  @ApiProperty({ example: '/nodes/3', description: 'JSON pointer (RFC 6901)' })
  path: string;

  @ApiProperty({ enum: WorkflowWarningCode })
  code: WorkflowWarningCode;

  @ApiProperty()
  message: string;
}

/** Tóm tắt một bản (không kèm đồ thị) để liệt kê lịch sử bản mà không kéo cả 2 MB mỗi bản. */
export class WorkflowVersionSummaryResponseDto {
  @ApiProperty({ example: 2 })
  version: number;

  @ApiProperty({ enum: WorkflowVersionStatus })
  status: WorkflowVersionStatus;

  @ApiProperty({ example: 71 })
  nodeCount: number;

  @ApiProperty({ example: 91 })
  edgeCount: number;

  @ApiProperty({ example: 0 })
  warningCount: number;

  @ApiProperty({ type: WorkflowSourceResponseDto })
  source: WorkflowSourceResponseDto;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true })
  publishedAt: Date | null;
}

/** Một bản kèm đồ thị đã chuẩn hóa (hình dạng khớp `WorkflowNode`/`WorkflowEdge` của prototype). */
export class WorkflowVersionDetailResponseDto extends WorkflowVersionSummaryResponseDto {
  @ApiProperty({ example: 'N01' })
  startNode: string;

  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description:
      'Nút: code, title, kind, stage, goal, steps[], templates[], notes, situations[], dayOffset, channel',
  })
  nodes: Record<string, unknown>[];

  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description:
      'Cạnh: from, to, label, order, condition{code,text,afterMinutes,afterDays}',
  })
  edges: Record<string, unknown>[];

  @ApiProperty({ type: [WorkflowWarningResponseDto] })
  warnings: WorkflowWarningResponseDto[];
}

export class WorkflowResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'Chăm sóc nhà đầu tư Simona' })
  name: string;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiProperty({ enum: WorkflowStatus })
  status: WorkflowStatus;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Bản đang công bố; null khi chưa công bố bản nào',
  })
  currentVersion: number | null;

  @ApiProperty({ description: 'Số hiệu bản lớn nhất đã tải lên' })
  lastVersion: number;

  @ApiProperty({
    description:
      'Có bản xem trước chờ công bố (bản mới nhất chưa công bố, workflow chưa lưu trữ)',
  })
  hasPreview: boolean;

  @ApiPropertyOptional({ nullable: true })
  archivedAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class WorkflowDetailResponseDto extends WorkflowResponseDto {
  @ApiPropertyOptional({
    type: WorkflowVersionDetailResponseDto,
    nullable: true,
    description: 'Bản đang công bố (khách mới được gắn bản này)',
  })
  current: WorkflowVersionDetailResponseDto | null;

  @ApiPropertyOptional({
    type: WorkflowVersionDetailResponseDto,
    nullable: true,
    description: 'Bản xem trước chờ công bố (kèm cảnh báo kiểm tra)',
  })
  preview: WorkflowVersionDetailResponseDto | null;

  @ApiProperty({
    type: [WorkflowVersionSummaryResponseDto],
    description: 'Mọi bản, mới nhất trước (không kèm đồ thị)',
  })
  versions: WorkflowVersionSummaryResponseDto[];
}

export class WorkflowGuideFileResponseDto {
  @ApiProperty({
    example: 'schema',
    enum: ['schema', 'sample', 'error-sample'],
  })
  key: string;

  @ApiProperty({ example: 'care-workflow.schema.json' })
  fileName: string;

  @ApiProperty()
  description: string;

  @ApiProperty({
    example: '/api/v1/crm/workflows/guide/files/schema',
    description: 'Đường dẫn tải (cần đăng nhập)',
  })
  downloadPath: string;
}

export class WorkflowGuideResponseDto {
  @ApiProperty({ example: 1 })
  schemaVersion: number;

  @ApiProperty({
    example: { maxNodes: 200, maxEdges: 500, maxFileBytes: 2097152 },
  })
  limits: { maxNodes: number; maxEdges: number; maxFileBytes: number };

  @ApiProperty({ type: [String], example: ['TASK', 'CALL', 'MEETING'] })
  nodeKinds: string[];

  @ApiProperty({
    description:
      'Prompt dán cho AI của người dùng để chuyển tài liệu nguồn sang JSON; đính kèm kèm JSON Schema',
  })
  prompt: string;

  @ApiProperty({ type: [WorkflowGuideFileResponseDto] })
  files: WorkflowGuideFileResponseDto[];
}

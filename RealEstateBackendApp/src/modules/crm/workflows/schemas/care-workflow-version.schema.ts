import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  CARE_WORKFLOW_VERSIONS_COLLECTION,
  WorkflowVersionStatus,
} from '../workflow.constants';
import type {
  WorkflowEdge,
  WorkflowNode,
  WorkflowWarning,
} from '../workflow.types';

/** File gốc người dùng tải lên, giữ để đối chiếu và nhận ra việc tải lại cùng một file. */
@Schema({ _id: false })
export class CareWorkflowSource {
  @Prop({ type: String, default: null })
  fileName: string | null;

  /** SHA-256 của nội dung file (hex), tính trên chính byte đã nhận. */
  @Prop({ required: true })
  sha256: string;

  @Prop({ type: Number, required: true })
  sizeBytes: number;
}
const CareWorkflowSourceSchema =
  SchemaFactory.createForClass(CareWorkflowSource);

/**
 * Một bản (version) của workflow. Bản DRAFT còn thay được bằng cách tải bản mới; bản PUBLISHED BẤT BIẾN: khách đã
 * gắn `version` nào thì đọc đúng đồ thị đó mãi, nên không bao giờ ghi đè hay xóa bản đã công bố.
 *
 * `nodes`/`edges` lưu nguyên đồ thị đã chuẩn hóa dưới dạng Mixed: hình dạng đã được `validateWorkflowFile` bảo đảm
 * (JSON Schema là nguồn duy nhất), mô tả lại từng trường bằng Mongoose sẽ thành nguồn thứ hai và dễ lệch.
 */
@Schema({ timestamps: true, collection: CARE_WORKFLOW_VERSIONS_COLLECTION })
export class CareWorkflowVersion {
  @Prop({ type: Types.ObjectId, required: true })
  workflowId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  version: number;

  @Prop({
    type: String,
    enum: Object.values(WorkflowVersionStatus),
    default: WorkflowVersionStatus.DRAFT,
  })
  status: WorkflowVersionStatus;

  @Prop({ type: String, required: true })
  startNode: string;

  @Prop({ type: [Object], default: [] })
  nodes: WorkflowNode[];

  @Prop({ type: [Object], default: [] })
  edges: WorkflowEdge[];

  /** Cảnh báo không chặn lúc tải lên (nút mồ côi, thiếu nút kết thúc...). */
  @Prop({ type: [Object], default: [] })
  warnings: WorkflowWarning[];

  @Prop({ type: CareWorkflowSourceSchema, required: true })
  source: CareWorkflowSource;

  @Prop({ type: Types.ObjectId, required: true })
  createdBy: Types.ObjectId;

  @Prop({ type: Date, default: null })
  publishedAt: Date | null;

  @Prop({ type: Types.ObjectId, default: null })
  publishedBy: Types.ObjectId | null;

  createdAt: Date;
  updatedAt: Date;
}

export type CareWorkflowVersionDocument = HydratedDocument<CareWorkflowVersion>;

export const CareWorkflowVersionSchema =
  SchemaFactory.createForClass(CareWorkflowVersion);

// Mỗi workflow có số bản duy nhất; cũng là chỉ mục để đọc đúng bản khách đã gắn.
CareWorkflowVersionSchema.index(
  { workflowId: 1, version: 1 },
  { unique: true },
);

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  CUSTOMER_WORKFLOW_PROGRESS_COLLECTION,
  WorkflowProgressEndedReason,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from '../workflow.constants';

/** Một lần đi qua nút (nhật ký hành trình). `nodeCode` là mã nút trong bản workflow đã gắn cho khách. */
@Schema({ _id: false })
export class WorkflowVisited {
  @Prop({ required: true })
  nodeCode: string;

  @Prop({ type: Date, required: true })
  at: Date;

  @Prop({
    type: String,
    enum: Object.values(WorkflowVisitedKind),
    required: true,
  })
  kind: WorkflowVisitedKind;

  @Prop({
    type: String,
    enum: Object.values(WorkflowVisitedDelivery),
    required: true,
  })
  delivery: WorkflowVisitedDelivery;

  @Prop({ type: Date, default: null })
  scheduledAt: Date | null;

  @Prop({ type: Types.ObjectId, default: null })
  appointmentId: Types.ObjectId | null;

  @Prop({ type: String, default: '', maxlength: 5000 })
  text: string;

  /** Mã điều kiện của cạnh đã đi vào nút này; null với nút bắt đầu. */
  @Prop({ type: String, default: null })
  conditionCode: string | null;

  @Prop({ type: Types.ObjectId, default: null })
  careLogId: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  byCredentialId: Types.ObjectId | null;

  /** Tên token AI lúc ghi (bản chụp: token đổi tên sau không làm sai lịch sử). */
  @Prop({ type: String, default: null })
  tokenName: string | null;
}
const WorkflowVisitedSchema = SchemaFactory.createForClass(WorkflowVisited);

/**
 * Tiến độ chạy workflow của MỘT khách. Mỗi khách chỉ có tối đa một dòng đang mở (`endedAt = null`); đổi workflow,
 * tắt theo dõi hoặc đổi người chăm chính thì đóng dòng cũ (`endedReason`) và mở dòng mới, giữ lại lịch sử.
 *
 * `currentNode` lưu tường minh (không suy ra từ phần tử cuối của `visited`) vì đồ thị có vòng và nút hiện tại
 * có thể chưa có bản ghi hành động nào.
 */
@Schema({ timestamps: true, collection: CUSTOMER_WORKFLOW_PROGRESS_COLLECTION })
export class CustomerWorkflowProgress {
  @Prop({ type: Types.ObjectId, required: true })
  customerId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  workflowId: Types.ObjectId;

  /** Bản workflow gắn cố định cho khách; bản mới công bố sau đó không tự áp. */
  @Prop({ type: Number, required: true, min: 1 })
  version: number;

  @Prop({ type: Types.ObjectId, required: true })
  assignedBy: Types.ObjectId;

  @Prop({ required: true })
  currentNode: string;

  @Prop({ type: [WorkflowVisitedSchema], default: [] })
  visited: WorkflowVisited[];

  @Prop({ type: Date, default: null })
  endedAt: Date | null;

  @Prop({
    type: String,
    enum: Object.values(WorkflowProgressEndedReason),
    default: null,
  })
  endedReason: WorkflowProgressEndedReason | null;

  createdAt: Date;
  updatedAt: Date;
}

export type CustomerWorkflowProgressDocument =
  HydratedDocument<CustomerWorkflowProgress>;

export const CustomerWorkflowProgressSchema = SchemaFactory.createForClass(
  CustomerWorkflowProgress,
);

// Một khách chỉ có một dòng đang mở: unique một phần, các dòng đã đóng không bị ràng buộc.
CustomerWorkflowProgressSchema.index(
  { customerId: 1 },
  { unique: true, partialFilterExpression: { endedAt: null } },
);
// Tra khách đang chạy theo một workflow/bản (chặn lưu trữ sai, thống kê).
CustomerWorkflowProgressSchema.index({ workflowId: 1, version: 1 });

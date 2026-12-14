import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  CARE_WORKFLOWS_COLLECTION,
  WorkflowStatus,
} from '../workflow.constants';

/**
 * Phần đầu (header) của một workflow chăm sóc khách. Đồ thị nằm ở `care_workflow_versions`, ở đây chỉ giữ
 * thông tin quản lý: chủ sở hữu, trạng thái, bản đang dùng.
 *
 * Chủ sở hữu là MỘT tài khoản (không chia sẻ): người khác truy cập đều nhận 404, giống token AI.
 * Trạng thái: DRAFT chưa có bản nào công bố, ACTIVE đã có bản công bố, ARCHIVED là lưu trữ (xóa mềm: không hiện
 * trong ô chọn mới, khách đang chạy theo workflow vẫn đọc được bản đã gắn).
 */
@Schema({ timestamps: true, collection: CARE_WORKFLOWS_COLLECTION })
export class CareWorkflow {
  @Prop({ required: true, trim: true, maxlength: 200 })
  name: string;

  @Prop({ type: String, default: null, maxlength: 2000 })
  description: string | null;

  @Prop({ type: Types.ObjectId, required: true })
  ownerId: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(WorkflowStatus),
    default: WorkflowStatus.DRAFT,
  })
  status: WorkflowStatus;

  /** Số hiệu bản đang công bố; null khi chưa công bố bản nào. Khách mới được gắn bản này. */
  @Prop({ type: Number, default: null })
  currentVersion: number | null;

  /**
   * Số hiệu bản lớn nhất đã tạo (kể cả bản nháp). Bộ đếm để cấp số bản kế tiếp bằng `$inc` nguyên tử,
   * hai lần tải lên đồng thời không đụng số.
   */
  @Prop({ type: Number, default: 0 })
  lastVersion: number;

  @Prop({ type: Date, default: null })
  archivedAt: Date | null;

  @Prop({ type: Types.ObjectId, default: null })
  archivedBy: Types.ObjectId | null;

  createdAt: Date;
  updatedAt: Date;
}

export type CareWorkflowDocument = HydratedDocument<CareWorkflow>;

export const CareWorkflowSchema = SchemaFactory.createForClass(CareWorkflow);

// Danh sách của một chủ, lọc theo trạng thái, mới nhất trước.
CareWorkflowSchema.index({ ownerId: 1, status: 1, updatedAt: -1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  AGENT_PROPOSAL_RETENTION_SECONDS,
  AgentProposalKind,
  AgentProposalResultEntity,
  AgentProposalStatus,
} from '../agent-proposal.constants';

/** Thực thể được tạo/sửa khi đề xuất được xác nhận. */
@Schema({ _id: false })
export class AgentProposalResultRef {
  @Prop({
    type: String,
    enum: Object.values(AgentProposalResultEntity),
    required: true,
  })
  entityType: AgentProposalResultEntity;

  @Prop({ type: Types.ObjectId, required: true })
  entityId: Types.ObjectId;
}
const AgentProposalResultRefSchema = SchemaFactory.createForClass(
  AgentProposalResultRef,
);

/**
 * Đề xuất thay đổi do trợ lý AI tạo, chờ nhân viên xác nhận (`agent_proposals`). Chỉ là dữ liệu KỸ THUẬT chờ quyết định:
 * AI không sửa được khách/lịch hẹn; khi nhân viên bấm xác nhận, backend gọi lại đúng service của route người dùng bằng
 * danh tính người đó nên quyền, validate, chuyển trạng thái và audit áp dụng y như họ tự làm.
 *
 * - `payload` đã được validate lúc tạo bằng CHÍNH DTO của route người dùng (đã lọc trường lạ); KHÔNG chứa `customerId`.
 * - `status` chỉ đổi từ PENDING bằng `findOneAndUpdate({ status: PENDING })` nên hai người bấm cùng lúc chỉ một người thắng.
 */
@Schema({ timestamps: true, collection: 'agent_proposals' })
export class AgentProposal {
  @Prop({
    type: String,
    enum: Object.values(AgentProposalKind),
    required: true,
  })
  kind: AgentProposalKind;

  @Prop({ type: Types.ObjectId, required: true })
  customerId: Types.ObjectId;

  @Prop({ type: Object, required: true })
  payload: Record<string, unknown>;

  /** Mô tả một dòng do backend sinh từ payload (vd `Đổi tình trạng khách sang "Quan tâm"`). */
  @Prop({ type: String, required: true })
  summary: string;

  /** Lý do AI đưa ra (văn bản thuần, hiển thị nguyên văn cho nhân viên). */
  @Prop({ type: String, required: true })
  reason: string;

  @Prop({
    type: String,
    enum: Object.values(AgentProposalStatus),
    default: AgentProposalStatus.PENDING,
  })
  status: AgentProposalStatus;

  /** User dịch vụ của Agent credential đã đề xuất, kèm tên chụp lại lúc đó (đổi tên sau không làm lệch lịch sử). */
  @Prop({ type: Types.ObjectId, required: true })
  proposedById: Types.ObjectId;

  @Prop({ type: String, required: true })
  proposedByName: string;

  @Prop({ type: Types.ObjectId, required: true })
  agentCredentialId: Types.ObjectId;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Types.ObjectId, default: null })
  decidedById: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  decidedByName: string | null;

  @Prop({ type: Date, default: null })
  decidedAt: Date | null;

  /** Lý do người quyết định nhập khi từ chối (tùy chọn). */
  @Prop({ type: String, default: null })
  decisionReason: string | null;

  /** `FAILED`: mã lỗi nghiệp vụ gốc (vd `VERSION_CONFLICT`) và thông điệp của nó. */
  @Prop({ type: String, default: null })
  failureCode: string | null;

  @Prop({ type: String, default: null })
  failureMessage: string | null;

  @Prop({ type: AgentProposalResultRefSchema, default: null })
  resultRef: AgentProposalResultRef | null;

  createdAt: Date;
  updatedAt: Date;
}

export type AgentProposalDocument = HydratedDocument<AgentProposal>;
export const AgentProposalSchema = SchemaFactory.createForClass(AgentProposal);

// Đếm trần đang chờ theo (khách, loại) và lọc theo khách.
AgentProposalSchema.index({
  customerId: 1,
  kind: 1,
  status: 1,
  expiresAt: 1,
});
// Danh sách mới nhất trước, lọc theo trạng thái.
AgentProposalSchema.index({ status: 1, createdAt: -1 });
AgentProposalSchema.index({ customerId: 1, createdAt: -1 });
// Dọn dữ liệu kỹ thuật cũ.
AgentProposalSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: AGENT_PROPOSAL_RETENTION_SECONDS },
);

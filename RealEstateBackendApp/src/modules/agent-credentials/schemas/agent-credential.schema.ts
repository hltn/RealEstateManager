import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  AgentCredentialStatus,
  AgentScope,
} from '../agent-credential.constants';

/**
 * Token của một AI harness (Dify, Claude Code...) THUỘC VỀ một tài khoản (`ownerId`). Khi AI đổi token lấy JWT,
 * JWT mang danh tính và role hiện tại của chủ; `scopes` chỉ thu hẹp thêm, không bao giờ nới quá quyền chủ.
 *
 * - `tokenHash` select:false + unique: token thô không bao giờ lưu, chỉ nạp khi đổi token.
 * - Bật/tắt đổi `status` (ACTIVE/DISABLED); xóa là xóa mềm (`deletedAt`) để giữ dấu vết audit.
 * - Tương thích ngược: bản ghi của mô hình cũ không có `ownerId` (null) và còn `serviceUserId`; chúng không bao giờ
 *   khớp truy vấn theo chủ nên tự ngưng dùng, script `007_retire_legacy_agent_credentials` đánh dấu xóa mềm chúng.
 */
@Schema({ collection: 'agent_credentials', timestamps: true })
export class AgentCredential {
  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  /** Chủ token = danh tính khi AI chạy. Null chỉ ở bản ghi mô hình cũ. */
  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  ownerId: Types.ObjectId | null;

  /** Lịch sử của mô hình "user dịch vụ riêng": không dùng nữa, bỏ ở bước dọn cuối (kế hoạch 02, D3). */
  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  serviceUserId: Types.ObjectId | null;

  @Prop({ type: String, required: true, unique: true, select: false })
  tokenHash: string;

  /** Vài ký tự đầu của token, chỉ để hiển thị. */
  @Prop({ type: String, required: true })
  tokenPrefix: string;

  @Prop({
    type: [{ type: String, enum: Object.values(AgentScope) }],
    default: [AgentScope.READ],
  })
  scopes: AgentScope[];

  @Prop({
    type: String,
    enum: Object.values(AgentCredentialStatus),
    default: AgentCredentialStatus.ACTIVE,
    index: true,
  })
  status: AgentCredentialStatus;

  @Prop({ type: Date, default: null })
  expiresAt: Date | null;

  /** Chỉ của mô hình cũ (thu hồi một chiều); luồng mới không ghi. */
  @Prop({ type: Date, default: null })
  revokedAt: Date | null;

  /** Xóa mềm: khác null thì token không còn trong danh sách, không đổi được và không tính vào giới hạn 10 token. */
  @Prop({ type: Date, default: null })
  deletedAt: Date | null;

  @Prop({ type: Date, default: null })
  lastUsedAt: Date | null;

  @Prop({ type: String, default: null })
  lastUsedIp: string | null;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  /** Giới hạn gọi/phút riêng từng token. Mới chỉ để ghi nhận, backend chưa áp dụng. */
  @Prop({ type: Number, default: null })
  rateLimit: number | null;

  createdAt: Date;
  updatedAt: Date;
}

export type AgentCredentialDocument = HydratedDocument<AgentCredential>;

export const AgentCredentialSchema =
  SchemaFactory.createForClass(AgentCredential);

// Danh sách và đếm giới hạn 10 token của một chủ (luôn lọc theo chủ và chưa xóa).
AgentCredentialSchema.index({ ownerId: 1, deletedAt: 1 });

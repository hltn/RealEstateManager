import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  AgentCredentialStatus,
  AgentScope,
} from '../agent-credential.constants';

/**
 * Thông tin xác thực của một AI harness (Dify, Claude Code...). Mỗi credential gắn với đúng một user dịch vụ,
 * nên vai trò và phạm vi nhóm do hệ thống phân quyền hiện có quyết định.
 *
 * - `tokenHash` select:false + unique: token thô không bao giờ lưu, chỉ nạp khi đổi token.
 * - Không xóa: thu hồi chỉ đổi `status`/`revokedAt` để giữ dấu vết.
 */
@Schema({ collection: 'agent_credentials', timestamps: true })
export class AgentCredential {
  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  serviceUserId: Types.ObjectId;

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

  @Prop({ type: Date, default: null })
  revokedAt: Date | null;

  @Prop({ type: Date, default: null })
  lastUsedAt: Date | null;

  @Prop({ type: String, default: null })
  lastUsedIp: string | null;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  /** Giới hạn gọi/phút riêng từng AI. Mới chỉ để ghi nhận, backend chưa áp dụng. */
  @Prop({ type: Number, default: null })
  rateLimit: number | null;

  createdAt: Date;
  updatedAt: Date;
}

export type AgentCredentialDocument = HydratedDocument<AgentCredential>;

export const AgentCredentialSchema =
  SchemaFactory.createForClass(AgentCredential);

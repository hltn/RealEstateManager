import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto';
import { UserStatus } from '../../common/enums/user-status.enum';
import { BusinessException } from '../../common/exceptions/business.exception';
import { ErrorCode } from '../../common/exceptions/error-codes';
import {
  buildPaginationMeta,
  normalizePagination,
} from '../../common/utils/pagination.util';
import { hasCrmRole, rolesOf } from '../../common/utils/user-roles.util';
import { withTransaction } from '../../shared/database/with-transaction.util';
import { diffFields } from '../crm/audit-logs/audit-diff.util';
import {
  CrmAuditAction,
  CrmAuditChange,
  CrmAuditEntityType,
} from '../crm/audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../crm/audit-logs/crm-audit-log.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  agentTokenPrefix,
  AgentCredentialStatus,
  generateAgentToken,
  hashAgentToken,
  MAX_AGENT_CREDENTIALS_PER_OWNER,
} from './agent-credential.constants';
import {
  AgentCredentialResponseDto,
  AgentCredentialWithTokenDto,
  CreateAgentCredentialDto,
  UpdateAgentCredentialDto,
} from './dtos/agent-credential.dto';
import {
  AgentCredential,
  AgentCredentialDocument,
} from './schemas/agent-credential.schema';

/** Trường được ghi vào audit. KHÔNG có `tokenHash`/token (audit không bao giờ chứa bí mật). */
const AUDIT_FIELDS = [
  'name',
  'description',
  'ownerId',
  'scopes',
  'status',
  'expiresAt',
  'rateLimit',
] as const;

const NOT_FOUND_MESSAGE = 'Không tìm thấy token';

/**
 * Token AI THEO TÀI KHOẢN (kế hoạch 02). Mọi hàm nhận `ownerId` làm phạm vi: token không thuộc chủ này (hoặc đã xóa)
 * trả 404 như không tồn tại, nên một người không dò được token của người khác. `actor` chỉ để ghi audit; khi Admin
 * thao tác hộ (`actor.sub !== ownerId`) audit ghi rõ lý do. Mọi ghi nằm trong transaction cùng audit.
 */
@Injectable()
export class AgentCredentialsService {
  constructor(
    @InjectModel(AgentCredential.name)
    private readonly credentialModel: Model<AgentCredentialDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly audit: CrmAuditLogService,
  ) {}

  async list(
    ownerId: string,
    query: PaginationQueryDto,
  ): Promise<{ data: AgentCredentialResponseDto[]; meta: PaginationMetaDto }> {
    await this.assertOwnerExists(ownerId);
    const { page, limit, skip } = normalizePagination(query.page, query.limit);
    const filter = { ownerId: new Types.ObjectId(ownerId), deletedAt: null };
    const [rows, total] = await Promise.all([
      this.credentialModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.credentialModel.countDocuments(filter).exec(),
    ]);
    return {
      data: rows.map((row) => this.toDto(row)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async create(
    actor: JwtPayload,
    ownerId: string,
    dto: CreateAgentCredentialDto,
  ): Promise<AgentCredentialWithTokenDto> {
    const expiresAt = this.parseFutureDate(dto.expiresAt);
    const owner = new Types.ObjectId(ownerId);
    const token = generateAgentToken();

    const created = await withTransaction(this.connection, async (session) => {
      await this.lockOwner(owner, session, { requireEligible: true });
      // Tối đa 10 token nên tải hết tên một lượt là rẻ nhất: vừa đếm giới hạn, vừa so tên không phân biệt hoa/thường.
      const live = await this.liveNames(owner, session);
      if (live.length >= MAX_AGENT_CREDENTIALS_PER_OWNER) {
        throw new BusinessException(
          ErrorCode.AGENT_CREDENTIAL_LIMIT_EXCEEDED,
          `Mỗi tài khoản có tối đa ${MAX_AGENT_CREDENTIALS_PER_OWNER} token. Hãy xóa bớt token không dùng`,
          HttpStatus.CONFLICT,
        );
      }
      this.assertNameFree(live, dto.name);

      const [credential] = await this.credentialModel.create(
        [
          {
            name: dto.name,
            description: dto.description ?? '',
            ownerId: owner,
            tokenHash: hashAgentToken(token),
            tokenPrefix: agentTokenPrefix(token),
            scopes: dto.scopes,
            expiresAt,
            rateLimit: dto.rateLimit ?? null,
            createdBy: new Types.ObjectId(actor.sub),
          },
        ],
        { session },
      );
      await this.recordAudit(
        actor,
        credential,
        CrmAuditAction.AGENT_CREDENTIAL_CREATED,
        session,
        diffFields({}, credential.toObject(), AUDIT_FIELDS),
      );
      return credential;
    });
    return { ...this.toDto(created), token };
  }

  /** Sửa một phần. Trường vắng giữ nguyên; `expiresAt`/`rateLimit` = null là bỏ hạn/bỏ giới hạn. */
  async update(
    actor: JwtPayload,
    ownerId: string,
    id: string,
    dto: UpdateAgentCredentialDto,
  ): Promise<AgentCredentialResponseDto> {
    const expiresAt =
      dto.expiresAt === undefined
        ? undefined
        : this.parseFutureDate(dto.expiresAt);
    const updated = await withTransaction(this.connection, async (session) => {
      const current = await this.loadOwned(ownerId, id, session);
      const before = current.toObject();
      if (dto.name !== undefined && dto.name !== current.name) {
        const others = (
          await this.liveNames(new Types.ObjectId(ownerId), session)
        ).filter((item) => String(item._id) !== id);
        this.assertNameFree(others, dto.name);
        current.name = dto.name;
      }
      if (dto.description !== undefined) current.description = dto.description;
      if (dto.scopes !== undefined) current.scopes = dto.scopes;
      if (expiresAt !== undefined) current.expiresAt = expiresAt;
      if (dto.rateLimit !== undefined) current.rateLimit = dto.rateLimit;

      const changes = diffFields(before, current.toObject(), AUDIT_FIELDS);
      if (changes.length === 0) return current;
      await current.save({ session });
      await this.recordAudit(
        actor,
        current,
        CrmAuditAction.AGENT_CREDENTIAL_UPDATED,
        session,
        changes,
      );
      return current;
    });
    return this.toDto(updated);
  }

  /** Xoay vòng: token cũ chết ngay (hash bị thay), token mới hiện một lần. Token đang tắt vẫn xoay được. */
  async rotate(
    actor: JwtPayload,
    ownerId: string,
    id: string,
  ): Promise<AgentCredentialWithTokenDto> {
    const token = generateAgentToken();
    const updated = await withTransaction(this.connection, async (session) => {
      const current = await this.loadOwned(ownerId, id, session);
      current.tokenHash = hashAgentToken(token);
      current.tokenPrefix = agentTokenPrefix(token);
      await current.save({ session });
      await this.recordAudit(
        actor,
        current,
        CrmAuditAction.AGENT_CREDENTIAL_ROTATED,
        session,
      );
      return current;
    });
    return { ...this.toDto(updated), token };
  }

  /** Bật/tắt (đảo ngược được). Đã ở trạng thái đích thì no-op, không ghi audit thêm. */
  async setEnabled(
    actor: JwtPayload,
    ownerId: string,
    id: string,
    isEnabled: boolean,
  ): Promise<AgentCredentialResponseDto> {
    const target = isEnabled
      ? AgentCredentialStatus.ACTIVE
      : AgentCredentialStatus.DISABLED;
    const updated = await withTransaction(this.connection, async (session) => {
      const current = await this.loadOwned(ownerId, id, session);
      if (current.status === target) return current;
      const from = current.status;
      current.status = target;
      await current.save({ session });
      await this.recordAudit(
        actor,
        current,
        isEnabled
          ? CrmAuditAction.AGENT_CREDENTIAL_ENABLED
          : CrmAuditAction.AGENT_CREDENTIAL_DISABLED,
        session,
        [{ field: 'status', from, to: target }],
      );
      return current;
    });
    return this.toDto(updated);
  }

  /** Xóa mềm: token biến khỏi danh sách và khỏi giới hạn 10, JWT đã cấp còn sống tối đa AGENT_ACCESS_EXPIRES_IN. */
  async remove(actor: JwtPayload, ownerId: string, id: string): Promise<void> {
    await withTransaction(this.connection, async (session) => {
      const current = await this.loadOwned(ownerId, id, session);
      current.deletedAt = new Date();
      await current.save({ session });
      await this.recordAudit(
        actor,
        current,
        CrmAuditAction.AGENT_CREDENTIAL_DELETED,
        session,
      );
    });
  }

  /** Chủ phải tồn tại (chưa xóa mềm); không thì 404 để Admin gõ sai id không nhận danh sách rỗng gây hiểu nhầm. */
  private async assertOwnerExists(ownerId: string): Promise<void> {
    const found = await this.userModel
      .exists({ _id: new Types.ObjectId(ownerId), deletedAt: null })
      .exec();
    if (!found) {
      throw new BusinessException(
        ErrorCode.RESOURCE_NOT_FOUND,
        'Không tìm thấy tài khoản',
        HttpStatus.NOT_FOUND,
      );
    }
  }

  /**
   * "Khóa ghi" chủ token bằng cách tăng `__v` của user trong transaction: hai request tạo token đồng thời của
   * cùng một chủ xung đột ghi (một bên retry và thấy token của bên kia), nên đếm-rồi-chèn không vượt giới hạn 10
   * và không sinh hai tên trùng. Với `requireEligible`, chủ phải đang ACTIVE và có vai trò CRM (EDITOR hoặc
   * tài khoản dịch vụ cũ không có token AI), nếu không 409.
   */
  private async lockOwner(
    owner: Types.ObjectId,
    session: ClientSession,
    options: { requireEligible: boolean },
  ): Promise<void> {
    const user = await this.userModel
      .findOneAndUpdate(
        { _id: owner, deletedAt: null },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' },
      )
      .select('status role roles isServiceAccount')
      .lean()
      .exec();
    if (!user) {
      throw new BusinessException(
        ErrorCode.RESOURCE_NOT_FOUND,
        'Không tìm thấy tài khoản',
        HttpStatus.NOT_FOUND,
      );
    }
    if (
      options.requireEligible &&
      (user.status !== UserStatus.ACTIVE ||
        user.isServiceAccount === true ||
        !hasCrmRole(rolesOf(user)))
    ) {
      throw new BusinessException(
        ErrorCode.AGENT_CREDENTIAL_OWNER_INVALID,
        'Tài khoản này không có vai trò CRM đang hoạt động nên không có token AI',
        HttpStatus.CONFLICT,
      );
    }
  }

  private liveNames(
    owner: Types.ObjectId,
    session: ClientSession,
  ): Promise<Array<{ _id: Types.ObjectId; name: string }>> {
    return this.credentialModel
      .find({ ownerId: owner, deletedAt: null })
      .select('name')
      .session(session)
      .lean()
      .exec();
  }

  private assertNameFree(
    live: ReadonlyArray<{ name: string }>,
    name: string,
  ): void {
    const wanted = name.trim().toLocaleLowerCase('vi');
    if (live.some((item) => item.name.toLocaleLowerCase('vi') === wanted)) {
      throw new BusinessException(
        ErrorCode.AGENT_CREDENTIAL_NAME_TAKEN,
        'Tên token đã tồn tại trong tài khoản này',
        HttpStatus.CONFLICT,
      );
    }
  }

  private parseFutureDate(value: string | null | undefined): Date | null {
    if (!value) return null;
    const date = new Date(value);
    if (date.getTime() <= Date.now()) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'expiresAt phải ở tương lai',
        HttpStatus.BAD_REQUEST,
      );
    }
    return date;
  }

  /** Nạp token (kèm `tokenHash` ẩn) thuộc đúng chủ và chưa xóa trong transaction; không thì 404. */
  private async loadOwned(
    ownerId: string,
    id: string,
    session: ClientSession,
  ): Promise<AgentCredentialDocument> {
    const doc = await this.credentialModel
      .findOne({
        _id: new Types.ObjectId(id),
        ownerId: new Types.ObjectId(ownerId),
        deletedAt: null,
      })
      .select('+tokenHash')
      .session(session)
      .exec();
    if (!doc) {
      throw new BusinessException(
        ErrorCode.AGENT_CREDENTIAL_NOT_FOUND,
        NOT_FOUND_MESSAGE,
        HttpStatus.NOT_FOUND,
      );
    }
    return doc;
  }

  private recordAudit(
    actor: JwtPayload,
    credential: AgentCredentialDocument,
    action: CrmAuditAction,
    session: ClientSession,
    changes: CrmAuditChange[] = [],
  ): Promise<void> {
    const isOnBehalf = String(credential.ownerId) !== actor.sub;
    return this.audit.record(
      {
        entityType: CrmAuditEntityType.AGENT_CREDENTIAL,
        entityId: credential._id,
        action,
        actor,
        changes,
        reason: isOnBehalf ? 'Admin thao tác thay chủ token' : null,
      },
      session,
    );
  }

  /** Chọn từng trường công khai (Least Privilege Data): không bao giờ chép `tokenHash` ra response. */
  private toDto(doc: AgentCredentialDocument): AgentCredentialResponseDto {
    return {
      _id: String(doc._id),
      ownerId: String(doc.ownerId),
      name: doc.name,
      description: doc.description,
      tokenPrefix: doc.tokenPrefix,
      scopes: [...doc.scopes],
      status:
        doc.status === AgentCredentialStatus.ACTIVE
          ? AgentCredentialStatus.ACTIVE
          : AgentCredentialStatus.DISABLED,
      expiresAt: doc.expiresAt,
      lastUsedAt: doc.lastUsedAt,
      lastUsedIp: doc.lastUsedIp,
      createdBy: String(doc.createdBy),
      rateLimit: doc.rateLimit,
      createdAt: doc.createdAt,
    };
  }
}

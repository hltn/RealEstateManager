import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto';
import { UserRole } from '../../common/enums/user-role.enum';
import { UserStatus } from '../../common/enums/user-status.enum';
import { BusinessException } from '../../common/exceptions/business.exception';
import { ErrorCode } from '../../common/exceptions/error-codes';
import {
  buildPaginationMeta,
  normalizePagination,
} from '../../common/utils/pagination.util';
import { withTransaction } from '../../shared/database/with-transaction.util';
import { diffFields } from '../crm/audit-logs/audit-diff.util';
import {
  CrmAuditAction,
  CrmAuditChange,
  CrmAuditEntityType,
} from '../crm/audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../crm/audit-logs/crm-audit-log.service';
import { Team, TeamDocument } from '../teams/schemas/team.schema';
import {
  assertRolesCanJoinTeam,
  lockActiveTeams,
  uniqueObjectIds,
} from '../teams/team-membership.util';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  agentTokenPrefix,
  AgentCredentialStatus,
  AgentScope,
  generateAgentToken,
  hashAgentToken,
} from './agent-credential.constants';
import {
  AgentCredentialResponseDto,
  AgentCredentialServiceUserDto,
  AgentCredentialWithTokenDto,
  CreateAgentCredentialDto,
} from './dtos/agent-credential.dto';
import {
  AgentCredential,
  AgentCredentialDocument,
} from './schemas/agent-credential.schema';

/** Trường được ghi vào audit khi tạo. KHÔNG có `tokenHash`/token (audit không bao giờ chứa bí mật). */
const AUDIT_FIELDS = [
  'name',
  'serviceUserId',
  'scopes',
  'status',
  'expiresAt',
  'rateLimit',
] as const;

/** Domain email không phân giải được (RFC 6761): user dịch vụ không nhận được thư và không có email đăng nhập đoán được. */
const SERVICE_EMAIL_DOMAIN = 'agents.invalid';

/**
 * Quản lý Agent credential (chỉ Admin). Mỗi credential đi kèm một user dịch vụ riêng, nên lịch sử/audit hiện đúng
 * danh tính AI và phạm vi dữ liệu theo nhóm áp dụng y như nhân viên thật. Mọi ghi nhiều collection nằm trong
 * một transaction cùng audit.
 */
@Injectable()
export class AgentCredentialsService {
  constructor(
    @InjectModel(AgentCredential.name)
    private readonly credentialModel: Model<AgentCredentialDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Team.name) private readonly teamModel: Model<TeamDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly audit: CrmAuditLogService,
  ) {}

  async create(
    actor: JwtPayload,
    dto: CreateAgentCredentialDto,
  ): Promise<AgentCredentialWithTokenDto> {
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'expiresAt phải ở tương lai',
        HttpStatus.BAD_REQUEST,
      );
    }
    const roles = [dto.role];
    const teamIds = uniqueObjectIds(
      (dto.teamIds ?? []).map((id) => new Types.ObjectId(id)),
    );
    if (teamIds.length > 0) assertRolesCanJoinTeam(roles);

    const token = generateAgentToken();
    // Mật khẩu ngẫu nhiên không ai biết: user dịch vụ chỉ vào hệ thống qua đổi token. Băm ngoài transaction vì argon2 chậm.
    const password = await argon2.hash(randomBytes(48).toString('base64url'));

    const created = await withTransaction(this.connection, async (session) => {
      await lockActiveTeams(this.teamModel, teamIds, session);
      const [serviceUser] = await this.userModel.create(
        [
          {
            email: `agent-${randomBytes(8).toString('hex')}@${SERVICE_EMAIL_DOMAIN}`,
            password,
            displayName: dto.serviceUserDisplayName,
            role: dto.role,
            roles,
            teamId: teamIds[0] ?? null,
            teamIds,
            status: UserStatus.ACTIVE,
            isServiceAccount: true,
            deletedAt: null,
            lastLoginAt: null,
          },
        ],
        { session },
      );
      const [credential] = await this.credentialModel.create(
        [
          {
            name: dto.name,
            description: dto.description ?? '',
            serviceUserId: serviceUser._id,
            tokenHash: hashAgentToken(token),
            tokenPrefix: agentTokenPrefix(token),
            scopes: dto.scopes ?? [AgentScope.READ],
            expiresAt,
            rateLimit: dto.rateLimit ?? null,
            createdBy: new Types.ObjectId(actor.sub),
          },
        ],
        { session },
      );
      const changes = diffFields({}, credential.toObject(), AUDIT_FIELDS);
      // Quản lý chỉ thấy khách của nhóm mình QUẢN LÝ (`team.managerIds`), không phải nhóm mình THUỘC về (`user.teamIds`).
      // Thiếu bước này, user dịch vụ MANAGER có `teamIds` mà `list_customers` của MCP vẫn trả rỗng.
      if (dto.role === UserRole.MANAGER && teamIds.length > 0) {
        await this.teamModel
          .updateMany(
            { _id: { $in: teamIds } },
            { $addToSet: { managerIds: serviceUser._id } },
            { session },
          )
          .exec();
        changes.push({
          field: 'managerOfTeamIds',
          from: [],
          to: teamIds.map(String),
        });
      }
      await this.recordAudit(
        actor,
        credential,
        CrmAuditAction.AGENT_CREDENTIAL_CREATED,
        session,
        changes,
      );
      return credential;
    });
    return { ...(await this.toDtos([created]))[0], token };
  }

  async list(
    query: PaginationQueryDto,
  ): Promise<{ data: AgentCredentialResponseDto[]; meta: PaginationMetaDto }> {
    const { page, limit, skip } = normalizePagination(query.page, query.limit);
    const [rows, total] = await Promise.all([
      this.credentialModel
        .find({})
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.credentialModel.countDocuments({}).exec(),
    ]);
    return {
      data: await this.toDtos(rows),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  /** Xoay vòng: token cũ chết ngay (hash bị thay), token mới hiện một lần. Credential đã thu hồi thì 409. */
  async rotate(
    actor: JwtPayload,
    id: string,
  ): Promise<AgentCredentialWithTokenDto> {
    const token = generateAgentToken();
    const updated = await withTransaction(this.connection, async (session) => {
      const current = await this.loadForWrite(id, session);
      if (current.status === AgentCredentialStatus.REVOKED) {
        throw new BusinessException(
          ErrorCode.AGENT_CREDENTIAL_REVOKED,
          'Credential đã bị thu hồi, không thể xoay vòng token',
          HttpStatus.CONFLICT,
        );
      }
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
    return { ...(await this.toDtos([updated]))[0], token };
  }

  /** Thu hồi (không xóa). Gọi lại trên credential đã thu hồi là no-op, không ghi audit thêm. */
  async revoke(
    actor: JwtPayload,
    id: string,
  ): Promise<AgentCredentialResponseDto> {
    const updated = await withTransaction(this.connection, async (session) => {
      const current = await this.loadForWrite(id, session);
      if (current.status === AgentCredentialStatus.REVOKED) return current;
      current.status = AgentCredentialStatus.REVOKED;
      current.revokedAt = new Date();
      await current.save({ session });
      await this.recordAudit(
        actor,
        current,
        CrmAuditAction.AGENT_CREDENTIAL_REVOKED,
        session,
        [
          {
            field: 'status',
            from: AgentCredentialStatus.ACTIVE,
            to: AgentCredentialStatus.REVOKED,
          },
        ],
      );
      return current;
    });
    return (await this.toDtos([updated]))[0];
  }

  /** Nạp credential (kèm `tokenHash` ẩn) trong transaction; không có thì 404. */
  private async loadForWrite(
    id: string,
    session: ClientSession,
  ): Promise<AgentCredentialDocument> {
    const doc = await this.credentialModel
      .findById(new Types.ObjectId(id))
      .select('+tokenHash')
      .session(session)
      .exec();
    if (!doc) throw new NotFoundException('Không tìm thấy credential');
    return doc;
  }

  private recordAudit(
    actor: JwtPayload,
    credential: AgentCredentialDocument,
    action: CrmAuditAction,
    session: ClientSession,
    changes: CrmAuditChange[] = [],
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: CrmAuditEntityType.AGENT_CREDENTIAL,
        entityId: credential._id,
        action,
        actor,
        changes,
      },
      session,
    );
  }

  /**
   * Chọn từng trường công khai (Least Privilege Data): không bao giờ chép `tokenHash` ra response.
   * Gom user dịch vụ và tên nhóm của cả lô bằng 2 truy vấn (không N+1) để màn quản lý hiện vai trò/nhóm.
   */
  private async toDtos(
    docs: AgentCredentialDocument[],
  ): Promise<AgentCredentialResponseDto[]> {
    if (docs.length === 0) return [];
    const users = await this.userModel
      .find({ _id: { $in: docs.map((doc) => doc.serviceUserId) } })
      .select('displayName role teamIds')
      .lean()
      .exec();
    const teamIds = uniqueObjectIds(users.flatMap((user) => user.teamIds));
    const teams = teamIds.length
      ? await this.teamModel
          .find({ _id: { $in: teamIds } })
          .select('name')
          .lean()
          .exec()
      : [];
    const teamName = new Map(teams.map((t) => [String(t._id), t.name]));
    const serviceUserById = new Map<string, AgentCredentialServiceUserDto>(
      users.map((user) => [
        String(user._id),
        {
          displayName: user.displayName,
          role: user.role,
          teams: user.teamIds.map((id) => ({
            id: String(id),
            name: teamName.get(String(id)) ?? '',
          })),
        },
      ]),
    );
    return docs.map((doc) => ({
      _id: String(doc._id),
      name: doc.name,
      description: doc.description,
      serviceUserId: String(doc.serviceUserId),
      serviceUser: serviceUserById.get(String(doc.serviceUserId)) ?? null,
      tokenPrefix: doc.tokenPrefix,
      scopes: [...doc.scopes],
      status: doc.status,
      expiresAt: doc.expiresAt,
      revokedAt: doc.revokedAt,
      lastUsedAt: doc.lastUsedAt,
      lastUsedIp: doc.lastUsedIp,
      createdBy: String(doc.createdBy),
      rateLimit: doc.rateLimit,
      createdAt: doc.createdAt,
    }));
  }
}

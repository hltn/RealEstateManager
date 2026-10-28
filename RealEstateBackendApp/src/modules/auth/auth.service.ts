import {
  ForbiddenException,
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model, Types } from 'mongoose';
import * as argon2 from 'argon2';
import { createHash, randomUUID } from 'crypto';
import { CustomLogger } from '../../common/logger/custom-logger.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Team, TeamDocument } from '../teams/schemas/team.schema';
import {
  RefreshToken,
  RefreshTokenDocument,
} from './schemas/refresh-token.schema';
import { UserStatus } from '../../common/enums/user-status.enum';
import { UserRole } from '../../common/enums/user-role.enum';
import type { UserPublicDto } from './dtos/auth-response.dto';
import { LoginDto } from './dtos/login.dto';

/** Kết quả login/refresh — thêm `refreshToken` (raw) để controller set cookie. */
export interface LoginResult {
  accessToken: string;
  user: UserPublicDto;
  refreshToken: string;
}
export interface RefreshResult {
  accessToken: string;
  refreshToken: string;
}
/** Tùy chọn cho refresh. `allowRotationGrace` chỉ bật cho app di động (B5); web luôn false. */
export interface RefreshOptions {
  allowRotationGrace?: boolean;
}

/** Ân hạn xoay token mặc định (giây) khi không cấu hình. */
const DEFAULT_ROTATION_GRACE_SECONDS = 30;
/** Trần an toàn: dù cấu hình lớn đến đâu cũng không quá 2 phút. */
const MAX_ROTATION_GRACE_SECONDS = 120;
/** Số lần thử tối đa của đường ân hạn khi thua tranh chấp CAS với request song song cùng phiên. */
const MAX_GRACE_ATTEMPTS = 5;

const DEFAULT_ADMIN_EMAIL = 'admin@example.com';
const DEFAULT_ADMIN_PASSWORD = 'Admin@123456';
const DEFAULT_ADMIN_DISPLAY_NAME = 'System Admin';

/**
 * AuthService — logic xác thực chính.
 *
 * Trách nhiệm:
 * - validateUser: verify argon2, trả doc hoặc null (không throw).
 * - login: check BLOCKED → 403, sign access token, tạo refresh token (hash lưu DB).
 * - refresh: rotation + reuse detection (CAS race), 4 nhánh theo mục 7.2.1.
 * - logout: idempotent revoke.
 * - seedAdmin: chạy onModuleInit, edge cases theo mục 7.4.1/7.5.
 *
 * Raw refresh token KHÔNG bao giờ lưu DB — chỉ lưu SHA-256 hash.
 */
@Injectable()
export class AuthService implements OnModuleInit {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshTokenDocument>,
    @InjectModel(Team.name) private readonly teamModel: Model<TeamDocument>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly logger: CustomLogger,
  ) {}

  /** Giá trị cấu hình ân hạn sai đã cảnh báo gần nhất (tránh spam log mỗi request). */
  private warnedInvalidGraceValue: string | null = null;

  async onModuleInit(): Promise<void> {
    await this.seedAdmin();
  }

  /** Hash SHA-256 raw token trước khi tra cứu/lưu DB. */
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Parse chuỗi thời gian dạng '15m'/'7d'/'1h'/'30s'/'3600' sang ms. */
  private parseDurationToMs(
    value: string | undefined,
    fallbackMs: number,
  ): number {
    if (!value) return fallbackMs;
    const match = value.trim().match(/^(\d+)\s*(s|m|h|d)?$/i);
    if (!match) return fallbackMs;
    const num = parseInt(match[1], 10);
    const unit = (match[2] || 's').toLowerCase();
    const multiplier =
      unit === 's'
        ? 1000
        : unit === 'm'
          ? 60_000
          : unit === 'h'
            ? 3_600_000
            : 86_400_000;
    return num * multiplier;
  }

  private getRefreshExpiryMs(): number {
    const env = this.configService.get<string>('JWT_REFRESH_EXPIRES_IN');
    // fallback 7 ngày = 7 * 86_400_000
    return this.parseDurationToMs(env, 7 * 86_400_000);
  }

  /**
   * Ân hạn xoay token (ms) cho app di động — env `REFRESH_ROTATION_GRACE_SECONDS`.
   * - Chưa đặt (undefined/null): mặc định 30s.
   * - Số nguyên không âm ("0", "30", "120"): dùng giá trị đó, trần 120s; `0` = tắt hẳn.
   * - MỌI giá trị còn lại ("off", "false", "abc", "-1", "NaN", "Infinity", "", "1e3", "5.5"): FAIL-SAFE = TẮT (0)
   *   và log warn (một lần cho mỗi giá trị) — cấu hình sai không bao giờ vô tình bật tính năng giảm an ninh.
   * Đọc lúc gọi để đổi cấu hình không cần build lại.
   */
  private getRotationGraceMs(): number {
    const raw = this.configService.get<string | number>(
      'REFRESH_ROTATION_GRACE_SECONDS',
    );
    if (raw === undefined || raw === null) {
      return DEFAULT_ROTATION_GRACE_SECONDS * 1000;
    }
    const text = String(raw).trim();
    if (!/^\d+$/.test(text)) {
      if (this.warnedInvalidGraceValue !== text) {
        this.warnedInvalidGraceValue = text;
        this.logger.warn(
          `REFRESH_ROTATION_GRACE_SECONDS="${text}" không hợp lệ (cần số nguyên giây >= 0) — ân hạn xoay token bị TẮT`,
        );
      }
      return 0;
    }
    return Math.min(Number(text), MAX_ROTATION_GRACE_SECONDS) * 1000;
  }

  private buildUserPublic(doc: UserDocument): UserPublicDto {
    return {
      _id: String(doc._id),
      email: doc.email,
      displayName: doc.displayName,
      role: doc.role,
    };
  }

  /**
   * Verify email+password. Trả UserDocument (kèm password) hoặc null.
   * KHÔNG throw khi sai — để login quyết định exception.
   */
  async validateUser(
    email: string,
    password: string,
  ): Promise<UserDocument | null> {
    const user = await this.userModel
      .findOne({ email: email.toLowerCase(), deletedAt: null })
      .select('+password')
      .lean()
      .exec();
    if (!user) return null;
    const valid = await argon2.verify(user.password, password);
    if (!valid) return null;
    return user;
  }

  /**
   * Login flow (mục 7.1):
   * 1. validateUser — sai → 401 'Invalid email or password'.
   * 2. status === BLOCKED → 403 'Account is blocked'.
   * 3. sign access token, sinh refresh token (UUID), hash lưu DB.
   * 4. cập nhật lastLoginAt.
   */
  async login(dto: LoginDto): Promise<LoginResult> {
    const user = await this.validateUser(dto.email, dto.password);
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.status === UserStatus.BLOCKED) {
      throw new ForbiddenException('Account is blocked');
    }

    const accessToken = await this.signAccessToken(user);
    const { rawToken } = await this.issueRefreshToken(user._id, null);

    // Cập nhật lastLoginAt (fire-and-forget, không block response).
    this.userModel
      .updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } })
      .exec()
      .catch((err) =>
        this.logger.error(`Failed to update lastLoginAt: ${String(err)}`),
      );

    return {
      accessToken,
      user: this.buildUserPublic(user),
      refreshToken: rawToken,
    };
  }

  private async signAccessToken(user: UserDocument): Promise<string> {
    const payload = {
      sub: String(user._id),
      email: user.email,
      role: user.role,
    };
    return this.jwtService.signAsync(payload);
  }

  /**
   * Tạo refresh token mới, hash lưu DB. Trả raw token để set cookie.
   * Nếu `familyId` truyền vào null → sinh familyId mới (phiên mới).
   */
  private async issueRefreshToken(
    userId: Types.ObjectId | string,
    familyId: string | null,
  ): Promise<{ rawToken: string }> {
    const rawToken = randomUUID();
    const tokenHash = this.hashToken(rawToken);
    const family = familyId ?? randomUUID();
    const expiresAt = new Date(Date.now() + this.getRefreshExpiryMs());

    await this.refreshTokenModel.create({
      tokenHash,
      userId: new Types.ObjectId(String(userId)),
      familyId: family,
      isRevoked: false,
      replacedByTokenHash: null,
      expiresAt,
    });

    return { rawToken };
  }

  /**
   * Refresh flow (mục 7.2.1 — 4 nhánh) + CAS race (7.2.2).
   *
   * Nhánh:
   * 1. Không tồn tại → 401 'Invalid or expired refresh token' (KHÔNG revoke).
   * 2. Hết hạn (isRevoked=false, expiresAt<now) → 401 cùng msg (KHÔNG revoke).
   * 3. isRevoked=true → reuse detected → revokeFamily + 401 'Refresh token reuse detected'.
   *    NGOẠI LỆ (chỉ khi `allowRotationGrace`, tức app di động — B5): token vừa bị XOAY trong vòng
   *    `REFRESH_ROTATION_GRACE_SECONDS` và phiên còn token sống → cấp token mới (xem refreshWithinGrace).
   * 4. Hợp lệ → tạo token mới (sống) rồi CAS mark old revoked (replacedByTokenHash=hash mới, rotatedAt=now),
   *    sign access token mới. Nếu CAS thua race (null) → web: reuse → revokeFamily + 401; mobile: nếu người thắng
   *    vừa xoay trong ân hạn thì đi đường ân hạn (hai request song song cùng token sống).
   */
  async refresh(
    rawRefreshToken: string,
    options: RefreshOptions = {},
  ): Promise<RefreshResult> {
    const tokenHash = this.hashToken(rawRefreshToken);
    const existing = await this.refreshTokenModel
      .findOne({ tokenHash })
      .lean()
      .exec();

    // Nhánh 1: token không tồn tại (có thể bị TTL xoá).
    if (!existing) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Nhánh 2: hết hạn nhưng chưa revoke.
    const isExpired =
      existing.expiresAt instanceof Date &&
      existing.expiresAt.getTime() < Date.now();
    if (!existing.isRevoked && isExpired) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // Nhánh 3: đã revoke → tái sử dụng token (reuse detected), trừ ân hạn xoay token của mobile.
    if (existing.isRevoked) {
      if (options.allowRotationGrace && this.isWithinRotationGrace(existing)) {
        return this.refreshWithinGrace(existing);
      }
      await this.revokeFamily(existing.familyId);
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    // Nhánh 4: token hợp lệ — tạo token kế tiếp TRƯỚC rồi mới CAS thu hồi token cũ, để phiên không có
    // khoảng "0 token sống" mà request song song (đường ân hạn) có thể nhầm là phiên đã kết thúc.
    const newRawToken = randomUUID();
    const newHash = this.hashToken(newRawToken);
    await this.createLiveToken(newHash, existing.userId, existing.familyId);

    let old: { _id?: unknown } | null;
    try {
      old = await this.refreshTokenModel
        .findOneAndUpdate(
          { tokenHash, isRevoked: false }, // CAS guard
          {
            $set: {
              isRevoked: true,
              replacedByTokenHash: newHash,
              rotatedAt: new Date(),
            },
          },
          { returnDocument: 'before' },
        )
        .lean()
        .exec();
    } catch (error) {
      // Lỗi DB giữa create và CAS: token kế tiếp chưa trao cho ai → thu hồi, không để token mồ côi sống cạnh token cũ.
      await this.discardAfterFailure(newHash);
      throw error;
    }

    if (!old) {
      // Thua race — token đã bị request khác "vồ" trước. Token vừa tạo chưa ai giữ → thu hồi bỏ đi.
      await this.discardUnissuedToken(newHash);
      // Mobile: nếu người thắng vừa XOAY (không phải logout/thu hồi) thì đây là hai request song song
      // cùng token còn sống (nhiều request cùng gặp 401), không phải tái dùng token bị đánh cắp → đường ân hạn.
      if (options.allowRotationGrace) {
        const fresh = await this.refreshTokenModel
          .findOne({ tokenHash })
          .lean()
          .exec();
        if (fresh?.isRevoked && this.isWithinRotationGrace(fresh)) {
          return this.refreshWithinGrace(fresh);
        }
      }
      await this.revokeFamily(existing.familyId);
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    const user = await this.userModel
      .findOne({ _id: existing.userId, deletedAt: null })
      .lean()
      .exec();
    if (!user) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const accessToken = await this.signAccessToken(user);
    return { accessToken, refreshToken: newRawToken };
  }

  /** Tạo bản ghi refresh token sống (hash) cho phiên `familyId`. */
  private async createLiveToken(
    tokenHash: string,
    userId: Types.ObjectId,
    familyId: string,
  ): Promise<void> {
    await this.refreshTokenModel.create({
      tokenHash,
      userId,
      familyId,
      isRevoked: false,
      replacedByTokenHash: null,
      expiresAt: new Date(Date.now() + this.getRefreshExpiryMs()),
    });
  }

  /** Thu hồi token vừa tạo nhưng chưa trao cho ai (thua CAS). Không `rotatedAt` => không bao giờ được ân hạn. */
  private async discardUnissuedToken(tokenHash: string): Promise<void> {
    await this.refreshTokenModel
      .updateOne({ tokenHash }, { $set: { isRevoked: true } })
      .exec();
  }

  /**
   * Dọn token chưa trao khi gặp lỗi bất ngờ. Lỗi dọn dẹp chỉ được ghi log, không được che lỗi gốc (caller ném lại lỗi gốc).
   */
  private async discardAfterFailure(tokenHash: string): Promise<void> {
    try {
      await this.discardUnissuedToken(tokenHash);
    } catch (cleanupError) {
      this.logger.error(
        `Failed to discard unissued refresh token: ${String(cleanupError)}`,
      );
    }
  }

  /**
   * Token này có được ân hạn không? Phải đồng thời:
   * - ân hạn đang bật (>0);
   * - bị thu hồi do XOAY (có `replacedByTokenHash` và `rotatedAt`); token bị thu hồi vì logout / reuse
   *   không có `rotatedAt`. Phiên đã bị kết thúc (đổi mật khẩu/email...) bị chặn ở bước kiểm tra "còn token sống";
   * - chưa quá hạn ân hạn và chưa hết hạn tuyệt đối.
   */
  private isWithinRotationGrace(existing: {
    replacedByTokenHash?: string | null;
    rotatedAt?: Date | null;
    expiresAt?: Date;
  }): boolean {
    const graceMs = this.getRotationGraceMs();
    if (graceMs <= 0) return false;
    if (!existing.replacedByTokenHash) return false;
    if (!(existing.rotatedAt instanceof Date)) return false;
    const now = Date.now();
    if (now - existing.rotatedAt.getTime() > graceMs) return false;
    if (
      existing.expiresAt instanceof Date &&
      existing.expiresAt.getTime() < now
    ) {
      return false;
    }
    return true;
  }

  /**
   * B5 — chấp nhận lại token vừa bị xoay (app mất phản hồi mạng nên không kịp lưu token mới), hoặc hai request
   * song song cùng token còn sống.
   *
   * Raw token mới không lưu DB nên KHÔNG thể trả lại token cũ => cấp một token mới thay thế.
   * Bất biến "mỗi phiên (familyId) tối đa 1 token sống" được giữ ATOMIC bằng CAS từng token sống:
   * 1. Chụp token đang sống của phiên. Rỗng => phiên đã bị kết thúc (logout, đổi mật khẩu/email, admin thu hồi,
   *    reuse) => KHÔNG ân hạn: revokeFamily + 401 như reuse.
   * 2. Tạo token mới (sống) TRƯỚC — luôn có ≥1 token sống nên request song song không nhầm phiên đã chết.
   * 3. CAS `{tokenHash, isRevoked:false} -> revoked + rotatedAt` cho từng token đã chụp. Có ít nhất 1 CAS thắng =>
   *    đã thay đúng token sống bằng token mới => trả token mới. Không CAS nào thắng (request khác đã xoay trước,
   *    hoặc phiên vừa bị thu hồi) => thu hồi token mới (chưa ai giữ) rồi chụp lại, tối đa MAX_GRACE_ATTEMPTS lần.
   *    Nhờ vậy hai lần thử lại song song cuối cùng chỉ còn đúng 1 token sống, và thu hồi phiên xen giữa
   *    (đổi mật khẩu, logout) không bị "hồi sinh": CAS thua => chụp lại => rỗng => revokeFamily.
   * Token bị thu hồi lại có ân hạn riêng; quá ân hạn mà bị dùng lại => reuse => thu hồi cả họ.
   */
  private async refreshWithinGrace(existing: {
    userId: Types.ObjectId;
    familyId: string;
  }): Promise<RefreshResult> {
    const user = await this.userModel
      .findOne({ _id: existing.userId, deletedAt: null })
      .lean()
      .exec();
    if (!user) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    for (let attempt = 0; attempt < MAX_GRACE_ATTEMPTS; attempt += 1) {
      const liveTokens = await this.refreshTokenModel
        .find({
          familyId: existing.familyId,
          isRevoked: false,
          expiresAt: { $gt: new Date() },
        })
        .select('tokenHash')
        .lean()
        .exec();
      if (liveTokens.length === 0) {
        await this.revokeFamily(existing.familyId);
        throw new UnauthorizedException('Refresh token reuse detected');
      }

      const newRawToken = randomUUID();
      const newHash = this.hashToken(newRawToken);
      await this.createLiveToken(newHash, existing.userId, existing.familyId);

      const rotatedAt = new Date();
      let replacedCount = 0;
      try {
        for (const liveToken of liveTokens) {
          const replaced = await this.refreshTokenModel
            .findOneAndUpdate(
              { tokenHash: liveToken.tokenHash, isRevoked: false },
              {
                $set: {
                  isRevoked: true,
                  replacedByTokenHash: newHash,
                  rotatedAt,
                },
              },
              { returnDocument: 'before' },
            )
            .lean()
            .exec();
          if (replaced) replacedCount += 1;
        }
      } catch (error) {
        // Chưa thay được token sống nào → token mới là mồ côi, bỏ đi. Nếu ĐÃ thay ≥1 token sống thì token mới là
        // người kế nhiệm duy nhất của phiên: giữ lại (bỏ đi sẽ làm phiên không còn token sống), client thử lại trong ân hạn.
        if (replacedCount === 0) await this.discardAfterFailure(newHash);
        throw error;
      }

      if (replacedCount > 0) {
        this.logger.warn(
          `Refresh token grace used (familyId=${existing.familyId}, userId=${String(existing.userId)})`,
        );
        const accessToken = await this.signAccessToken(user);
        return { accessToken, refreshToken: newRawToken };
      }
      // Thua mọi CAS: token mới chưa ai giữ → bỏ, chụp lại phiên rồi thử tiếp.
      await this.discardUnissuedToken(newHash);
    }

    // Tranh chấp kéo dài bất thường: không thu hồi phiên, để client thử lại.
    throw new UnauthorizedException('Invalid or expired refresh token');
  }

  /**
   * Logout — idempotent: token không tồn tại / không thuộc `userId` → no-op, không throw, không lộ token có tồn tại hay không.
   * Chỉ thu hồi token của CHÍNH người đang đăng nhập (`userId` từ access token), nên không ai logout phiên của người khác
   * bằng cách đoán/biết token.
   * Kết thúc CẢ phiên (familyId) chứ không chỉ token gửi lên: app di động có thể gửi token cũ vừa bị xoay
   * (mất phản hồi mạng, B5) mà token mới của phiên vẫn còn sống. Chỉ mark isRevoked=true (không xoá để giữ audit trail).
   */
  async logout(
    rawRefreshToken: string | undefined,
    userId: string,
  ): Promise<void> {
    if (!rawRefreshToken || !Types.ObjectId.isValid(userId)) return;
    const tokenHash = this.hashToken(rawRefreshToken);
    const token = await this.refreshTokenModel
      .findOne({ tokenHash, userId: new Types.ObjectId(userId) })
      .select('familyId')
      .lean()
      .exec();
    if (!token) return;
    await this.revokeFamily(token.familyId);
  }

  /**
   * Revoke cả family khi phát hiện reuse. updateMany trên 1 collection,
   * không cần transaction (mục 7.2.3). Không throw nếu không có token khớp.
   */
  async revokeFamily(familyId: string): Promise<void> {
    await this.refreshTokenModel
      .updateMany({ familyId }, { $set: { isRevoked: true } })
      .exec();
  }

  /**
   * Lấy profile cho /auth/me (kèm status).
   * Mở rộng cho CRM (tài liệu 05 mục 2.1): `teamId` và `managedTeamIds` (nhóm user là Quản lý).
   * `managedTeamIds` chỉ tra khi role là MANAGER; các vai trò khác luôn trả mảng rỗng.
   */
  async getMe(userId: string): Promise<{
    _id: string;
    email: string;
    displayName: string;
    role: UserRole;
    status: UserStatus;
    teamId: string | null;
    managedTeamIds: string[];
  }> {
    const user = await this.userModel
      .findOne({ _id: new Types.ObjectId(userId), deletedAt: null })
      .lean()
      .exec();
    if (!user) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const managedTeams =
      user.role === UserRole.MANAGER
        ? await this.teamModel
            .find({ managerIds: user._id, deletedAt: null })
            .select('_id')
            .lean()
            .exec()
        : [];
    return {
      _id: String(user._id),
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      status: user.status,
      teamId: user.teamId ? String(user.teamId) : null,
      managedTeamIds: managedTeams.map((team) => String(team._id)),
    };
  }

  /**
   * Admin seed (mục 7.4.1 / 7.5) — chạy trong onModuleInit.
   * Thứ tự ưu tiên:
   * 1. NODE_ENV=test → skip hoàn toàn.
   * 2. Đã có user (bất kỳ status) → skip, không ghi đè.
   * 3. Production + thiếu ADMIN_EMAIL/ADMIN_PASSWORD → throw (fail-fast).
   * 4. Dev + thiếu env → dùng default + CustomLogger.warn.
   * 5. argon2 hash fail → throw (app crash sớm, không boot không admin).
   */
  async seedAdmin(): Promise<void> {
    const nodeEnv = this.configService.get<string>('NODE_ENV');
    if (nodeEnv === 'test') return;

    const userCount = await this.userModel.countDocuments({}).exec();
    if (userCount > 0) return;

    const email = this.configService.get<string>('ADMIN_EMAIL');
    const password = this.configService.get<string>('ADMIN_PASSWORD');
    const displayName =
      this.configService.get<string>('ADMIN_DISPLAY_NAME') ||
      DEFAULT_ADMIN_DISPLAY_NAME;

    const isProduction = nodeEnv === 'production';
    const missingCredentials = !email || !password;

    if (isProduction && missingCredentials) {
      throw new Error('ADMIN_EMAIL/ADMIN_PASSWORD must be set in production');
    }

    const finalEmail = email || DEFAULT_ADMIN_EMAIL;
    const finalPassword = password || DEFAULT_ADMIN_PASSWORD;

    if (missingCredentials) {
      // Dev fallback — cảnh báo qua CustomLogger (KHÔNG dùng console.warn).
      this.logger.warn(
        'Using default admin credentials — change before production',
      );
    }

    let passwordHash: string;
    try {
      passwordHash = await argon2.hash(finalPassword);
    } catch (err) {
      // Hash fail → app không nên boot với system không admin.
      throw new Error(
        `Failed to hash admin password during seed: ${String(err)}`,
      );
    }

    await this.userModel.create({
      email: finalEmail.toLowerCase(),
      password: passwordHash,
      displayName,
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      deletedAt: null,
      lastLoginAt: null,
    });

    this.logger.log(
      `Admin account seeded (email=${finalEmail}). Change credentials before production.`,
    );
  }
}

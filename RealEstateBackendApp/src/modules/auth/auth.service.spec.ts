/* eslint-disable @typescript-eslint/unbound-method -- mock jest.fn() được truyền vào expect(), không gọi tách khỏi object */
/**
 * AuthService unit spec — contract mục 16.1 / 7.2.1–7.2.3 / 7.4.1.
 *
 * Bao phủ:
 * - validateUser: sai pass / không tìm thấy user → null; đúng → UserDocument.
 * - login: sai credentials → 401; BLOCKED → 403; thành công → accessToken +
 *   user (UserPublicDto KHÔNG chứa password/status) + refreshToken raw.
 * - refresh: 4 nhánh reuse detection + CAS race (nhánh 5).
 * - logout: idempotent (token không tồn tại → no-op; có token → revoke).
 * - revokeFamily: updateMany theo familyId.
 * - seedAdmin: 5 edge cases theo mục 16.9/7.4.1.
 *
 * Quy ước mock: model Mongoose mock dạng chainable `.findOne().select().lean().exec()`.
 * `argon2` mock qua `jest.mock('argon2')`. `crypto` (SHA-256, randomUUID) dùng thật.
 */
jest.mock('argon2');
import { createHash } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import { User } from '../users/schemas/user.schema';
import { Team } from '../teams/schemas/team.schema';
import { RefreshToken } from './schemas/refresh-token.schema';
import { UserRole } from '../../common/enums/user-role.enum';
import { UserStatus } from '../../common/enums/user-status.enum';
import { CustomLogger } from '../../common/logger/custom-logger.service';

/**
 * Tạo chainable Mongoose query mock cho các method `.select().lean().exec()`,
 * `.updateOne().exec()`, `.findOneAndUpdate().lean().exec()`...
 *
 * `finalValue` là giá trị mà `.exec()` resolve. Các method trung gian trả về
 * chính chain (để chain tiếp). Dùng cho `findOne`/`findById`/`find`/`findOneAndUpdate`/`updateOne`/`updateMany`.
 */
function chainable(finalValue: unknown = undefined): any {
  const chain: any = {};
  const chainFn = () => chain;
  for (const m of ['select', 'lean', 'sort', 'skip', 'limit', 'populate']) {
    chain[m] = jest.fn(chainFn);
  }
  chain.exec = jest.fn().mockResolvedValue(finalValue);
  // Cài sẵn cho `findOne`/`findById`/`find`/`findOneAndUpdate`/`updateOne`/`updateMany`.
  return chain;
}

const USER_ID = '65e1f0a1b2c3d4e5f6a7b8c9';
const EMAIL = 'admin@example.com';

function buildUserDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: USER_ID,
    email: EMAIL,
    password: '$argon2id$hash',
    displayName: 'System Admin',
    role: UserRole.ADMIN,
    status: UserStatus.ACTIVE,
    deletedAt: null,
    lastLoginAt: null,
    ...overrides,
  };
}

describe('AuthService (contract mục 16.1)', () => {
  let service: AuthService;
  let userModel: any;
  let refreshTokenModel: any;
  let teamModel: any;
  let jwtService: jest.Mocked<JwtService>;
  let configService: jest.Mocked<ConfigService>;
  let logger: jest.Mocked<CustomLogger>;
  const jwtSignMock = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    (argon2.hash as jest.Mock).mockResolvedValue('$argon2id$hashed');
    (argon2.verify as jest.Mock).mockResolvedValue(true);

    userModel = {
      findOne: jest.fn(),
      findById: jest.fn(),
      find: jest.fn(),
      countDocuments: jest.fn(),
      updateOne: jest.fn(),
      create: jest.fn(),
    };
    teamModel = { find: jest.fn() };
    refreshTokenModel = {
      find: jest.fn(),
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateMany: jest.fn(),
      updateOne: jest.fn(),
      create: jest.fn(),
    };

    jwtService = {
      signAsync: jwtSignMock,
    } as unknown as jest.Mocked<JwtService>;
    jwtSignMock.mockResolvedValue('access.jwt.token');

    configService = {
      get: jest.fn((key: string) => {
        if (key === 'JWT_REFRESH_EXPIRES_IN') return '7d';
        if (key === 'ADMIN_EMAIL') return 'admin@example.com';
        if (key === 'ADMIN_PASSWORD') return 'Admin@123456';
        if (key === 'ADMIN_DISPLAY_NAME') return 'System Admin';
        if (key === 'NODE_ENV') return 'development';
        return undefined;
      }),
    } as unknown as jest.Mocked<ConfigService>;

    logger = {
      log: jest.fn(),
      error: jest.fn(),
      warn: jest.fn(),
      debug: jest.fn(),
      verbose: jest.fn(),
    } as unknown as jest.Mocked<CustomLogger>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(Team.name), useValue: teamModel },
        {
          provide: getModelToken(RefreshToken.name),
          useValue: refreshTokenModel,
        },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: configService },
        { provide: CustomLogger, useValue: logger },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('validateUser (mục 16.1)', () => {
    it('không tìm thấy user → trả null, KHÔNG throw', async () => {
      const chain = chainable(null);
      userModel.findOne.mockReturnValue(chain);

      const result = await service.validateUser(EMAIL, 'password123');

      expect(result).toBeNull();
      // `.select('+password')` để lấy hash verify — không trả hash ra DTO mặc định.
      expect(chain.select).toHaveBeenCalledWith('+password');
      expect(chain.lean).toHaveBeenCalled();
      expect(argon2.verify).not.toHaveBeenCalled();
    });

    it('sai password (argon2.verify false) → trả null, KHÔNG throw', async () => {
      const chain = chainable(buildUserDoc());
      userModel.findOne.mockReturnValue(chain);
      (argon2.verify as jest.Mock).mockResolvedValue(false);

      const result = await service.validateUser(EMAIL, 'wrongpass');

      expect(result).toBeNull();
      expect(argon2.verify).toHaveBeenCalledWith('$argon2id$hash', 'wrongpass');
    });

    it('đúng password → trả UserDocument (kèm password để login dùng)', async () => {
      const chain = chainable(buildUserDoc());
      userModel.findOne.mockReturnValue(chain);
      (argon2.verify as jest.Mock).mockResolvedValue(true);

      const result = await service.validateUser(EMAIL, 'password123');

      expect(result).not.toBeNull();
      expect((result as any).email).toBe(EMAIL);
    });
  });

  describe('login (mục 16.1 + 6.3)', () => {
    it('sai credentials → UnauthorizedException("Invalid email or password")', async () => {
      jest.spyOn(service, 'validateUser').mockResolvedValue(null);

      await expect(
        service.login({ email: EMAIL, password: 'wrongpass' }),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        service.login({ email: EMAIL, password: 'wrongpass' }),
      ).rejects.toThrow('Invalid email or password');
    });

    it('user status=BLOCKED → ForbiddenException("Account is blocked")', async () => {
      jest
        .spyOn(service, 'validateUser')
        .mockResolvedValue(buildUserDoc({ status: UserStatus.BLOCKED }) as any);

      await expect(
        service.login({ email: EMAIL, password: 'password123' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.login({ email: EMAIL, password: 'password123' }),
      ).rejects.toThrow('Account is blocked');
    });

    it('login thành công → trả accessToken + user (UserPublicDto) + refreshToken raw', async () => {
      jest
        .spyOn(service, 'validateUser')
        .mockResolvedValue(buildUserDoc() as any);
      refreshTokenModel.create.mockResolvedValue({});
      // fire-and-forget updateOne lastLoginAt — trả chainable để .exec() resolve.
      userModel.updateOne.mockReturnValue(chainable({}));

      const result = await service.login({
        email: EMAIL,
        password: 'password123',
      });

      expect(result.accessToken).toBe('access.jwt.token');
      // UserPublicDto: chỉ {_id, email, displayName, role} — KHÔNG password/status.
      expect(result.user).toEqual({
        _id: USER_ID,
        email: EMAIL,
        displayName: 'System Admin',
        role: UserRole.ADMIN,
      });
      expect((result.user as any).password).toBeUndefined();
      expect((result.user as any).status).toBeUndefined();
      // Refresh token raw (UUID) trả về để controller set cookie.
      expect(typeof result.refreshToken).toBe('string');
      expect(result.refreshToken.length).toBeGreaterThan(0);
      // signAsync với payload { sub (ObjectId string), email, role } — không nhét password.
      expect(jwtSignMock).toHaveBeenCalledWith({
        sub: USER_ID,
        email: EMAIL,
        role: UserRole.ADMIN,
      });
      // Refresh token được create 1 lần (hash lưu DB, raw trả client).
      expect(refreshTokenModel.create).toHaveBeenCalledTimes(1);
    });

    it('login thành công → cập nhật lastLoginAt (fire-and-forget)', async () => {
      jest
        .spyOn(service, 'validateUser')
        .mockResolvedValue(buildUserDoc() as any);
      refreshTokenModel.create.mockResolvedValue({});
      const updateChain = chainable({});
      userModel.updateOne.mockReturnValue(updateChain);

      await service.login({ email: EMAIL, password: 'password123' });

      expect(userModel.updateOne).toHaveBeenCalledWith(
        { _id: USER_ID },
        { $set: { lastLoginAt: expect.any(Date) } },
      );
    });
  });

  describe('refresh — 4 nhánh + CAS race (mục 7.2.1 / 16.3)', () => {
    const RAW = 'refresh-token-uuid-1';
    // tokenHash = SHA-256 của RAW (dùng thật crypto)
    const tokenHash = createHash('sha256').update(RAW).digest('hex');

    beforeEach(() => {
      refreshTokenModel.create.mockResolvedValue({});
      refreshTokenModel.updateOne.mockReturnValue(chainable({}));
    });

    it('nhánh 1: token không tồn tại → 401 "Invalid or expired refresh token", revokeFamily KHÔNG gọi', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(null));
      const updateManySpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue();

      await expect(service.refresh(RAW)).rejects.toThrow(
        'Invalid or expired refresh token',
      );
      expect(updateManySpy).not.toHaveBeenCalled();
    });

    it('nhánh 2: hết hạn (isRevoked=false, expiresAt<now) → 401 cùng msg, revokeFamily KHÔNG gọi', async () => {
      refreshTokenModel.findOne.mockReturnValue(
        chainable({
          tokenHash,
          familyId: 'fam-1',
          isRevoked: false,
          expiresAt: new Date(Date.now() - 1000),
          userId: USER_ID,
        }),
      );
      const updateManySpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue();

      await expect(service.refresh(RAW)).rejects.toThrow(
        'Invalid or expired refresh token',
      );
      expect(updateManySpy).not.toHaveBeenCalled();
    });

    it('nhánh 3: isRevoked=true → 401 "Refresh token reuse detected", revokeFamily gọi 1 lần', async () => {
      refreshTokenModel.findOne.mockReturnValue(
        chainable({
          tokenHash,
          familyId: 'fam-1',
          isRevoked: true,
          expiresAt: new Date(Date.now() + 10000),
          userId: USER_ID,
        }),
      );
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(service.refresh(RAW)).rejects.toThrow(
        'Refresh token reuse detected',
      );
      expect(revokeSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith('fam-1');
    });

    it('nhánh 4: token hợp lệ → mark old revoked (CAS) + create token mới cùng familyId + sign accessToken mới', async () => {
      const existing = {
        tokenHash,
        familyId: 'fam-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 10000),
        userId: USER_ID,
      };
      refreshTokenModel.findOne.mockReturnValue(chainable(existing));
      // CAS thành công (returnDocument: 'before' → trả old doc)
      refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(existing));
      refreshTokenModel.create.mockResolvedValue({});
      userModel.findOne.mockReturnValue(chainable(buildUserDoc()));

      const result = await service.refresh(RAW);

      // CAS filter đúng { tokenHash, isRevoked: false }
      expect(refreshTokenModel.findOneAndUpdate).toHaveBeenCalledWith(
        { tokenHash, isRevoked: false },
        {
          $set: {
            isRevoked: true,
            replacedByTokenHash: expect.any(String),
            rotatedAt: expect.any(Date),
          },
        },
        { returnDocument: 'before' },
      );
      // Token mới tạo cùng familyId (kế thừa phiên).
      expect(refreshTokenModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ familyId: 'fam-1', isRevoked: false }),
      );
      expect(result.accessToken).toBe('access.jwt.token');
      expect(typeof result.refreshToken).toBe('string');
      // Tạo token kế tiếp TRƯỚC khi CAS thu hồi token cũ: phiên luôn có ≥1 token sống.
      expect(refreshTokenModel.create.mock.invocationCallOrder[0]).toBeLessThan(
        refreshTokenModel.findOneAndUpdate.mock.invocationCallOrder[0],
      );
    });

    it('nhánh 5 (CAS race): findOneAndUpdate trả null → coi như reuse → revokeFamily + 401 "Refresh token reuse detected"', async () => {
      const existing = {
        tokenHash,
        familyId: 'fam-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 10000),
        userId: USER_ID,
      };
      refreshTokenModel.findOne.mockReturnValue(chainable(existing));
      // CAS thua race → null
      refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(null));
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(service.refresh(RAW)).rejects.toThrow(
        'Refresh token reuse detected',
      );
      expect(revokeSpy).toHaveBeenCalledWith('fam-1');
      // Token kế tiếp đã tạo trước khi CAS nhưng chưa trao cho ai → bị thu hồi bỏ đi (không rotatedAt).
      expect(refreshTokenModel.updateOne).toHaveBeenCalledWith(
        { tokenHash: expect.any(String) },
        { $set: { isRevoked: true } },
      );
    });

    it('sau rotation, user không còn (deleted) → 401 "Invalid or expired refresh token"', async () => {
      const existing = {
        tokenHash,
        familyId: 'fam-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 10000),
        userId: USER_ID,
      };
      refreshTokenModel.findOne.mockReturnValue(chainable(existing));
      refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(existing));
      refreshTokenModel.create.mockResolvedValue({});
      userModel.findOne.mockReturnValue(chainable(null));

      await expect(service.refresh(RAW)).rejects.toThrow(
        'Invalid or expired refresh token',
      );
    });
  });

  describe('refresh — ân hạn xoay token cho mobile (B5)', () => {
    const RAW = 'rotated-token-uuid';
    const tokenHash = createHash('sha256').update(RAW).digest('hex');
    const rotatedExisting = (overrides: Record<string, unknown> = {}) => ({
      tokenHash,
      familyId: 'fam-1',
      isRevoked: true,
      replacedByTokenHash: 'next-hash',
      rotatedAt: new Date(Date.now() - 5_000),
      expiresAt: new Date(Date.now() + 100_000),
      userId: USER_ID,
      ...overrides,
    });
    const setConfig = (graceSeconds?: string | number) => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'JWT_REFRESH_EXPIRES_IN') return '7d';
        if (key === 'REFRESH_ROTATION_GRACE_SECONDS') return graceSeconds;
        return undefined;
      });
    };
    const liveFamily = (...hashes: string[]) =>
      refreshTokenModel.find.mockReturnValue(
        chainable(hashes.map((hash) => ({ tokenHash: hash }))),
      );

    beforeEach(() => {
      refreshTokenModel.create.mockResolvedValue({});
      refreshTokenModel.updateOne.mockReturnValue(chainable({}));
      // CAS mặc định thắng (trả bản ghi trước khi cập nhật).
      refreshTokenModel.findOneAndUpdate.mockImplementation(() =>
        chainable({ isRevoked: false }),
      );
      userModel.findOne.mockReturnValue(chainable(buildUserDoc()));
    });

    it('mobile + vừa xoay 5s + phiên còn token sống → cấp token MỚI (không phải token cũ), CAS thu hồi token sống kèm rotatedAt, KHÔNG revokeFamily', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
      liveFamily('next-hash');
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      const result = await service.refresh(RAW, { allowRotationGrace: true });

      expect(result.accessToken).toBe('access.jwt.token');
      expect(result.refreshToken).not.toBe(RAW);
      expect(refreshTokenModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ familyId: 'fam-1', isRevoked: false }),
      );
      expect(refreshTokenModel.findOneAndUpdate).toHaveBeenCalledWith(
        { tokenHash: 'next-hash', isRevoked: false },
        {
          $set: {
            isRevoked: true,
            replacedByTokenHash: expect.any(String),
            rotatedAt: expect.any(Date),
          },
        },
        { returnDocument: 'before' },
      );
      expect(revokeSpy).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('token mới cấp trong ân hạn chính là token được trỏ tới bởi replacedByTokenHash của token sống cũ (chuỗi xoay liền mạch) và được tạo TRƯỚC khi CAS', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
      liveFamily('next-hash');

      const result = await service.refresh(RAW, { allowRotationGrace: true });

      const newHash = createHash('sha256')
        .update(result.refreshToken)
        .digest('hex');
      expect(refreshTokenModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ tokenHash: newHash }),
      );
      expect(
        refreshTokenModel.findOneAndUpdate.mock.calls[0][1].$set
          .replacedByTokenHash,
      ).toBe(newHash);
      expect(refreshTokenModel.create.mock.invocationCallOrder[0]).toBeLessThan(
        refreshTokenModel.findOneAndUpdate.mock.invocationCallOrder[0],
      );
    });

    it('KHÔNG bật allowRotationGrace (web) → vẫn reuse detected, revokeFamily + 401, không cấp token', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(service.refresh(RAW)).rejects.toThrow(
        'Refresh token reuse detected',
      );
      await expect(
        service.refresh(RAW, { allowRotationGrace: false }),
      ).rejects.toThrow('Refresh token reuse detected');
      expect(revokeSpy).toHaveBeenCalledWith('fam-1');
      expect(refreshTokenModel.create).not.toHaveBeenCalled();
    });

    it('quá ân hạn (xoay 31s trước, mặc định 30s) → reuse detected + revokeFamily', async () => {
      refreshTokenModel.findOne.mockReturnValue(
        chainable(
          rotatedExisting({ rotatedAt: new Date(Date.now() - 31_000) }),
        ),
      );
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
      expect(revokeSpy).toHaveBeenCalledWith('fam-1');
      expect(refreshTokenModel.create).not.toHaveBeenCalled();
    });

    it('token bị thu hồi KHÔNG do xoay (không có rotatedAt: logout/đổi mật khẩu/bản ghi cũ) → không ân hạn', async () => {
      refreshTokenModel.findOne.mockReturnValue(
        chainable(
          rotatedExisting({ rotatedAt: undefined, replacedByTokenHash: null }),
        ),
      );
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
      expect(revokeSpy).toHaveBeenCalledTimes(1);
    });

    it('phiên đã bị kết thúc (không còn token sống: logout/đổi mật khẩu/admin thu hồi) → KHÔNG ân hạn, revokeFamily + 401, không tạo token', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
      liveFamily();
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
      expect(revokeSpy).toHaveBeenCalledWith('fam-1');
      expect(refreshTokenModel.create).not.toHaveBeenCalled();
    });

    it('token đã hết hạn tuyệt đối dù mới xoay → không ân hạn', async () => {
      refreshTokenModel.findOne.mockReturnValue(
        chainable(rotatedExisting({ expiresAt: new Date(Date.now() - 1) })),
      );
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
      expect(revokeSpy).toHaveBeenCalledTimes(1);
    });

    it('REFRESH_ROTATION_GRACE_SECONDS=0 → tắt ân hạn (reuse tuyệt đối), không warn', async () => {
      setConfig('0');
      refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
      const revokeSpy = jest
        .spyOn(service, 'revokeFamily')
        .mockResolvedValue(undefined);

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
      expect(revokeSpy).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('cấu hình 60s: token xoay 45s trước vẫn được ân hạn', async () => {
      setConfig('60');
      refreshTokenModel.findOne.mockReturnValue(
        chainable(
          rotatedExisting({ rotatedAt: new Date(Date.now() - 45_000) }),
        ),
      );
      liveFamily('next-hash');

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).resolves.toEqual(
        expect.objectContaining({ accessToken: 'access.jwt.token' }),
      );
    });

    it.each([
      'off',
      'false',
      'abc',
      '-1',
      'NaN',
      'Infinity',
      '',
      '  ',
      '1e3',
      '5.5',
    ])(
      'cấu hình sai %j → FAIL-SAFE: ân hạn TẮT (không bật) + warn đúng một lần dù gọi nhiều lần',
      async (garbage) => {
        setConfig(garbage);
        refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
        const revokeSpy = jest
          .spyOn(service, 'revokeFamily')
          .mockResolvedValue(undefined);

        for (let i = 0; i < 2; i += 1) {
          await expect(
            service.refresh(RAW, { allowRotationGrace: true }),
          ).rejects.toThrow('Refresh token reuse detected');
        }
        expect(revokeSpy).toHaveBeenCalledTimes(2);
        expect(refreshTokenModel.create).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('REFRESH_ROTATION_GRACE_SECONDS'),
        );
      },
    );

    it('chưa đặt biến (undefined) → mặc định 30s: xoay 20s trước còn ân hạn, 40s trước thì không', async () => {
      setConfig(undefined);
      liveFamily('next-hash');
      refreshTokenModel.findOne.mockReturnValue(
        chainable(
          rotatedExisting({ rotatedAt: new Date(Date.now() - 20_000) }),
        ),
      );
      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).resolves.toBeDefined();

      refreshTokenModel.findOne.mockReturnValue(
        chainable(
          rotatedExisting({ rotatedAt: new Date(Date.now() - 40_000) }),
        ),
      );
      jest.spyOn(service, 'revokeFamily').mockResolvedValue(undefined);
      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
    });

    it('cấu hình rất lớn (9999) bị chặn ở trần 120s', async () => {
      setConfig('9999');
      refreshTokenModel.findOne.mockReturnValue(
        chainable(
          rotatedExisting({ rotatedAt: new Date(Date.now() - 200_000) }),
        ),
      );
      jest.spyOn(service, 'revokeFamily').mockResolvedValue(undefined);
      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Refresh token reuse detected');
    });

    it('trong ân hạn nhưng user đã bị xoá mềm → 401 "Invalid or expired refresh token", không tạo token', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
      liveFamily('next-hash');
      userModel.findOne.mockReturnValue(chainable(null));

      await expect(
        service.refresh(RAW, { allowRotationGrace: true }),
      ).rejects.toThrow('Invalid or expired refresh token');
      expect(refreshTokenModel.create).not.toHaveBeenCalled();
    });

    it('token còn sống hợp lệ + mobile → đi nhánh 4 bình thường, KHÔNG dùng đường ân hạn', async () => {
      const live = {
        tokenHash,
        familyId: 'fam-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 10_000),
        userId: USER_ID,
      };
      refreshTokenModel.findOne.mockReturnValue(chainable(live));

      await service.refresh(RAW, { allowRotationGrace: true });

      expect(refreshTokenModel.find).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    describe('tranh chấp song song (M-1 / M-2)', () => {
      const live = {
        tokenHash,
        familyId: 'fam-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 10_000),
        userId: USER_ID,
      };

      it('M-1: mobile thua CAS vì request song song vừa xoay cùng token → KHÔNG revokeFamily, đi đường ân hạn và cấp token', async () => {
        // findOne lần 1: token còn sống; lần 2 (đọc lại sau khi thua CAS): đã bị người thắng xoay.
        refreshTokenModel.findOne
          .mockReturnValueOnce(chainable(live))
          .mockReturnValueOnce(chainable(rotatedExisting()));
        // CAS lần 1 (nhánh 4) thua; CAS ở đường ân hạn thắng.
        refreshTokenModel.findOneAndUpdate
          .mockReturnValueOnce(chainable(null))
          .mockReturnValue(chainable({ isRevoked: false }));
        liveFamily('winner-new-hash');
        const revokeSpy = jest
          .spyOn(service, 'revokeFamily')
          .mockResolvedValue(undefined);

        const result = await service.refresh(RAW, {
          allowRotationGrace: true,
        });

        expect(result.accessToken).toBe('access.jwt.token');
        expect(revokeSpy).not.toHaveBeenCalled();
        // Token tạo ở nhánh 4 (thua) bị bỏ; token ân hạn được cấp.
        expect(refreshTokenModel.create).toHaveBeenCalledTimes(2);
        expect(refreshTokenModel.updateOne).toHaveBeenCalledTimes(1);
      });

      it('M-1: WEB thua CAS → KHÔNG BAO GIỜ vào đường ân hạn (dù người thắng vừa xoay trong ân hạn), revokeFamily + 401', async () => {
        // Bẫy: nếu code lỡ cho web fallback, lần đọc lại sẽ thấy token "vừa xoay trong ân hạn" và sẽ cấp token.
        refreshTokenModel.findOne
          .mockReturnValueOnce(chainable(live))
          .mockReturnValue(chainable(rotatedExisting()));
        refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(null));
        liveFamily('winner-new-hash');
        const graceSpy = jest.spyOn(service as any, 'refreshWithinGrace');
        const revokeSpy = jest
          .spyOn(service, 'revokeFamily')
          .mockResolvedValue(undefined);

        for (const options of [undefined, { allowRotationGrace: false }]) {
          refreshTokenModel.findOne
            .mockReset()
            .mockReturnValueOnce(chainable(live))
            .mockReturnValue(chainable(rotatedExisting()));
          await expect(service.refresh(RAW, options)).rejects.toThrow(
            'Refresh token reuse detected',
          );
        }

        expect(graceSpy).not.toHaveBeenCalled();
        expect(revokeSpy).toHaveBeenCalledTimes(2);
        expect(revokeSpy).toHaveBeenCalledWith('fam-1');
        // Web không đọc lại token, không chụp phiên, không cấp token thứ hai.
        expect(refreshTokenModel.find).not.toHaveBeenCalled();
        expect(refreshTokenModel.findOne).toHaveBeenCalledTimes(1);
        expect(refreshTokenModel.create).toHaveBeenCalledTimes(2); // 1 token tạm mỗi lần, đều bị bỏ
        expect(refreshTokenModel.updateOne).toHaveBeenCalledTimes(2);
      });

      it('M-1: mobile thua CAS nhưng token bị thu hồi KHÔNG do xoay (logout/đổi mật khẩu xen giữa) → revokeFamily + 401', async () => {
        refreshTokenModel.findOne
          .mockReturnValueOnce(chainable(live))
          .mockReturnValueOnce(
            chainable({ ...live, isRevoked: true, rotatedAt: undefined }),
          );
        refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(null));
        const revokeSpy = jest
          .spyOn(service, 'revokeFamily')
          .mockResolvedValue(undefined);

        await expect(
          service.refresh(RAW, { allowRotationGrace: true }),
        ).rejects.toThrow('Refresh token reuse detected');
        expect(revokeSpy).toHaveBeenCalledWith('fam-1');
        expect(refreshTokenModel.find).not.toHaveBeenCalled();
      });

      describe('lỗi DB giữa create và CAS → không để token mồ côi', () => {
        const boom = new Error('mongo down');
        const failingChain = () => ({
          lean: jest.fn().mockReturnThis(),
          exec: jest.fn().mockRejectedValue(boom),
        });
        const discardedHashes = () =>
          refreshTokenModel.updateOne.mock.calls.map(
            (call: any[]) => call[0].tokenHash,
          );

        it('nhánh xoay thường: CAS ném lỗi → thu hồi token vừa tạo (đúng hash đã create) rồi ném lại LỖI GỐC, không revokeFamily', async () => {
          refreshTokenModel.findOne.mockReturnValue(chainable(live));
          refreshTokenModel.findOneAndUpdate.mockReturnValue(failingChain());
          const revokeSpy = jest
            .spyOn(service, 'revokeFamily')
            .mockResolvedValue(undefined);

          await expect(
            service.refresh(RAW, { allowRotationGrace: true }),
          ).rejects.toBe(boom);

          const createdHash =
            refreshTokenModel.create.mock.calls[0][0].tokenHash;
          expect(discardedHashes()).toEqual([createdHash]);
          expect(refreshTokenModel.updateOne).toHaveBeenCalledWith(
            { tokenHash: createdHash },
            { $set: { isRevoked: true } },
          );
          expect(revokeSpy).not.toHaveBeenCalled();
        });

        it('nhánh xoay thường (web): cùng hành vi, lỗi gốc được giữ nguyên', async () => {
          refreshTokenModel.findOne.mockReturnValue(chainable(live));
          refreshTokenModel.findOneAndUpdate.mockReturnValue(failingChain());

          await expect(service.refresh(RAW)).rejects.toBe(boom);
          expect(discardedHashes()).toHaveLength(1);
        });

        it('dọn dẹp cũng lỗi → vẫn ném LỖI GỐC (không bị che), ghi logger.error', async () => {
          refreshTokenModel.findOne.mockReturnValue(chainable(live));
          refreshTokenModel.findOneAndUpdate.mockReturnValue(failingChain());
          refreshTokenModel.updateOne.mockReturnValue({
            exec: jest.fn().mockRejectedValue(new Error('cleanup failed')),
          });

          await expect(service.refresh(RAW)).rejects.toBe(boom);
          expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('cleanup failed'),
          );
        });

        it('vòng ân hạn: CAS đầu tiên ném lỗi (chưa thay token sống nào) → thu hồi token vừa tạo rồi ném lại lỗi gốc', async () => {
          refreshTokenModel.findOne.mockReturnValue(
            chainable(rotatedExisting()),
          );
          liveFamily('live-1');
          refreshTokenModel.findOneAndUpdate.mockReturnValue(failingChain());

          await expect(
            service.refresh(RAW, { allowRotationGrace: true }),
          ).rejects.toBe(boom);

          const createdHash =
            refreshTokenModel.create.mock.calls[0][0].tokenHash;
          expect(discardedHashes()).toEqual([createdHash]);
        });

        it('vòng ân hạn: đã thay được 1 token sống rồi CAS sau ném lỗi → GIỮ token kế nhiệm (bỏ đi sẽ làm phiên chết), ném lại lỗi gốc', async () => {
          refreshTokenModel.findOne.mockReturnValue(
            chainable(rotatedExisting()),
          );
          liveFamily('live-1', 'live-2');
          refreshTokenModel.findOneAndUpdate
            .mockReturnValueOnce(chainable({ isRevoked: false }))
            .mockReturnValueOnce(failingChain());

          await expect(
            service.refresh(RAW, { allowRotationGrace: true }),
          ).rejects.toBe(boom);

          expect(refreshTokenModel.updateOne).not.toHaveBeenCalled();
        });
      });

      it('M-2: thua mọi CAS ở lần 1 (request khác xoay trước) → bỏ token vừa tạo, chụp lại phiên, lần 2 thắng — mỗi lần thử chỉ để lại tối đa 1 token sống', async () => {
        refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
        refreshTokenModel.find
          .mockReturnValueOnce(chainable([{ tokenHash: 'stale-live' }]))
          .mockReturnValueOnce(chainable([{ tokenHash: 'other-new' }]));
        refreshTokenModel.findOneAndUpdate
          .mockReturnValueOnce(chainable(null))
          .mockReturnValueOnce(chainable({ isRevoked: false }));

        const result = await service.refresh(RAW, {
          allowRotationGrace: true,
        });

        expect(result.refreshToken).toEqual(expect.any(String));
        expect(refreshTokenModel.create).toHaveBeenCalledTimes(2);
        // Token của lần thua bị thu hồi, token của lần thắng (được trả về) không bị.
        const discarded = refreshTokenModel.updateOne.mock.calls.map(
          (call: any[]) => call[0].tokenHash,
        );
        const returnedHash = createHash('sha256')
          .update(result.refreshToken)
          .digest('hex');
        expect(discarded).toHaveLength(1);
        expect(discarded).not.toContain(returnedHash);
        expect(
          refreshTokenModel.findOneAndUpdate.mock.calls[1][0].tokenHash,
        ).toBe('other-new');
      });

      it('M-2/m-4: phiên bị thu hồi xen giữa (CAS thua, chụp lại rỗng) → revokeFamily + 401, token vừa tạo bị bỏ (không hồi sinh phiên)', async () => {
        refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
        refreshTokenModel.find
          .mockReturnValueOnce(chainable([{ tokenHash: 'was-live' }]))
          .mockReturnValueOnce(chainable([]));
        refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(null));
        const revokeSpy = jest
          .spyOn(service, 'revokeFamily')
          .mockResolvedValue(undefined);

        await expect(
          service.refresh(RAW, { allowRotationGrace: true }),
        ).rejects.toThrow('Refresh token reuse detected');
        expect(revokeSpy).toHaveBeenCalledWith('fam-1');
        expect(refreshTokenModel.updateOne).toHaveBeenCalledTimes(1);
      });

      it('M-2: tranh chấp kéo dài (thua cả 5 lần) → 401 "Invalid or expired refresh token", KHÔNG revokeFamily, mọi token vừa tạo đều bị bỏ', async () => {
        refreshTokenModel.findOne.mockReturnValue(chainable(rotatedExisting()));
        liveFamily('always-moving');
        refreshTokenModel.findOneAndUpdate.mockReturnValue(chainable(null));
        const revokeSpy = jest
          .spyOn(service, 'revokeFamily')
          .mockResolvedValue(undefined);

        await expect(
          service.refresh(RAW, { allowRotationGrace: true }),
        ).rejects.toThrow('Invalid or expired refresh token');
        expect(revokeSpy).not.toHaveBeenCalled();
        expect(refreshTokenModel.create).toHaveBeenCalledTimes(5);
        expect(refreshTokenModel.updateOne).toHaveBeenCalledTimes(5);
      });
    });
  });

  describe('logout (mục 16.1 — idempotent)', () => {
    it('thiếu token → no-op, KHÔNG truy vấn DB', async () => {
      await service.logout(undefined, USER_ID);
      expect(refreshTokenModel.findOne).not.toHaveBeenCalled();
      expect(refreshTokenModel.updateMany).not.toHaveBeenCalled();
    });

    it('userId không hợp lệ → no-op, KHÔNG truy vấn DB', async () => {
      await service.logout('some-token', 'undefined');
      expect(refreshTokenModel.findOne).not.toHaveBeenCalled();
    });

    it('có token của chính user → thu hồi CẢ PHIÊN (familyId) bằng isRevoked=true (không xoá để giữ audit trail)', async () => {
      refreshTokenModel.findOne.mockReturnValue(
        chainable({ familyId: 'fam-1' }),
      );
      refreshTokenModel.updateMany.mockReturnValue(
        chainable({ modifiedCount: 2 }),
      );

      await service.logout('some-token', USER_ID);

      // Tra theo cả tokenHash VÀ userId của người đang đăng nhập.
      expect(refreshTokenModel.findOne).toHaveBeenCalledWith({
        tokenHash: expect.any(String),
        userId: expect.objectContaining({}),
      });
      expect(String(refreshTokenModel.findOne.mock.calls[0][0].userId)).toBe(
        USER_ID,
      );
      expect(refreshTokenModel.updateMany).toHaveBeenCalledWith(
        { familyId: 'fam-1' },
        { $set: { isRevoked: true } },
      );
    });

    it('token thuộc user KHÁC (truy vấn theo userId không khớp) hoặc không tồn tại → KHÔNG throw, không thu hồi gì', async () => {
      refreshTokenModel.findOne.mockReturnValue(chainable(null));

      await expect(
        service.logout('someone-elses-token', USER_ID),
      ).resolves.toBeUndefined();
      expect(refreshTokenModel.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('revokeFamily (mục 16.1)', () => {
    it('updateMany theo familyId, không throw nếu không khớp', async () => {
      const chain = chainable({ modifiedCount: 0 });
      refreshTokenModel.updateMany.mockReturnValue(chain);

      await expect(service.revokeFamily('fam-1')).resolves.toBeUndefined();
      expect(refreshTokenModel.updateMany).toHaveBeenCalledWith(
        { familyId: 'fam-1' },
        { $set: { isRevoked: true } },
      );
    });
  });

  describe('seedAdmin — 5 edge cases (mục 16.9 / 7.4.1)', () => {
    beforeEach(() => {
      // Mặc định: dev env, có đủ env.
      configService.get.mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'development';
        if (key === 'ADMIN_EMAIL') return 'admin@example.com';
        if (key === 'ADMIN_PASSWORD') return 'Admin@123456';
        if (key === 'ADMIN_DISPLAY_NAME') return 'System Admin';
        if (key === 'JWT_REFRESH_EXPIRES_IN') return '7d';
        return undefined;
      });
    });

    it('case 1: users rỗng + dev + có env → tạo 1 admin, argon2.hash gọi 1 lần', async () => {
      userModel.countDocuments.mockReturnValue(chainable(0));
      userModel.create.mockResolvedValue({});

      await service.seedAdmin();

      expect(argon2.hash).toHaveBeenCalledTimes(1);
      expect(argon2.hash).toHaveBeenCalledWith('Admin@123456');
      expect(userModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'admin@example.com',
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          deletedAt: null,
        }),
      );
      // Log thông báo seed thành công.
      expect(logger.log).toHaveBeenCalled();
    });

    it('case 2: users đã có 1 user (kể cả BLOCKED) → SKIP, argon2.hash KHÔNG gọi', async () => {
      userModel.countDocuments.mockReturnValue(chainable(1));

      await service.seedAdmin();

      expect(argon2.hash).not.toHaveBeenCalled();
      expect(userModel.create).not.toHaveBeenCalled();
    });

    it('case 3: NODE_ENV=test → SKIP hoàn toàn (không count, không hash)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'test';
        if (key === 'ADMIN_EMAIL') return 'admin@example.com';
        if (key === 'ADMIN_PASSWORD') return 'Admin@123456';
        return undefined;
      });

      await service.seedAdmin();

      expect(userModel.countDocuments).not.toHaveBeenCalled();
      expect(argon2.hash).not.toHaveBeenCalled();
    });

    it('case 4: production + thiếu ADMIN_PASSWORD → throw (app không boot)', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'production';
        if (key === 'ADMIN_EMAIL') return 'admin@example.com';
        if (key === 'ADMIN_PASSWORD') return undefined; // thiếu
        return undefined;
      });
      userModel.countDocuments.mockReturnValue(chainable(0));

      await expect(service.seedAdmin()).rejects.toThrow(
        'ADMIN_EMAIL/ADMIN_PASSWORD must be set in production',
      );
      expect(argon2.hash).not.toHaveBeenCalled();
    });

    it('case 5: dev + thiếu env → dùng default + logger.warn gọi 1 lần', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'NODE_ENV') return 'development';
        if (key === 'ADMIN_EMAIL') return undefined; // thiếu
        if (key === 'ADMIN_PASSWORD') return undefined; // thiếu
        if (key === 'ADMIN_DISPLAY_NAME') return undefined;
        return undefined;
      });
      userModel.countDocuments.mockReturnValue(chainable(0));
      userModel.create.mockResolvedValue({});

      await service.seedAdmin();

      // Dùng default credentials.
      expect(argon2.hash).toHaveBeenCalledWith('Admin@123456');
      expect(userModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'admin@example.com',
          displayName: 'System Admin',
        }),
      );
      // Cảnh báo qua CustomLogger.warn (KHÔNG dùng console.warn — chuẩn skill).
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Using default admin credentials — change before production',
      );
    });

    it('argon2 hash fail → throw (app crash sớm, không boot không admin)', async () => {
      userModel.countDocuments.mockReturnValue(chainable(0));
      (argon2.hash as jest.Mock).mockRejectedValue(new Error('no entropy'));

      await expect(service.seedAdmin()).rejects.toThrow(
        /Failed to hash admin password during seed/,
      );
    });
  });
  describe('getMe — mở rộng CRM (teamId, managedTeamIds)', () => {
    const TEAM_ID = '65e1f0a1b2c3d4e5f6a7b8d1';

    it('MANAGER: trả teamId và danh sách nhóm đang quản lý (chỉ nhóm chưa xóa mềm)', async () => {
      userModel.findOne.mockReturnValue(
        chainable(buildUserDoc({ role: UserRole.MANAGER, teamId: TEAM_ID })),
      );
      teamModel.find.mockReturnValue(
        chainable([{ _id: TEAM_ID }, { _id: 'team-2' }]),
      );

      const me = await service.getMe(USER_ID);

      expect(teamModel.find).toHaveBeenCalledWith({
        managerIds: USER_ID,
        deletedAt: null,
      });
      expect(me).toMatchObject({
        role: UserRole.MANAGER,
        teamId: TEAM_ID,
        managedTeamIds: [TEAM_ID, 'team-2'],
      });
      expect((me as any).password).toBeUndefined();
    });

    it('ADMIN cũ chưa có field teamId: teamId=null, managedTeamIds rỗng và KHÔNG truy vấn teams', async () => {
      userModel.findOne.mockReturnValue(chainable(buildUserDoc()));

      const me = await service.getMe(USER_ID);

      expect(me.teamId).toBeNull();
      expect(me.managedTeamIds).toEqual([]);
      expect(teamModel.find).not.toHaveBeenCalled();
    });
  });
});

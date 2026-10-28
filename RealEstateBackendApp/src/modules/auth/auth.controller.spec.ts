/* eslint-disable @typescript-eslint/unbound-method -- mock jest.fn() được truyền vào expect(), không gọi tách khỏi object */
/**
 * AuthController unit spec — contract mục 6.1 / 6.3 / 8 (FastifyRequest shape).
 *
 * Bao phủ 4 endpoints:
 * - POST /auth/login → gọi authService.login, set refresh cookie, trả { accessToken, user }.
 * - POST /auth/refresh → đọc cookie `refreshToken`; thiếu → 401 "Invalid or expired refresh token";
 *   đủ → gọi authService.refresh, set cookie mới, trả { accessToken }.
 * - POST /auth/logout → gọi authService.logout (idempotent), clear cookie, trả
 *   { message: "Logged out successfully" }.
 * - GET /auth/me → gọi authService.getMe với sub từ payload.
 *
 * Mock FastifyRequest/FastifyReply shape (KHÔNG Express — mục 16.8):
 * - `req.cookies` là object (do @fastify/cookie parse, guard không đọc raw cookie).
 * - `reply.setCookie` / `reply.clearCookie` từ @fastify/cookie.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserRole } from '../../common/enums/user-role.enum';

function mockReply(): FastifyReply {
  return {
    setCookie: jest.fn(),
    clearCookie: jest.fn(),
  } as unknown as FastifyReply;
}

function mockRequest(
  cookies: Record<string, string> = {},
  headers: Record<string, string> = {},
): FastifyRequest {
  return { cookies, headers } as unknown as FastifyRequest;
}

const MOBILE_HEADERS = { 'x-client-type': 'mobile' };
const CURRENT_USER = {
  sub: '65e1f0a1b2c3d4e5f6a7b8c9',
  email: 'admin@example.com',
  role: UserRole.ADMIN,
};

describe('AuthController — contract mục 6.1/6.3', () => {
  let controller: AuthController;
  let authService: jest.Mocked<AuthService>;

  beforeEach(async () => {
    authService = {
      login: jest.fn(),
      refresh: jest.fn(),
      logout: jest.fn(),
      getMe: jest.fn(),
    } as unknown as jest.Mocked<AuthService>;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  describe('POST /auth/login', () => {
    it('login thành công → set refresh cookie + trả { accessToken, user } (mục 6.1)', async () => {
      authService.login.mockResolvedValue({
        accessToken: 'access.jwt',
        refreshToken: 'refresh-uuid',
        user: {
          _id: '65e1f0a1b2c3d4e5f6a7b8c9',
          email: 'admin@example.com',
          displayName: 'System Admin',
          role: UserRole.ADMIN,
        },
      });
      const reply = mockReply();

      const result = await controller.login(
        { email: 'admin@example.com', password: 'Admin@123456' },
        mockRequest(),
        reply,
      );

      expect(authService.login).toHaveBeenCalledWith({
        email: 'admin@example.com',
        password: 'Admin@123456',
      });
      // Refresh cookie: HttpOnly, SameSite=Strict, Path=/api/v1/auth, maxAge 7 ngày.
      expect(reply.setCookie).toHaveBeenCalledWith(
        'refreshToken',
        'refresh-uuid',
        expect.objectContaining({
          httpOnly: true,
          sameSite: 'strict',
          path: '/api/v1/auth',
          maxAge: 60 * 60 * 24 * 7,
        }),
      );
      // Response KHÔNG trả refresh token raw (chỉ qua cookie).
      expect(result).toEqual({
        accessToken: 'access.jwt',
        user: expect.objectContaining({ email: 'admin@example.com' }),
      });
      expect((result as any).refreshToken).toBeUndefined();
    });
  });

  describe('POST /auth/refresh', () => {
    it('thiếu cookie refreshToken → UnauthorizedException("Invalid or expired refresh token") (mục 6.3)', async () => {
      const req = mockRequest({});
      const reply = mockReply();

      await expect(controller.refresh(req, reply, {})).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(controller.refresh(req, reply, {})).rejects.toThrow(
        'Invalid or expired refresh token',
      );
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it('có cookie → gọi authService.refresh, set cookie mới, trả { accessToken } (mục 6.1)', async () => {
      const req = mockRequest({ refreshToken: 'old-uuid' });
      const reply = mockReply();
      authService.refresh.mockResolvedValue({
        accessToken: 'new.access.jwt',
        refreshToken: 'new-refresh-uuid',
      });

      const result = await controller.refresh(req, reply, {});

      expect(authService.refresh).toHaveBeenCalledWith('old-uuid', {
        allowRotationGrace: false,
      });
      expect(reply.setCookie).toHaveBeenCalledWith(
        'refreshToken',
        'new-refresh-uuid',
        expect.any(Object),
      );
      expect(result).toEqual({ accessToken: 'new.access.jwt' });
    });
  });

  describe('POST /auth/logout', () => {
    it('logout → gọi authService.logout + clear cookie + trả { message: "Logged out successfully" } (mục 6.1)', async () => {
      const req = mockRequest({ refreshToken: 'some-uuid' });
      const reply = mockReply();
      authService.logout.mockResolvedValue();

      const result = await controller.logout(req, reply, {}, CURRENT_USER);

      expect(authService.logout).toHaveBeenCalledWith(
        'some-uuid',
        CURRENT_USER.sub,
      );
      expect(reply.clearCookie).toHaveBeenCalledWith(
        'refreshToken',
        expect.objectContaining({ path: '/api/v1/auth' }),
      );
      expect(result).toEqual({ message: 'Logged out successfully' });
    });

    it('logout idempotent — thiếu cookie vẫn trả message thành công', async () => {
      const req = mockRequest({});
      const reply = mockReply();
      authService.logout.mockResolvedValue();

      const result = await controller.logout(req, reply, {}, CURRENT_USER);

      // authService.logout(undefined) → no-op; controller vẫn clear cookie + message.
      expect(authService.logout).toHaveBeenCalledWith(
        undefined,
        CURRENT_USER.sub,
      );
      expect(result).toEqual({ message: 'Logged out successfully' });
    });
  });

  describe('Mobile (X-Client-Type: mobile) — D6 / B1-B3', () => {
    const loginResult = {
      accessToken: 'access.jwt',
      refreshToken: 'refresh-uuid',
      user: {
        _id: '65e1f0a1b2c3d4e5f6a7b8c9',
        email: 'admin@example.com',
        displayName: 'System Admin',
        role: UserRole.ADMIN,
      },
    };
    const credentials = {
      email: 'admin@example.com',
      password: 'Admin@123456',
    };

    it('login: trả refreshToken trong body, KHÔNG setCookie', async () => {
      authService.login.mockResolvedValue(loginResult);
      const reply = mockReply();

      const result = await controller.login(
        credentials,
        mockRequest({}, MOBILE_HEADERS),
        reply,
      );

      expect(result).toEqual({
        accessToken: 'access.jwt',
        refreshToken: 'refresh-uuid',
        user: expect.objectContaining({ email: 'admin@example.com' }),
      });
      expect(reply.setCookie).not.toHaveBeenCalled();
    });

    it.each([
      ['không có header', {}],
      ['header web', { 'x-client-type': 'web' }],
      ['header rác', { 'x-client-type': 'mobile-app' }],
      ['header lặp bị nối', { 'x-client-type': 'mobile, web' }],
      ['header rỗng', { 'x-client-type': '' }],
    ])(
      'login: %s => hành vi web, KHÔNG BAO GIỜ có refreshToken trong body',
      async (_label, headers) => {
        authService.login.mockResolvedValue(loginResult);
        const reply = mockReply();

        const result = await controller.login(
          credentials,
          mockRequest({}, headers),
          reply,
        );

        expect(reply.setCookie).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(result)).not.toContain('refresh-uuid');
        expect(Object.keys(result)).toEqual(['accessToken', 'user']);
      },
    );

    it('header X-Client-Type không phân biệt hoa/thường và khoảng trắng ("  Mobile ")', async () => {
      authService.login.mockResolvedValue(loginResult);
      const reply = mockReply();

      const result = await controller.login(
        credentials,
        mockRequest({}, { 'x-client-type': '  Mobile ' }),
        reply,
      );

      expect((result as { refreshToken?: string }).refreshToken).toBe(
        'refresh-uuid',
      );
      expect(reply.setCookie).not.toHaveBeenCalled();
    });

    it('refresh: đọc refreshToken từ body, bật ân hạn, trả { accessToken, refreshToken }, KHÔNG setCookie', async () => {
      authService.refresh.mockResolvedValue({
        accessToken: 'new.access.jwt',
        refreshToken: 'new-refresh-uuid',
      });
      const reply = mockReply();

      const result = await controller.refresh(
        mockRequest({}, MOBILE_HEADERS),
        reply,
        { refreshToken: 'old-uuid' },
      );

      expect(authService.refresh).toHaveBeenCalledWith('old-uuid', {
        allowRotationGrace: true,
      });
      expect(result).toEqual({
        accessToken: 'new.access.jwt',
        refreshToken: 'new-refresh-uuid',
      });
      expect(reply.setCookie).not.toHaveBeenCalled();
    });

    it('refresh: thiếu / rỗng token trong body => 401 "Invalid or expired refresh token", không gọi service', async () => {
      const req = mockRequest({}, MOBILE_HEADERS);
      for (const dto of [{}, { refreshToken: '' }]) {
        await expect(controller.refresh(req, mockReply(), dto)).rejects.toThrow(
          new UnauthorizedException('Invalid or expired refresh token'),
        );
      }
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it('refresh: mobile CHỈ đọc body — có cookie mà thiếu body vẫn 401 (không trộn kênh)', async () => {
      await expect(
        controller.refresh(
          mockRequest({ refreshToken: 'cookie-uuid' }, MOBILE_HEADERS),
          mockReply(),
          {},
        ),
      ).rejects.toThrow('Invalid or expired refresh token');
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it('refresh: WEB bỏ qua token trong body, chỉ đọc cookie, không bật ân hạn', async () => {
      authService.refresh.mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'b',
      });
      const reply = mockReply();

      const result = await controller.refresh(
        mockRequest({ refreshToken: 'cookie-uuid' }),
        reply,
        { refreshToken: 'body-uuid' },
      );

      expect(authService.refresh).toHaveBeenCalledWith('cookie-uuid', {
        allowRotationGrace: false,
      });
      expect(result).toEqual({ accessToken: 'a' });
      expect(reply.setCookie).toHaveBeenCalledTimes(1);
    });

    it('refresh: WEB chỉ có token trong body (không cookie) => 401, không gọi service', async () => {
      await expect(
        controller.refresh(mockRequest(), mockReply(), {
          refreshToken: 'body-uuid',
        }),
      ).rejects.toThrow('Invalid or expired refresh token');
      expect(authService.refresh).not.toHaveBeenCalled();
    });

    it('logout: đọc token từ body, KHÔNG clearCookie (không phát Set-Cookie nào)', async () => {
      authService.logout.mockResolvedValue();
      const reply = mockReply();

      const result = await controller.logout(
        mockRequest({}, MOBILE_HEADERS),
        reply,
        { refreshToken: 'body-uuid' },
        CURRENT_USER,
      );

      expect(authService.logout).toHaveBeenCalledWith(
        'body-uuid',
        CURRENT_USER.sub,
      );
      expect(reply.clearCookie).not.toHaveBeenCalled();
      expect(result).toEqual({ message: 'Logged out successfully' });
    });

    it('logout: mobile thiếu token vẫn idempotent (service nhận undefined)', async () => {
      authService.logout.mockResolvedValue();

      await controller.logout(
        mockRequest({}, MOBILE_HEADERS),
        mockReply(),
        {},
        CURRENT_USER,
      );

      expect(authService.logout).toHaveBeenCalledWith(
        undefined,
        CURRENT_USER.sub,
      );
    });

    it('logout: WEB bỏ qua token trong body, dùng cookie + clearCookie', async () => {
      authService.logout.mockResolvedValue();
      const reply = mockReply();

      await controller.logout(
        mockRequest({ refreshToken: 'cookie-uuid' }),
        reply,
        { refreshToken: 'body-uuid' },
        CURRENT_USER,
      );

      expect(authService.logout).toHaveBeenCalledWith(
        'cookie-uuid',
        CURRENT_USER.sub,
      );
      expect(reply.clearCookie).toHaveBeenCalledTimes(1);
    });
  });

  describe('GET /auth/me', () => {
    it('me → gọi authService.getMe với String(currentUser.sub) (mục 5.1/6.1)', async () => {
      authService.getMe.mockResolvedValue({
        _id: '65e1f0a1b2c3d4e5f6a7b8c9',
        email: 'admin@example.com',
        displayName: 'System Admin',
        role: UserRole.ADMIN,
        status: 'ACTIVE' as any,
        teamId: null,
        managedTeamIds: [],
      });

      const result = await controller.me({
        sub: '65e1f0a1b2c3d4e5f6a7b8c9',
        email: 'admin@example.com',
        role: UserRole.ADMIN,
      });

      expect(authService.getMe).toHaveBeenCalledWith(
        '65e1f0a1b2c3d4e5f6a7b8c9',
      );
      // /auth/me trả kèm status (khác login chỉ trả UserPublicDto).
      expect(result).toEqual(
        expect.objectContaining({
          _id: '65e1f0a1b2c3d4e5f6a7b8c9',
          email: 'admin@example.com',
        }),
      );
    });
  });
});

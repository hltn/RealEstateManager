/**
 * TEST-FIRST (TDD) — JwtAuthGuard unit spec.
 *
 * Viết TRƯỚC khi `coder-backend-agent` tạo impl. Spec này là deliverable hợp lệ
 * kể cả khi `./jwt-auth.guard` chưa tồn tại — jest sẽ báo "Cannot find module"
 * (đúng kỳ vọng test-first, KHÔNG tạo stub impl). Có thể `@nestjs/jwt` cũng chưa
 * cài → cùng cảnh báo, backend sở hữu việc cài package.
 *
 * Contract đối chiếu:
 *   - docs/02_Module_Auth/02_Auth_Module_Architecture.md mục 8 (Guards & Decorators — JwtAuthGuard, Fastify note)
 *   - mục 5.1 + 16.2 (payload claims: { sub, email, role, iat, exp }, sub là ObjectId string)
 *   - mục 6.3 (error exact: "Missing or invalid access token")
 *   - mục 16.8 (FastifyRequest mock shape)
 *
 * Quy tắc: KHÔNG dùng DB, KHÔNG bootstrap app. Pure unit — khởi tạo thủ công
 * `new JwtAuthGuard(reflector, jwtService)` với mock bằng `jest.fn()`.
 * KHÔNG assert bất kỳ Model method nào (mục 16.2: guard không query DB).
 */
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { BusinessException } from '../exceptions/business.exception';
import { ErrorCode } from '../exceptions/error-codes';
import { UserRole } from '../enums/user-role.enum';
import {
  RequestContext,
  requestContextStorage,
} from '../services/request-context.service';

/**
 * Mock ExecutionContext theo mục 16.8 — FastifyRequest shape (KHÔNG Express).
 * `request.headers.authorization` dạng `'Bearer <token>'`; `request.user` = undefined
 * trước khi guard gắn payload.
 */
function createMockContext(
  authorization: string | undefined,
  user: unknown = undefined,
): ExecutionContext {
  const request = {
    headers: authorization === undefined ? {} : { authorization },
    user,
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

const VALID_PAYLOAD = {
  sub: '65e1f0a1b2c3d4e5f6a7b8c9',
  email: 'admin@example.com',
  role: UserRole.ADMIN,
  iat: 1710000000,
  exp: 1710000900,
};

describe('JwtAuthGuard (canActivate) — contract mục 8 + 5.1', () => {
  let reflector: jest.Mocked<Reflector>;
  let jwtService: jest.Mocked<JwtService>;
  let guard: JwtAuthGuard;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as jest.Mocked<Reflector>;
    jwtService = {
      verify: jest.fn(),
    } as unknown as jest.Mocked<JwtService>;
    guard = new JwtAuthGuard(reflector, jwtService);
    jwtService.verify.mockReturnValue(VALID_PAYLOAD);
  });

  it('route @Public (IS_PUBLIC_KEY=true) → true, KHÔNG gọi jwtService.verify (mục 8)', () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    const ctx = createMockContext(undefined);

    expect(guard.canActivate(ctx)).toBe(true);
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(IS_PUBLIC_KEY, [
      expect.anything(),
      expect.anything(),
    ]);
    expect(jwtService.verify).not.toHaveBeenCalled();
  });

  it('Authorization: Bearer <validToken> → verify gọi 1 lần, request.user = payload, trả true (mục 8 + 5.1)', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = createMockContext('Bearer valid.jwt.token');
    const request = ctx.switchToHttp().getRequest();

    const isAllowed = guard.canActivate(ctx);

    expect(isAllowed).toBe(true);
    expect(jwtService.verify).toHaveBeenCalledTimes(1);
    expect(jwtService.verify).toHaveBeenCalledWith('valid.jwt.token');
    // Guard gắn nguyên payload vào request.user — RolesGuard/@CurrentUser đọc từ đây.
    expect(request.user).toEqual(VALID_PAYLOAD);
  });

  it('verify payload shape: sub (ObjectId string), email, role, iat, exp — KHÔNG query DB (mục 5.1 + 16.2)', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = createMockContext('Bearer valid.jwt.token');
    guard.canActivate(ctx);

    const user = ctx.switchToHttp().getRequest().user as Record<
      string,
      unknown
    >;
    expect(typeof user.sub).toBe('string');
    expect(user.sub).toBe('65e1f0a1b2c3d4e5f6a7b8c9');
    expect(user.email).toBe('admin@example.com');
    expect(user.role).toBe(UserRole.ADMIN);
    expect(typeof user.iat).toBe('number');
    expect(typeof user.exp).toBe('number');
    // Không nhét password hash / refresh hash vào payload (mục 5.1 quy tắc).
    expect(user.password).toBeUndefined();
  });

  it('thiếu header authorization → throw UnauthorizedException("Missing or invalid access token") (mục 6.3)', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = createMockContext(undefined);

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx)).toThrow(
      'Missing or invalid access token',
    );
    expect(jwtService.verify).not.toHaveBeenCalled();
  });

  it('header sai prefix (thiếu "Bearer ") → throw cùng message (mục 6.3)', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = createMockContext('Token valid.jwt.token');

    expect(() => guard.canActivate(ctx)).toThrow(
      'Missing or invalid access token',
    );
    expect(jwtService.verify).not.toHaveBeenCalled();
  });

  it('jwtService.verify throw (token invalid/expired) → bắt & chuẩn hoá UnauthorizedException("Missing or invalid access token") (mục 6.3)', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    jwtService.verify.mockImplementation(() => {
      throw new Error('jwt malformed');
    });
    const ctx = createMockContext('Bearer bad.jwt.token');

    expect(() => guard.canActivate(ctx)).toThrow(
      'Missing or invalid access token',
    );
    expect(jwtService.verify).toHaveBeenCalledTimes(1);
  });

  it('header "Bearer " rỗng (không có token) → throw (mục 6.3)', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = createMockContext('Bearer ');

    expect(() => guard.canActivate(ctx)).toThrow(
      'Missing or invalid access token',
    );
    expect(jwtService.verify).not.toHaveBeenCalled();
  });

  describe('chống giả nguồn X-Client-Type: ai (MCP bước 1)', () => {
    const run = (
      clientType: string | undefined,
      payload: Record<string, unknown>,
    ) => {
      reflector.getAllAndOverride.mockReturnValue(undefined);
      jwtService.verify.mockReturnValue(payload);
      const request = {
        headers: {
          authorization: 'Bearer valid.jwt.token',
          ...(clientType === undefined ? {} : { 'x-client-type': clientType }),
        } as Record<string, string>,
        user: undefined,
        method: 'GET',
        url: '/api/v1/crm/customers',
      };
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => request }),
        getHandler: () => ({}),
        getClass: () => ({}),
      } as unknown as ExecutionContext);
      return request.headers['x-client-type'];
    };

    it('JWT có agentCredentialId: header luôn bị ép thành ai (dù gửi web, mobile hay không gửi)', () => {
      const agent = {
        ...VALID_PAYLOAD,
        agentCredentialId: 'cred1',
        agentScopes: ['READ'],
      };
      expect(run(undefined, agent)).toBe('ai');
      expect(run('web', agent)).toBe('ai');
      expect(run('mobile', agent)).toBe('ai');
    });

    it('JWT thường gửi X-Client-Type: ai (mọi kiểu viết hoa) bị hạ về web', () => {
      expect(run('ai', VALID_PAYLOAD)).toBe('web');
      expect(run('AI', VALID_PAYLOAD)).toBe('web');
    });

    it('JWT thường: mobile, web hoặc không gửi giữ nguyên', () => {
      expect(run('mobile', VALID_PAYLOAD)).toBe('mobile');
      expect(run('web', VALID_PAYLOAD)).toBe('web');
      expect(run(undefined, VALID_PAYLOAD)).toBeUndefined();
    });
  });
  describe('scope của Agent credential (backend tự chặn, không dựa vào MCP)', () => {
    const CARE_LOGS =
      '/api/v1/crm/customers/65e1f0a1b2c3d4e5f6a7b8c9/care-logs';
    const agentPayload = (agentScopes?: string[]) => ({
      ...VALID_PAYLOAD,
      agentCredentialId: 'cred1',
      ...(agentScopes ? { agentScopes } : {}),
    });

    /** Chạy guard với JWT `payload` gọi `method url`; trả về lỗi guard ném (nếu có). */
    const call = (
      payload: Record<string, unknown>,
      method: string,
      url: string,
    ) => {
      reflector.getAllAndOverride.mockReturnValue(undefined);
      jwtService.verify.mockReturnValue(payload);
      const request = {
        headers: { authorization: 'Bearer valid.jwt.token' },
        user: undefined,
        method,
        url,
      };
      try {
        guard.canActivate({
          switchToHttp: () => ({ getRequest: () => request }),
          getHandler: () => ({}),
          getClass: () => ({}),
        } as unknown as ExecutionContext);
        return undefined;
      } catch (error) {
        return error as BusinessException;
      }
    };

    const expectDenied = (error: BusinessException | undefined) => {
      expect(error).toBeInstanceOf(BusinessException);
      expect(error?.getStatus()).toBe(403);
      expect(error?.errorCode).toBe(ErrorCode.AGENT_SCOPE_DENIED);
    };

    it('chỉ READ: GET được, POST care-logs bị 403 AGENT_SCOPE_DENIED', () => {
      const payload = agentPayload(['READ']);
      expect(
        call(payload, 'GET', '/api/v1/crm/customers?limit=5'),
      ).toBeUndefined();
      expectDenied(call(payload, 'POST', CARE_LOGS));
    });

    it('chỉ WRITE_CARE_LOG: POST care-logs được, GET bị 403', () => {
      const payload = agentPayload(['WRITE_CARE_LOG']);
      expect(call(payload, 'POST', CARE_LOGS)).toBeUndefined();
      expectDenied(call(payload, 'GET', '/api/v1/crm/customers'));
    });

    it('READ + WRITE_CARE_LOG: cả GET và POST care-logs được; route ghi khác vẫn bị chặn', () => {
      const payload = agentPayload(['READ', 'WRITE_CARE_LOG']);
      expect(call(payload, 'GET', '/api/v1/crm/customers')).toBeUndefined();
      expect(call(payload, 'POST', CARE_LOGS)).toBeUndefined();
      expectDenied(call(payload, 'POST', '/api/v1/auth/logout'));
      expectDenied(
        call(payload, 'DELETE', CARE_LOGS + '/65e1f0a1b2c3d4e5f6a7b8c9'),
      );
      expectDenied(
        call(
          payload,
          'POST',
          '/api/v1/crm/customers/65e1f0a1b2c3d4e5f6a7b8c9/phone-views',
        ),
      );
    });

    it('token AI mang role Admin của chủ vẫn không vào được vùng Admin/token: me/agent-tokens, users, teams, audit', () => {
      const payload = {
        ...agentPayload(['READ', 'WRITE_CARE_LOG', 'PROPOSE']),
        role: 'ADMIN',
        roles: ['ADMIN'],
      };
      for (const [method, url] of [
        ['GET', '/api/v1/me/agent-tokens'],
        ['POST', '/api/v1/me/agent-tokens'],
        ['POST', '/api/v1/users/65e1f0a1b2c3d4e5f6a7b8c9/agent-tokens'],
        ['GET', '/api/v1/users'],
        ['GET', '/api/v1/teams'],
        ['GET', '/api/v1/crm/audit-logs'],
      ]) {
        expectDenied(call(payload, method, url));
      }
    });

    it('JWT agent cấp trước khi có claim agentScopes: không scope nào, từ chối cả GET', () => {
      expectDenied(call(agentPayload(), 'GET', '/api/v1/crm/customers'));
      expectDenied(call(agentPayload(), 'POST', CARE_LOGS));
    });

    it('agentScopes sai kiểu hoặc scope lạ không cấp quyền', () => {
      expectDenied(
        call(
          { ...agentPayload(), agentScopes: 'READ' },
          'GET',
          '/api/v1/crm/customers',
        ),
      );
      expectDenied(
        call(agentPayload(['ADMIN']), 'GET', '/api/v1/crm/customers'),
      );
    });

    it('JWT thường không bị ảnh hưởng, kể cả có gửi agentScopes giả (không có agentCredentialId)', () => {
      expect(call(VALID_PAYLOAD, 'DELETE', CARE_LOGS)).toBeUndefined();
      expect(
        call(
          { ...VALID_PAYLOAD, agentScopes: [] },
          'POST',
          '/api/v1/auth/logout',
        ),
      ).toBeUndefined();
    });

    describe('ghi token AI vào request context (phục vụ audit)', () => {
      const withContext = (fn: () => void): RequestContext => {
        const context: RequestContext = { requestId: 'req-1' };
        requestContextStorage.run(context, fn);
        return context;
      };

      it('JWT agent hợp lệ: gán agentCredentialId và tên token', () => {
        const context = withContext(() => {
          const error = call(
            { ...agentPayload(['READ']), agentCredentialName: 'Claude VPS' },
            'GET',
            '/api/v1/crm/customers',
          );
          expect(error).toBeUndefined();
        });
        expect(context.agentCredentialId).toBe('cred1');
        expect(context.agentCredentialName).toBe('Claude VPS');
      });

      it('JWT agent cũ không có tên: chỉ có id, tên để trống', () => {
        const context = withContext(() => {
          call(agentPayload(['READ']), 'GET', '/api/v1/crm/customers');
        });
        expect(context.agentCredentialId).toBe('cred1');
        expect(context.agentCredentialName).toBeUndefined();
      });

      it('JWT thường: không gán gì', () => {
        const context = withContext(() => {
          call(VALID_PAYLOAD, 'GET', '/api/v1/crm/customers');
        });
        expect(context.agentCredentialId).toBeUndefined();
        expect(context.agentCredentialName).toBeUndefined();
      });

      it('agent bị từ chối scope: không gán (request không chạy tiếp)', () => {
        const context = withContext(() => {
          expectDenied(call(agentPayload(['READ']), 'POST', CARE_LOGS));
        });
        expect(context.agentCredentialId).toBeUndefined();
      });
    });

    it('route @Public không kiểm scope (không có JWT để kiểm)', () => {
      reflector.getAllAndOverride.mockReturnValue(true);
      const ctx = createMockContext(undefined);
      expect(guard.canActivate(ctx)).toBe(true);
    });
  });
});

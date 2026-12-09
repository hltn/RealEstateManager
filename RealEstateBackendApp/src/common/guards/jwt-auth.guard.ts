import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { FastifyRequest } from 'fastify';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ErrorCode } from '../exceptions/error-codes';
import { BusinessException } from '../exceptions/business.exception';
import { requestContextStorage } from '../services/request-context.service';
import { isAgentRequestAllowed } from './agent-scope-policy';

/**
 * FastifyRequest không có sẵn field `user` — mở rộng bằng type riêng để gắn
 * JWT payload (guard KHÔNG query DB).
 */
type FastifyRequestWithUser = FastifyRequest & { user?: unknown };

/**
 * JwtAuthGuard (global APP_GUARD) — secure-by-default: mọi route đều cần
 * access token hợp lệ trừ khi đánh dấu @Public().
 *
 * Fastify (KHÔNG dùng Express):
 * - Đọc `request.headers.authorization` (string `'Bearer <token>'`).
 * - KHÔNG có `req.get('authorization')` như Express.
 * - Cookie không parse ở đây (do @fastify/cookie ở cấp plugin).
 *
 * Dùng `JwtService.verify()` (sync) theo mục 8. Payload gắn vào
 * `request.user` = `{ sub, email, role, roles, iat, exp }` (token cũ chỉ có `role`). RolesGuard + @CurrentUser()
 * đọc từ đây.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<FastifyRequestWithUser>();
    const authorization = request.headers.authorization;

    if (!authorization || !authorization.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid access token');
    }

    const token = authorization.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException('Missing or invalid access token');
    }

    let payload: Record<string, unknown>;
    try {
      payload = this.jwtService.verify(token);
    } catch {
      // Token sai chữ ký / hết hạn / malformed → cùng message để không rò rỉ thông tin.
      throw new UnauthorizedException('Missing or invalid access token');
    }

    request.user = payload;

    // Chống giả nguồn: `X-Client-Type: ai` chỉ hợp lệ với JWT đổi từ Agent credential. Client thường gửi `ai`
    // thì bị hạ về `web`; JWT của AI thì luôn bị ép thành `ai` dù header gửi gì. Mọi controller CRM đọc nguồn từ header này.
    const headers = request.headers as Record<string, unknown>;
    if (payload.agentCredentialId) {
      headers['x-client-type'] = 'ai';
      // Backend tự chặn theo scope trong JWT (không dựa vào MCP server). JWT cũ không có claim = không scope nào.
      if (
        !isAgentRequestAllowed(payload.agentScopes, request.method, request.url)
      ) {
        throw new BusinessException(
          ErrorCode.AGENT_SCOPE_DENIED,
          'Agent credential không có scope cho thao tác này',
          HttpStatus.FORBIDDEN,
        );
      }
      // Audit/nhật ký ghi được "AI nào (tên token nào) làm thay chủ" mà không phải truyền qua từng service.
      const context = requestContextStorage.getStore();
      if (context && typeof payload.agentCredentialId === 'string') {
        context.agentCredentialId = payload.agentCredentialId;
        context.agentCredentialName =
          typeof payload.agentCredentialName === 'string'
            ? payload.agentCredentialName
            : undefined;
      }
    } else if (String(headers['x-client-type']).toLowerCase() === 'ai') {
      headers['x-client-type'] = 'web';
    }
    return true;
  }
}

import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Throttle } from '@nestjs/throttler';
import { AnyRole } from '../../common/decorators/any-role.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/decorators/current-user.decorator';
import { PushSubscriptionManagementService } from '../notifications/push/push-subscription-management.service';
import { AuthService } from './auth.service';
import { LoginDto } from './dtos/login.dto';
import { LogoutDto } from './dtos/logout.dto';
import { ExchangeAgentTokenDto } from '../agent-credentials/dtos/agent-credential.dto';
import {
  AUTH_LOGIN_THROTTLE_TTL_MS,
  reportAuthLoginThrottleStartup,
  resolveAuthLoginThrottleLimit,
} from './auth-throttle.config';

/**
 * Cookie path cho refresh token.
 * Đặt `/api/v1/auth` (KHÔNG phải `/api/v1/auth/refresh` như doc gốc) để cả
 * endpoint /auth/refresh và /auth/logout đều nhận được cookie (logout cần
 * đọc token để revoke). Đây là deviate có lý do từ mục 6.1 — xem báo cáo.
 */
const REFRESH_COOKIE_PATH = '/api/v1/auth';
const REFRESH_COOKIE_NAME = 'refreshToken';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly pushSubscriptions: PushSubscriptionManagementService,
  ) {
    // Fail-fast khi env throttle sai + log warn khi bị nới/bị bỏ qua (ConfigModule đã nạp .env vào process.env).
    reportAuthLoginThrottleStartup();
  }

  @Public()
  @Post('login')
  // Mặc định 5/phút; AUTH_LOGIN_THROTTLE_LIMIT chỉ dành cho E2E (đọc lúc request).
  @Throttle({
    default: {
      limit: () => resolveAuthLoginThrottleLimit(),
      ttl: AUTH_LOGIN_THROTTLE_TTL_MS,
    },
  })
  @ApiOperation({
    summary: 'Login, returns access token + sets refresh cookie',
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { accessToken, user, refreshToken } =
      await this.authService.login(dto);
    this.setRefreshCookie(reply, refreshToken);
    return { accessToken, user };
  }

  @Public()
  @Post('agent-tokens/exchange')
  // Cố định 20/phút/IP: harness chỉ đổi token vài lần mỗi 10 phút, còn dò token phải bị chặn.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Đổi Agent token (rem_...) lấy JWT ngắn hạn mang danh tính chủ token (công khai, có throttle)',
  })
  async exchangeAgentToken(
    @Body() dto: ExchangeAgentTokenDto,
    @Req() req: FastifyRequest,
  ) {
    return this.authService.exchangeAgentToken(dto.token, req.ip ?? null);
  }

  @Public()
  @Post('refresh')
  @ApiOperation({ summary: 'Rotate refresh token, return new access token' })
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const token = (req.cookies as Record<string, string> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    if (!token) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const { accessToken, refreshToken } = await this.authService.refresh(token);
    this.setRefreshCookie(reply, refreshToken);
    return { accessToken };
  }

  @Post('logout')
  @AnyRole()
  @ApiOperation({
    summary:
      'Revoke refresh token + clear cookie (idempotent); body tùy chọn pushSubscriptionId thu hồi thiết bị push của chính mình (lý do LOGOUT), id hợp lệ nhưng lạ/của người khác bị bỏ qua im lặng, sai kiểu/field lạ thì 400',
  })
  async logout(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @CurrentUser() currentUser: JwtPayload,
    @Body() dto?: LogoutDto,
  ) {
    const token = (req.cookies as Record<string, string> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    await this.authService.logout(token);
    // Không có id: không làm gì thêm (tương thích ngược). Lỗi/id lạ đã được nuốt trong service.
    await this.pushSubscriptions.revokeForLogout(
      String(currentUser?.sub),
      dto?.pushSubscriptionId,
    );
    reply.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
    return { message: 'Logged out successfully' };
  }

  @Get('me')
  @AnyRole()
  @ApiOperation({ summary: 'Get current user profile' })
  async me(@CurrentUser() currentUser: JwtPayload) {
    return this.authService.getMe(String(currentUser?.sub));
  }

  private setRefreshCookie(reply: FastifyReply, token: string): void {
    const isProduction = process.env.NODE_ENV === 'production';
    reply.setCookie(REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: 60 * 60 * 24 * 7, // 7 ngày
    });
  }
}

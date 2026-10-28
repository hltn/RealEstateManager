import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBody,
  ApiExtraModels,
  ApiHeader,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Throttle } from '@nestjs/throttler';
import { AnyRole } from '../../common/decorators/any-role.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../common/decorators/current-user.decorator';
import { AuthService } from './auth.service';
import { LoginDto } from './dtos/login.dto';
import { RefreshTokenBodyDto } from './dtos/refresh-token-body.dto';
import {
  AuthResponseDto,
  MobileAuthResponseDto,
  MobileRefreshResponseDto,
} from './dtos/auth-response.dto';
import { isMobileClient } from './auth-client-type.util';
import {
  AUTH_LOGIN_THROTTLE_TTL_MS,
  reportAuthLoginThrottleStartup,
  resolveAuthLoginThrottleLimit,
} from './auth-throttle.config';

const CLIENT_TYPE_API_HEADER = {
  name: 'X-Client-Type',
  required: false,
  description:
    'Chỉ app di động gửi `mobile` => refresh token đi/đến qua BODY, không dùng cookie. Thiếu hoặc giá trị khác = web (cookie httpOnly, không bao giờ có refresh token trong body).',
  example: 'mobile',
};

/**
 * Cookie path cho refresh token.
 * Đặt `/api/v1/auth` (KHÔNG phải `/api/v1/auth/refresh` như doc gốc) để cả
 * endpoint /auth/refresh và /auth/logout đều nhận được cookie (logout cần
 * đọc token để revoke). Đây là deviate có lý do từ mục 6.1 — xem báo cáo.
 */
const REFRESH_COOKIE_PATH = '/api/v1/auth';
const REFRESH_COOKIE_NAME = 'refreshToken';

@ApiTags('Auth')
@ApiExtraModels(
  AuthResponseDto,
  MobileAuthResponseDto,
  MobileRefreshResponseDto,
)
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {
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
    summary:
      'Login: web nhận access token + cookie refresh; mobile (X-Client-Type: mobile) nhận thêm refreshToken trong body, không Set-Cookie',
  })
  @ApiHeader(CLIENT_TYPE_API_HEADER)
  @ApiCreatedResponse({
    description:
      'Web: { accessToken, user } + Set-Cookie refreshToken. Mobile: { accessToken, user, refreshToken }, không Set-Cookie.',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(AuthResponseDto) },
        { $ref: getSchemaPath(MobileAuthResponseDto) },
      ],
    },
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { accessToken, user, refreshToken } =
      await this.authService.login(dto);
    // Mobile: refresh token trong body, KHÔNG đặt cookie (app native không có cookie jar đáng tin).
    if (isMobileClient(req)) {
      return { accessToken, user, refreshToken };
    }
    // Web: chỉ cookie httpOnly — refresh token không bao giờ lộ ra JS qua body.
    this.setRefreshCookie(reply, refreshToken);
    return { accessToken, user };
  }

  @Public()
  @Post('refresh')
  @ApiOperation({
    summary:
      'Rotate refresh token, return new access token (web: cookie; mobile: refreshToken trong body)',
  })
  @ApiHeader(CLIENT_TYPE_API_HEADER)
  @ApiBody({ type: RefreshTokenBodyDto, required: false })
  @ApiCreatedResponse({
    description:
      'Web: { accessToken } + Set-Cookie mới. Mobile: { accessToken, refreshToken }, không Set-Cookie.',
    schema: {
      oneOf: [
        {
          type: 'object',
          properties: { accessToken: { type: 'string' } },
        },
        { $ref: getSchemaPath(MobileRefreshResponseDto) },
      ],
    },
  })
  @ApiUnauthorizedResponse({
    description:
      'Thiếu/sai/hết hạn refresh token, hoặc phát hiện tái sử dụng token (thu hồi cả phiên)',
  })
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() dto: RefreshTokenBodyDto,
  ) {
    const isMobile = isMobileClient(req);
    const token = this.extractRefreshToken(req, dto, isMobile);
    if (!token) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    // Ân hạn xoay token (B5) chỉ dành cho mobile; web giữ reuse detection tuyệt đối.
    const { accessToken, refreshToken } = await this.authService.refresh(
      token,
      { allowRotationGrace: isMobile },
    );
    if (isMobile) {
      return { accessToken, refreshToken };
    }
    this.setRefreshCookie(reply, refreshToken);
    return { accessToken };
  }

  @Post('logout')
  @AnyRole()
  @ApiOperation({
    summary:
      'Revoke refresh token (idempotent). Web: đọc cookie + clear cookie; mobile: refreshToken trong body, không Set-Cookie',
  })
  @ApiHeader(CLIENT_TYPE_API_HEADER)
  @ApiBody({ type: RefreshTokenBodyDto, required: false })
  async logout(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() dto: RefreshTokenBodyDto,
    @CurrentUser() currentUser: JwtPayload,
  ) {
    const isMobile = isMobileClient(req);
    // Chỉ thu hồi token thuộc chính người đang đăng nhập (sub của access token).
    await this.authService.logout(
      this.extractRefreshToken(req, dto, isMobile),
      String(currentUser?.sub),
    );
    // Mobile không dùng cookie nên không phát Set-Cookie (kể cả lệnh xoá cookie).
    if (!isMobile) {
      reply.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
    }
    return { message: 'Logged out successfully' };
  }

  @Get('me')
  @AnyRole()
  @ApiOperation({ summary: 'Get current user profile' })
  async me(@CurrentUser() currentUser: JwtPayload) {
    return this.authService.getMe(String(currentUser?.sub));
  }

  /**
   * Lấy refresh token đúng kênh: mobile CHỈ đọc body, web CHỈ đọc cookie
   * (không trộn lẫn để web không thể "đẩy" token qua body và mobile không phụ thuộc cookie).
   */
  private extractRefreshToken(
    req: FastifyRequest,
    dto: RefreshTokenBodyDto | undefined,
    isMobile: boolean,
  ): string | undefined {
    if (isMobile) {
      return dto?.refreshToken || undefined;
    }
    return (req.cookies as Record<string, string> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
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

import { ConfigService } from '@nestjs/config';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

// Lấy kiểu từ chính `enableCors` của Nest để khỏi phụ thuộc trực tiếp vào `@fastify/cors` (chỉ là phụ thuộc gián tiếp).
type FastifyCorsOptions = NonNullable<
  Parameters<NestFastifyApplication['enableCors']>[0]
>;

/** Origin dev mặc định (vite) khi chưa đặt FRONTEND_URL. */
export const DEFAULT_CORS_ORIGIN = 'http://localhost:5173';

/**
 * Cấu hình CORS: chỉ MỘT origin duy nhất (FRONTEND_URL), khớp nguyên văn.
 *
 * `credentials: true` cho httpOnly refresh cookie đi cross-origin, nên origin KHÔNG được là `*`
 * hay `true` (phản chiếu mọi origin): làm vậy trang lạ đọc được dữ liệu kèm cookie của người dùng.
 * Tách riêng khỏi main.ts để có test khóa quy tắc này.
 */
export function buildCorsOptions(config: ConfigService): FastifyCorsOptions {
  return {
    origin: config.get<string>('FRONTEND_URL') || DEFAULT_CORS_ORIGIN,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  };
}

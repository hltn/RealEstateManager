import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Body của `POST /auth/refresh` và `POST /auth/logout` cho app di động (`X-Client-Type: mobile`).
 *
 * - Trường để tùy chọn ở tầng validate: web gọi không có body, còn mobile thiếu token thì controller
 *   trả 401 "Invalid or expired refresh token" (đúng mã lỗi hiện có), không phải 400.
 * - Giá trị sai/hết hạn/không tồn tại do AuthService xử lý => 401.
 * - Web (không có header mobile) bỏ qua hoàn toàn trường này: chỉ đọc cookie.
 */
export class RefreshTokenBodyDto {
  @ApiPropertyOptional({
    description:
      'Refresh token (UUID) app di động lưu trong SecureStore. Chỉ dùng khi gửi X-Client-Type: mobile.',
    example: '3f1c9a52-8d7e-4b0a-9c1f-2e6a7b8c9d0e',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  refreshToken?: string;
}

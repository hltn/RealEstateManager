import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../../common/decorators/trim.decorator';
import {
  AgentCredentialStatus,
  AgentScope,
} from '../agent-credential.constants';

export class CreateAgentCredentialDto {
  @ApiProperty({
    example: 'Dify chăm sóc',
    maxLength: 100,
    description: 'Không trùng tên (không phân biệt hoa/thường) trong cùng chủ',
  })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({
    enum: AgentScope,
    isArray: true,
    example: [AgentScope.READ],
    description:
      'Chỉ THU HẸP quyền của chủ token, không bao giờ nới quá quyền của chủ',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(AgentScope, { each: true })
  scopes: AgentScope[];

  @ApiPropertyOptional({
    description: 'ISO 8601, phải ở tương lai; bỏ trống = không hết hạn',
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({ description: 'Giới hạn gọi/phút (mới chỉ ghi nhận)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  rateLimit?: number;
}

/**
 * Sửa một phần: trường vắng = giữ nguyên. `expiresAt: null` = bỏ hạn dùng. Đổi token (xoay vòng) và bật/tắt
 * có endpoint riêng, không đi qua đây.
 */
export class UpdateAgentCredentialDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((o: UpdateAgentCredentialDto) => o.name !== undefined)
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: AgentScope, isArray: true })
  @ValidateIf((o: UpdateAgentCredentialDto) => o.scopes !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(AgentScope, { each: true })
  scopes?: AgentScope[];

  @ApiPropertyOptional({
    nullable: true,
    description: 'ISO 8601 ở tương lai; null = bỏ hạn dùng',
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Giới hạn gọi/phút; null = bỏ giới hạn',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  rateLimit?: number | null;
}

/** Hình dạng trả ra API: KHÔNG có `tokenHash`; `token` chỉ có trong response tạo/xoay vòng. */
export class AgentCredentialResponseDto {
  @ApiProperty() _id: string;
  @ApiProperty({ description: 'Chủ token = danh tính khi AI chạy' })
  ownerId: string;
  @ApiProperty() name: string;
  @ApiProperty() description: string;
  @ApiProperty({ example: 'rem_ab12' }) tokenPrefix: string;
  @ApiProperty({ enum: AgentScope, isArray: true }) scopes: AgentScope[];
  @ApiProperty({
    enum: [AgentCredentialStatus.ACTIVE, AgentCredentialStatus.DISABLED],
  })
  status: AgentCredentialStatus.ACTIVE | AgentCredentialStatus.DISABLED;
  @ApiProperty({ nullable: true }) expiresAt: Date | null;
  @ApiProperty({ nullable: true }) lastUsedAt: Date | null;
  @ApiProperty({ nullable: true }) lastUsedIp: string | null;
  @ApiProperty({ description: 'Người tạo (có thể là Admin tạo hộ chủ)' })
  createdBy: string;
  @ApiProperty({ nullable: true }) rateLimit: number | null;
  @ApiProperty() createdAt: Date;
}

export class AgentCredentialWithTokenDto extends AgentCredentialResponseDto {
  @ApiProperty({ description: 'Token thô, chỉ hiện đúng một lần' })
  token: string;
}

export class ExchangeAgentTokenDto {
  @ApiProperty({ example: 'rem_...' })
  @IsString()
  @MinLength(8)
  @MaxLength(200)
  token: string;
}

export class AgentTokenExchangeResponseDto {
  @ApiProperty() accessToken: string;
  @ApiProperty({ description: 'Thời hạn access token (giây)' })
  expiresIn: number;
  @ApiProperty({ enum: AgentScope, isArray: true }) scopes: AgentScope[];
}

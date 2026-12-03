import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { UserRole } from '../../../common/enums/user-role.enum';
import {
  AgentCredentialStatus,
  AgentScope,
} from '../agent-credential.constants';

/** Vai trò cho phép của user dịch vụ: không bao giờ ADMIN. */
export const AGENT_SERVICE_ROLES = [UserRole.STAFF, UserRole.MANAGER] as const;

export class CreateAgentCredentialDto {
  @ApiProperty({ example: 'Dify chăm sóc', maxLength: 100 })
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
    example: 'Trợ lý AI - Dify',
    description:
      'Tên hiển thị của user dịch vụ; được chép vào nhật ký/audit lúc ghi nên đặt đúng từ đầu',
  })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  serviceUserDisplayName: string;

  @ApiProperty({ enum: AGENT_SERVICE_ROLES, example: UserRole.STAFF })
  @IsIn(AGENT_SERVICE_ROLES)
  role: UserRole.STAFF | UserRole.MANAGER;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Nhóm của user dịch vụ (quyết định phạm vi khách như nhân viên thật)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsMongoId({ each: true })
  teamIds?: string[];

  @ApiPropertyOptional({
    enum: AgentScope,
    isArray: true,
    default: [AgentScope.READ],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(AgentScope, { each: true })
  scopes?: AgentScope[];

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

/** Tóm tắt user dịch vụ để màn quản lý hiện vai trò/nhóm mà không gọi thêm API. */
export class AgentCredentialServiceUserDto {
  @ApiProperty() displayName: string;
  @ApiProperty({ enum: UserRole }) role: UserRole;
  @ApiProperty({
    type: 'array',
    items: {
      type: 'object',
      properties: { id: { type: 'string' }, name: { type: 'string' } },
    },
  })
  teams: Array<{ id: string; name: string }>;
}

/** Hình dạng trả ra API: KHÔNG có `tokenHash`; `token` chỉ có trong response tạo/xoay vòng. */
export class AgentCredentialResponseDto {
  @ApiProperty() _id: string;
  @ApiProperty() name: string;
  @ApiProperty() description: string;
  @ApiProperty() serviceUserId: string;
  @ApiProperty({ type: AgentCredentialServiceUserDto, nullable: true })
  serviceUser: AgentCredentialServiceUserDto | null;
  @ApiProperty({ example: 'rem_ab12' }) tokenPrefix: string;
  @ApiProperty({ enum: AgentScope, isArray: true }) scopes: AgentScope[];
  @ApiProperty({ enum: AgentCredentialStatus }) status: AgentCredentialStatus;
  @ApiProperty({ nullable: true }) expiresAt: Date | null;
  @ApiProperty({ nullable: true }) revokedAt: Date | null;
  @ApiProperty({ nullable: true }) lastUsedAt: Date | null;
  @ApiProperty({ nullable: true }) lastUsedIp: string | null;
  @ApiProperty() createdBy: string;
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

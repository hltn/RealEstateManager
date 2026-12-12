import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AssigneeIdsField } from './assignee-ids.decorator';
import { CsvList } from '../../../../common/decorators/csv-list.decorator';
import { OptionalNotNull } from '../../../../common/decorators/optional-not-null.decorator';
import { Trim } from '../../../../common/decorators/trim.decorator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto';
import { CatalogRefDto, UserRefDto } from '../../../../common/dto/ref.dto';
import { StatusRefDto } from '../../customers/dtos/customer-response.dto';
import { CareLogResponseDto } from '../../care-logs/dtos/care-log.dto';
import { PROJECT_CODE_LEGACY_PATTERN } from '../../projects/project.rules';
import {
  APPOINTMENT_LOCATION_MAX_LENGTH,
  APPOINTMENT_MAX_REMIND_MINUTES,
  APPOINTMENT_MAX_REMINDERS,
  APPOINTMENT_NOTE_MAX_LENGTH,
  APPOINTMENT_OUTCOME_MAX_LENGTH,
  APPOINTMENT_TITLE_MAX_LENGTH,
  AppointmentStatus,
  AppointmentType,
} from '../appointment.constants';

const ISO_EXAMPLE = '2026-10-30T02:00:00.000Z';

/** Mã dự án gửi lên: chấp nhận cả mã cũ chứa "-"/"_" (service chuẩn hóa chữ HOA, mã không tồn tại => 400). */
const PROJECT_CODE_FORMAT_MESSAGE =
  'Mã dự án chỉ gồm chữ A-Z không dấu, số 0-9, "-" hoặc "_", tối đa 30 ký tự';

/** Mốc nhắc trước giờ hẹn (phút): tối đa 5 mốc khác nhau, mỗi mốc 0 – 7 ngày. */
const RemindBeforeMinutes = () =>
  applyDecorators(
    IsArray(),
    ArrayMaxSize(APPOINTMENT_MAX_REMINDERS),
    ArrayUnique(),
    IsInt({ each: true }),
    Min(0, { each: true }),
    Max(APPOINTMENT_MAX_REMIND_MINUTES, { each: true }),
  );

export class CreateAppointmentDto {
  @ApiProperty()
  @IsMongoId()
  customerId: string;

  @ApiProperty({ enum: AppointmentType })
  @IsEnum(AppointmentType)
  type: AppointmentType;

  @ApiProperty({
    example: ISO_EXAMPLE,
    description:
      'ISO 8601 có offset (vd 2026-10-30T09:00:00+07:00); lưu UTC. Không được ở quá khứ (dung sai 5 phút)',
  })
  @IsISO8601({ strict: true })
  startAt: string;

  @ApiPropertyOptional({
    example: ISO_EXAMPLE,
    description: 'Sau startAt, tối đa 24 giờ',
  })
  @OptionalNotNull()
  @IsISO8601({ strict: true })
  endAt?: string;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_TITLE_MAX_LENGTH })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_TITLE_MAX_LENGTH)
  title?: string;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_LOCATION_MAX_LENGTH })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_LOCATION_MAX_LENGTH)
  location?: string;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_NOTE_MAX_LENGTH })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_NOTE_MAX_LENGTH)
  note?: string;

  @ApiPropertyOptional({
    deprecated: true,
    description:
      'DEPRECATED: dùng `assigneeIds`. Một người thực hiện (cùng luật tập hợp lệ). Có cả `assigneeIds` thì `assigneeIds` thắng',
  })
  @OptionalNotNull()
  @IsMongoId()
  assigneeId?: string;

  @AssigneeIdsField()
  assigneeIds?: string[];

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Dự án của buổi hẹn (mọi loại lịch, không bắt buộc), DEPRECATED: dùng `projectCode`. Phải còn hoạt động, ngược lại 400 VALIDATION_FAILED (field projectId). null/bỏ trống = không gắn',
  })
  @IsOptional()
  @IsMongoId()
  projectId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: 'QTERRA',
    description:
      'Mã dự án của buổi hẹn (ưu tiên hơn `projectId`, không phân biệt hoa thường). Gửi cả hai thì phải cùng một dự án, nếu không 400 VALIDATION_FAILED. Dự án phải còn hoạt động (field projectCode)',
  })
  @IsOptional()
  @Trim()
  @Matches(PROJECT_CODE_LEGACY_PATTERN, {
    message: PROJECT_CODE_FORMAT_MESSAGE,
  })
  projectCode?: string | null;

  @ApiPropertyOptional({
    type: [Number],
    example: [60, 1440],
    description:
      'Nhắc trước giờ hẹn (phút). Không gửi = mặc định theo cài đặt CRM; [] = không nhắc',
  })
  @OptionalNotNull()
  @RemindBeforeMinutes()
  remindBeforeMinutes?: number[];
}

export class UpdateAppointmentDto {
  @ApiPropertyOptional({
    description: 'Phiên bản đã đọc; lệch với hiện tại => 409 VERSION_CONFLICT',
  })
  @OptionalNotNull()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;

  @ApiPropertyOptional({ example: ISO_EXAMPLE })
  @OptionalNotNull()
  @IsISO8601({ strict: true })
  startAt?: string;

  @ApiPropertyOptional({ example: ISO_EXAMPLE, nullable: true, type: String })
  @IsOptional()
  @IsISO8601({ strict: true })
  endAt?: string | null;

  @ApiPropertyOptional({ enum: AppointmentType })
  @OptionalNotNull()
  @IsEnum(AppointmentType)
  type?: AppointmentType;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_TITLE_MAX_LENGTH })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_TITLE_MAX_LENGTH)
  title?: string;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_LOCATION_MAX_LENGTH })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_LOCATION_MAX_LENGTH)
  location?: string;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_NOTE_MAX_LENGTH })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_NOTE_MAX_LENGTH)
  note?: string;

  @ApiPropertyOptional({
    deprecated: true,
    description:
      'DEPRECATED: dùng `assigneeIds`. Thay danh sách bằng đúng một người (không đổi nếu trùng người đầu hiện tại). Có cả `assigneeIds` thì `assigneeIds` thắng',
  })
  @OptionalNotNull()
  @IsMongoId()
  assigneeId?: string;

  @AssigneeIdsField()
  assigneeIds?: string[];

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Đổi dự án, DEPRECATED: dùng `projectCode` (phải còn hoạt động khi gắn MỚI; gửi lại đúng dự án cũ thì bỏ qua kiểm tra). null = gỡ dự án; bỏ trống = giữ nguyên',
  })
  @IsOptional()
  @IsMongoId()
  projectId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: 'QTERRA',
    description:
      'Mã dự án (ưu tiên hơn `projectId`); cùng quy tắc: null = gỡ, bỏ trống = giữ nguyên, gửi cả hai thì phải cùng một dự án, nếu không 400 VALIDATION_FAILED',
  })
  @IsOptional()
  @Trim()
  @Matches(PROJECT_CODE_LEGACY_PATTERN, {
    message: PROJECT_CODE_FORMAT_MESSAGE,
  })
  projectCode?: string | null;

  @ApiPropertyOptional({ type: [Number] })
  @OptionalNotNull()
  @RemindBeforeMinutes()
  remindBeforeMinutes?: number[];
}

export class ChangeAppointmentStatusDto {
  @ApiPropertyOptional({ description: 'Phiên bản đã đọc (tùy chọn)' })
  @OptionalNotNull()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;

  @ApiProperty({ enum: AppointmentStatus })
  @IsEnum(AppointmentStatus)
  status: AppointmentStatus;

  @ApiPropertyOptional({
    maxLength: APPOINTMENT_OUTCOME_MAX_LENGTH,
    description: 'Kết quả buổi hẹn (khi hoàn thành) hoặc lý do hủy',
  })
  @OptionalNotNull()
  @Trim()
  @IsString()
  @MaxLength(APPOINTMENT_OUTCOME_MAX_LENGTH)
  outcome?: string;

  @ApiPropertyOptional({
    description:
      'Chỉ khi chuyển sang DONE: ghi luôn nhật ký chăm sóc từ kết quả (nội dung mặc định nếu không có outcome)',
  })
  @OptionalNotNull()
  @IsBoolean()
  createCareLog?: boolean;
}

export class ListAppointmentsQueryDto extends PaginationQueryDto {
  @ApiProperty({
    example: '2026-10-01',
    description:
      'YYYY-MM-DD (ngày giờ VN) hoặc ISO 8601; khoảng from..to tối đa 62 ngày',
  })
  @IsISO8601({ strict: true })
  from: string;

  @ApiProperty({ example: '2026-10-31' })
  @IsISO8601({ strict: true })
  to: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  customerId?: string;

  @ApiPropertyOptional({
    description: 'Chỉ lịch hẹn của dự án này, DEPRECATED: dùng `projectCode`',
  })
  @IsOptional()
  @IsMongoId()
  projectId?: string;

  @ApiPropertyOptional({
    example: 'QTERRA',
    description:
      'Chỉ lịch hẹn của dự án có mã này (không phân biệt hoa thường). Gửi cả `projectId` thì phải cùng một dự án, nếu không 400 VALIDATION_FAILED',
  })
  @IsOptional()
  @Trim()
  @Matches(PROJECT_CODE_LEGACY_PATTERN, {
    message: PROJECT_CODE_FORMAT_MESSAGE,
  })
  projectCode?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Phân tách bằng dấu phẩy',
  })
  @IsOptional()
  @CsvList()
  @IsArray()
  @ArrayMaxSize(50)
  @IsMongoId({ each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({ enum: AppointmentType, isArray: true })
  @IsOptional()
  @CsvList()
  @IsArray()
  @ArrayMaxSize(10)
  @IsEnum(AppointmentType, { each: true })
  types?: AppointmentType[];

  @ApiPropertyOptional({ enum: AppointmentStatus })
  @IsOptional()
  @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;

  @ApiPropertyOptional({
    description: 'startAt | -startAt',
    default: 'startAt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  sort?: string;
}

export class AppointmentCustomerDto {
  @ApiProperty() id: string;
  @ApiProperty() fullName: string;
  @ApiProperty({
    example: '0912 ••• 678',
    nullable: true,
    type: String,
    description:
      'SĐT khách đã che (cùng quy ước `phoneMasked` ở danh sách khách); null khi khách không có SĐT; không bao giờ trả số đầy đủ',
  })
  phoneMasked: string | null;
  @ApiProperty({ type: StatusRefDto }) status: StatusRefDto;
}

export class AppointmentAiSourceDto {
  @ApiProperty({ description: 'Tên token AI lúc tạo lịch' }) tokenName: string;
  @ApiProperty() workflowId: string;
  @ApiProperty({ description: 'Version workflow lúc tạo lịch' })
  version: number;
  @ApiProperty({ example: 'N07', description: 'Nút MEETING đã tạo ra lịch' })
  nodeCode: string;
}

export class AppointmentResponseDto {
  @ApiProperty() id: string;
  @ApiProperty({ type: AppointmentCustomerDto })
  customer: AppointmentCustomerDto;
  @ApiProperty({ enum: AppointmentType }) type: AppointmentType;
  @ApiProperty() title: string;
  @ApiProperty({ example: ISO_EXAMPLE }) startAt: string;
  @ApiProperty({ nullable: true, type: String }) endAt: string | null;
  @ApiProperty() location: string;
  @ApiProperty() note: string;
  @ApiProperty({
    type: UserRefDto,
    deprecated: true,
    description: 'DEPRECATED: người thực hiện đầu tiên; dùng `assignees`',
  })
  assignee: UserRefDto;
  @ApiProperty({
    type: [UserRefDto],
    description: 'Mọi người thực hiện, giữ thứ tự (FR-30)',
  })
  assignees: UserRefDto[];
  @ApiProperty({
    type: CatalogRefDto,
    nullable: true,
    description:
      'Dự án của buổi hẹn `{ id, code, label }`; vẫn trả tên khi dự án đã ngừng hoạt động/ẩn. null = chưa gắn',
  })
  project: CatalogRefDto | null;
  @ApiProperty({ type: [Number] }) remindBeforeMinutes: number[];
  @ApiProperty({ enum: AppointmentStatus }) status: AppointmentStatus;
  @ApiProperty({ nullable: true, type: String }) completedAt: string | null;
  @ApiProperty({ nullable: true, type: String }) outcome: string | null;
  @ApiProperty({ type: UserRefDto }) createdBy: UserRefDto;
  @ApiProperty({
    type: AppointmentAiSourceDto,
    nullable: true,
    description:
      'Có khi lịch do agent tạo ở nút MEETING của workflow (nhãn "Tạo bởi AI"); null = nhân viên tự tạo',
  })
  aiSource: AppointmentAiSourceDto | null;
  @ApiProperty({ description: 'Dùng làm `version` khi sửa (khóa lạc quan)' })
  version: number;
  @ApiProperty({
    description:
      'Người gọi có được sửa và đổi trạng thái lịch này không (chỉ người tạo lịch hoặc Quản trị; FR-32)',
  })
  canEdit: boolean;
  @ApiProperty({
    description:
      'Người gọi có được xóa lịch này không (cùng luật với canEdit: người tạo lịch hoặc Quản trị)',
  })
  canDelete: boolean;
}

export class AppointmentWithCareLogResponseDto extends AppointmentResponseDto {
  @ApiPropertyOptional({ type: CareLogResponseDto })
  careLog?: CareLogResponseDto;
}

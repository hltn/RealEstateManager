import { ApiProperty } from '@nestjs/swagger';
import {
  IsISO8601,
  IsMongoId,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Trim } from '../../../../common/decorators/trim.decorator';
import {
  AI_REMINDER_MAX_HORIZON_DAYS,
  AI_REMINDER_MESSAGE_MAX_LENGTH,
  ReminderSource,
  ReminderStatus,
} from '../reminder.constants';

/**
 * Body tạo nhắc việc cho nhân viên (Giai đoạn 1 của chăm sóc khách bằng AI: AI chỉ NHẮC nhân viên).
 * Không có trường nào khác: ValidationPipe `forbidNonWhitelisted` từ chối trường lạ.
 */
export class CreateReminderDto {
  @ApiProperty({
    description: 'Khách hàng cần nhắc (agent phải thấy khách này)',
  })
  @IsMongoId()
  customerId: string;

  @ApiProperty({
    description:
      'Nhân viên nhận nhắc: phải thuộc nhóm chăm sóc của khách (hoặc là Quản lý nhóm chủ), đang hoạt động, không phải tài khoản dịch vụ',
  })
  @IsMongoId()
  assigneeUserId: string;

  @ApiProperty({
    maxLength: AI_REMINDER_MESSAGE_MAX_LENGTH,
    description:
      'Nội dung nhắc, văn bản thuần một dòng (không ký tự điều khiển, không xuống dòng)',
  })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(AI_REMINDER_MESSAGE_MAX_LENGTH)
  // Ký tự điều khiển (kể cả xuống dòng) bị chặn để nội dung thông báo luôn là một dòng văn bản thuần.
  // eslint-disable-next-line no-control-regex
  @Matches(/^[^\u0000-\u001F\u007F]+$/, {
    message: 'message chỉ gồm văn bản thuần một dòng',
  })
  message: string;

  @ApiProperty({
    description: `Thời điểm nhắc (ISO 8601), phải ở tương lai và không quá ${AI_REMINDER_MAX_HORIZON_DAYS} ngày tới`,
  })
  @IsISO8601({ strict: true })
  remindAt: string;
}

export class ReminderResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() customerId: string;
  @ApiProperty() assigneeUserId: string;
  @ApiProperty() remindAt: string;
  @ApiProperty({ enum: ReminderStatus }) status: ReminderStatus;
  @ApiProperty({ enum: ReminderSource }) source: ReminderSource;
  @ApiProperty() message: string;
  @ApiProperty() createdAt: string;
}

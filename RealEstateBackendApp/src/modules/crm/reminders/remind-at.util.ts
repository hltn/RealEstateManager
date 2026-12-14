import { invalidField } from '../appointments/appointment.rules';
import { AI_REMINDER_MAX_HORIZON_DAYS } from './reminder.constants';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Giờ hẹn nhắc do AI đặt phải ở tương lai và trong tầm `AI_REMINDER_MAX_HORIZON_DAYS` ngày (chặn nhắc xa vô hạn).
 * Dùng chung cho nhắc việc của AI và thông báo workflow hẹn giờ để hai nơi không lệch luật.
 */
export function parseRemindAtWithinHorizon(
  value: string,
  now: Date,
  field = 'remindAt',
): Date {
  const remindAt = new Date(value);
  if (Number.isNaN(remindAt.getTime())) {
    throw invalidField(`${field} không hợp lệ`, field);
  }
  if (remindAt.getTime() <= now.getTime()) {
    throw invalidField(`${field} phải ở tương lai`, field);
  }
  const horizon = now.getTime() + AI_REMINDER_MAX_HORIZON_DAYS * DAY_MS;
  if (remindAt.getTime() > horizon) {
    throw invalidField(
      `${field} không được quá ${AI_REMINDER_MAX_HORIZON_DAYS} ngày kể từ bây giờ`,
      field,
    );
  }
  return remindAt;
}

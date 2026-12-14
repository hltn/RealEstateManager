import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { QueueRuntimeModule } from '../../../shared/queue/queue-runtime.module';
import { RedisModule } from '../../../shared/redis/redis.module';
import { NotificationsModule } from '../../notifications/notifications.module';
import { User, UserSchema } from '../../users/schemas/user.schema';
import { CrmAuditLogModule } from '../audit-logs/crm-audit-log.module';
import { CareLogsModule } from '../care-logs/care-logs.module';
import { CatalogsModule } from '../catalogs/catalogs.module';
import { CrmSecurityModule } from '../common/security/crm-security.module';
import { CrmSettingsModule } from '../crm-settings/crm-settings.module';
import { CustomersModule } from '../customers/customers.module';
import {
  PersonaField,
  PersonaFieldSchema,
} from '../persona/schemas/persona-field.schema';
import {
  CustomerWorkflowProgress,
  CustomerWorkflowProgressSchema,
} from '../workflows/schemas/customer-workflow-progress.schema';
import { AiRemindersService } from './ai-reminders.service';
import { CrmSchedulerService } from './crm-scheduler.service';
import { ReminderDispatchService } from './reminder-dispatch.service';
import { ReminderScannerService } from './reminder-scanner.service';
import { RemindersController } from './reminders.controller';
import { RemindersCoreModule } from './reminders-core.module';

/**
 * Gửi nhắc việc + quét định kỳ + lịch chạy BullMQ (M5, tài liệu 04 mục 2.3 `crm/reminders`). Controller duy nhất là
 * `POST /crm/reminders` cho trợ lý AI tạo nhắc việc (MCP Giai đoạn 1; scope `PROPOSE`). Phần ghi/hủy nhắc nằm ở `RemindersCoreModule`.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PersonaField.name, schema: PersonaFieldSchema },
      { name: User.name, schema: UserSchema },
      // Thông báo workflow hẹn giờ chỉ gửi khi tiến độ ghi nhận bước đó còn mở.
      {
        name: CustomerWorkflowProgress.name,
        schema: CustomerWorkflowProgressSchema,
      },
    ]),
    RemindersCoreModule,
    CustomersModule,
    CatalogsModule,
    CareLogsModule,
    NotificationsModule,
    CrmSettingsModule,
    QueueRuntimeModule,
    RedisModule,
    CrmAuditLogModule,
    CrmSecurityModule,
  ],
  controllers: [RemindersController],
  providers: [
    IdempotencyService,
    AiRemindersService,
    ReminderDispatchService,
    ReminderScannerService,
    CrmSchedulerService,
  ],
  exports: [
    ReminderDispatchService,
    ReminderScannerService,
    CrmSchedulerService,
  ],
})
export class RemindersModule {}

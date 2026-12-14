import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { CrmAuditLogModule } from '../audit-logs/crm-audit-log.module';
import { CrmCommonModule } from '../common/crm-common.module';
import { CrmSecurityModule } from '../common/security/crm-security.module';
import { CustomersModule } from '../customers/customers.module';
import { AppointmentsCoreModule } from '../appointments/appointments-core.module';
import { RemindersCoreModule } from '../reminders/reminders-core.module';
import { NotificationsModule } from '../../notifications/notifications.module';
import { User, UserSchema } from '../../users/schemas/user.schema';
import {
  CareWorkflow,
  CareWorkflowSchema,
} from './schemas/care-workflow.schema';
import {
  CareWorkflowVersion,
  CareWorkflowVersionSchema,
} from './schemas/care-workflow-version.schema';
import {
  CustomerWorkflowProgress,
  CustomerWorkflowProgressSchema,
} from './schemas/customer-workflow-progress.schema';
import { CustomerWorkflowController } from './customer-workflow.controller';
import { CustomerWorkflowService } from './customer-workflow.service';
import { WorkflowAppointmentsService } from './workflow-appointments.service';
import { WorkflowStepsController } from './workflow-steps.controller';
import { WorkflowStepsService } from './workflow-steps.service';
import { WorkflowsController } from './workflows.controller';
import { WorkflowsService } from './workflows.service';

/**
 * Workflow chăm sóc khách (tài liệu 03). W2/W3: upload JSON, xem trước, công bố, lưu trữ. W5 trở đi dùng thêm
 * `customer_workflow_progress` (đã đăng ký sẵn ở đây) cho tiến độ từng khách.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CareWorkflow.name, schema: CareWorkflowSchema },
      { name: CareWorkflowVersion.name, schema: CareWorkflowVersionSchema },
      {
        name: CustomerWorkflowProgress.name,
        schema: CustomerWorkflowProgressSchema,
      },
      { name: User.name, schema: UserSchema },
    ]),
    CustomersModule,
    CrmCommonModule,
    CrmAuditLogModule,
    CrmSecurityModule,
    RemindersCoreModule,
    AppointmentsCoreModule,
    NotificationsModule,
  ],
  controllers: [
    WorkflowsController,
    CustomerWorkflowController,
    WorkflowStepsController,
  ],
  providers: [
    IdempotencyService,
    WorkflowsService,
    CustomerWorkflowService,
    WorkflowStepsService,
    WorkflowAppointmentsService,
  ],
  exports: [
    MongooseModule,
    WorkflowsService,
    CustomerWorkflowService,
    WorkflowStepsService,
  ],
})
export class WorkflowsModule {}

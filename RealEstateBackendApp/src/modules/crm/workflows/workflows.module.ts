import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { CrmAuditLogModule } from '../audit-logs/crm-audit-log.module';
import { CrmCommonModule } from '../common/crm-common.module';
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
    ]),
    CrmCommonModule,
    CrmAuditLogModule,
  ],
  controllers: [WorkflowsController],
  providers: [IdempotencyService, WorkflowsService],
  exports: [MongooseModule, WorkflowsService],
})
export class WorkflowsModule {}

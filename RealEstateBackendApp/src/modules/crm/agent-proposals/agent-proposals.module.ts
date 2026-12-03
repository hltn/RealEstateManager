import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import { RedisModule } from '../../../shared/redis/redis.module';
import { NotificationsModule } from '../../notifications/notifications.module';
import { AppointmentsCoreModule } from '../appointments/appointments-core.module';
import { CrmAuditLogModule } from '../audit-logs/crm-audit-log.module';
import { CrmSecurityModule } from '../common/security/crm-security.module';
import { CustomersModule } from '../customers/customers.module';
import { AgentProposalDecisionsService } from './agent-proposal-decisions.service';
import { AgentProposalsController } from './agent-proposals.controller';
import { AgentProposalsService } from './agent-proposals.service';
import {
  AgentProposal,
  AgentProposalSchema,
} from './schemas/agent-proposal.schema';

/**
 * Đề xuất của trợ lý AI chờ nhân viên xác nhận (MCP Giai đoạn 3, tài liệu 09). Xác nhận gọi lại service sẵn có của khách và
 * lịch hẹn nên module này chỉ cầm hàng đợi đề xuất, không nhân đôi luật nghiệp vụ.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AgentProposal.name, schema: AgentProposalSchema },
    ]),
    CustomersModule,
    AppointmentsCoreModule,
    NotificationsModule,
    CrmAuditLogModule,
    CrmSecurityModule,
    RedisModule,
  ],
  controllers: [AgentProposalsController],
  providers: [
    IdempotencyService,
    AgentProposalsService,
    AgentProposalDecisionsService,
  ],
})
export class AgentProposalsModule {}

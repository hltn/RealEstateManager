import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IdempotencyService } from '../../common/services/idempotency.service';
import { CrmAuditLogModule } from '../crm/audit-logs/crm-audit-log.module';
import { CrmCommonModule } from '../crm/common/crm-common.module';
import { User, UserSchema } from '../users/schemas/user.schema';
import { AgentCredentialsService } from './agent-credentials.service';
import { AdminAgentTokensController } from './admin-agent-tokens.controller';
import { MeAgentTokensController } from './me-agent-tokens.controller';
import {
  AgentCredential,
  AgentCredentialSchema,
} from './schemas/agent-credential.schema';

/**
 * Token AI theo tài khoản (MCP): `/me/agent-tokens` và `/users/:userId/agent-tokens`. Endpoint đổi token công khai
 * nằm ở AuthModule (`auth/agent-tokens/exchange`).
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AgentCredential.name, schema: AgentCredentialSchema },
      { name: User.name, schema: UserSchema },
    ]),
    // ActiveAdminGuard (CrmActorService) + ghi audit.
    CrmCommonModule,
    CrmAuditLogModule,
  ],
  controllers: [MeAgentTokensController, AdminAgentTokensController],
  providers: [AgentCredentialsService, IdempotencyService],
})
export class AgentCredentialsModule {}

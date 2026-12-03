import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CrmAuditLogModule } from '../crm/audit-logs/crm-audit-log.module';
import { CrmCommonModule } from '../crm/common/crm-common.module';
import { Team, TeamSchema } from '../teams/schemas/team.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { AgentCredentialsController } from './agent-credentials.controller';
import { AgentCredentialsService } from './agent-credentials.service';
import {
  AgentCredential,
  AgentCredentialSchema,
} from './schemas/agent-credential.schema';

/** Agent credential của AI harness (MCP). Endpoint đổi token công khai nằm ở AuthModule (`auth/agent-tokens/exchange`). */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AgentCredential.name, schema: AgentCredentialSchema },
      { name: User.name, schema: UserSchema },
      { name: Team.name, schema: TeamSchema },
    ]),
    // ActiveAdminGuard (CrmActorService) + ghi audit.
    CrmCommonModule,
    CrmAuditLogModule,
  ],
  controllers: [AgentCredentialsController],
  providers: [AgentCredentialsService],
})
export class AgentCredentialsModule {}

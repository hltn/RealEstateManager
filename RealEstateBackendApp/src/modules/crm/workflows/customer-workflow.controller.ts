import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiDataResponse } from '../../../common/decorators/api-response.decorators';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CRM_ROLES } from '../../../common/enums/user-role.enum';
import { CrmFeatureGuard } from '../../../common/guards/crm-feature.guard';
import { ParseObjectIdPipe } from '../../../common/pipes/parse-object-id.pipe';
import { CustomerWorkflowService } from './customer-workflow.service';
import {
  CustomerWorkflowViewDto,
  SetAgentCareDto,
  SwitchWorkflowVersionDto,
} from './dtos/customer-workflow.dto';

const CLIENT_TYPE_HEADER = 'x-client-type';

/**
 * Chăm sóc khách theo workflow trên MỘT khách (tài liệu 03, mục 3.3). Ghi chỉ cho phụ trách chính; đọc cho mọi người
 * xem được khách (khách ngoài phạm vi => 404 `CUSTOMER_NOT_FOUND`). Agent token chỉ GET được route `workflow`;
 * các route ghi ở đây không nằm trong bảng ghi của agent nên AI không tự bật/tắt theo dõi.
 */
@ApiTags('CRM - Customer workflow')
@ApiBearerAuth()
@UseGuards(CrmFeatureGuard)
@Controller('crm/customers/:id')
export class CustomerWorkflowController {
  constructor(private readonly customerWorkflow: CustomerWorkflowService) {}

  @Get('workflow')
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'Workflow của khách: bật/tắt, bản đang chạy, tiến độ, các bước tiếp theo, chế độ hiệu lực (NOTIFY/AUTO), canEdit (phụ trách chính) và canAct (chủ workflow). Ai xem được khách đều đọc được, kể cả agent có scope READ',
  })
  @ApiDataResponse(CustomerWorkflowViewDto)
  @ApiResponse({ status: 404, description: 'CUSTOMER_NOT_FOUND' })
  async getWorkflow(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.customerWorkflow.getView(user, id) };
  }

  @Put('agent-care')
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'Bật/tắt theo dõi bằng workflow, chọn workflow (của chính người gọi, đã công bố) và đặt autoSend. Chỉ phụ trách chính của khách; Quản trị, Quản lý và người chăm phụ nhận 403. Đổi workflow lúc đang bật thì đóng tiến độ cũ (REPLACED) và mở mới ở nút bắt đầu',
  })
  @ApiDataResponse(CustomerWorkflowViewDto)
  @ApiResponse({ status: 403, description: 'AGENT_CARE_NOT_PRIMARY' })
  @ApiResponse({
    status: 404,
    description: 'CUSTOMER_NOT_FOUND | WORKFLOW_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description:
      'WORKFLOW_REQUIRED | WORKFLOW_ARCHIVED | WORKFLOW_NOT_PUBLISHED',
  })
  async setAgentCare(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: SetAgentCareDto,
    @Headers(CLIENT_TYPE_HEADER) clientType?: string,
  ) {
    return {
      data: await this.customerWorkflow.setAgentCare(user, id, dto, clientType),
    };
  }

  @Post('agent-care/switch-version')
  @HttpCode(HttpStatus.OK)
  @Roles(...CRM_ROLES)
  @ApiOperation({
    summary:
      'Chuyển khách sang bản đã công bố khác (mặc định mới nhất) của workflow đang dùng. Đang bật thì đóng tiến độ cũ (REPLACED) và mở mới ở nút bắt đầu. Chỉ phụ trách chính',
  })
  @ApiDataResponse(CustomerWorkflowViewDto)
  @ApiResponse({ status: 403, description: 'AGENT_CARE_NOT_PRIMARY' })
  @ApiResponse({ status: 404, description: 'WORKFLOW_VERSION_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'WORKFLOW_REQUIRED' })
  async switchVersion(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: SwitchWorkflowVersionDto,
    @Headers(CLIENT_TYPE_HEADER) clientType?: string,
  ) {
    return {
      data: await this.customerWorkflow.switchVersion(
        user,
        id,
        dto,
        clientType,
      ),
    };
  }
}

import {
  Controller,
  Get,
  Headers,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  type ApiBodyOptions,
  ApiConsumes,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ApiDataResponse,
  ApiPaginatedResponse,
} from '../../../common/decorators/api-response.decorators';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { CrmFeatureGuard } from '../../../common/guards/crm-feature.guard';
import { ParseObjectIdPipe } from '../../../common/pipes/parse-object-id.pipe';
import { ActiveCrmUser } from '../common/access/active-crm-user.decorator';
import { readSingleFile } from '../care-logs/utils/multipart-upload.util';
import {
  ListWorkflowsQueryDto,
  WorkflowDetailResponseDto,
  WorkflowGuideResponseDto,
  WorkflowResponseDto,
} from './dtos/workflow.dto';
import { WORKFLOW_LIMITS } from './workflow.constants';
import { WorkflowsService } from './workflows.service';

const IDEMPOTENCY_HEADER = 'x-idempotency-key';

/**
 * Giới hạn đọc ở tầng multipart. Cao hơn 2 MB của file workflow một chút để file đúng 2 MB còn tới được bộ kiểm
 * (báo 422 có đường dẫn), còn file lớn hơn nhiều bị chặn ngay khi đang stream bằng 413.
 */
const UPLOAD_READ_LIMIT_BYTES = WORKFLOW_LIMITS.maxFileBytes + 64 * 1024;

const FILE_BODY: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: { file: { type: 'string', format: 'binary' } },
  },
};

/**
 * Workflow chăm sóc khách (tài liệu 03, W2 và W3). Mọi route chỉ cho CHỦ workflow (một tài khoản); người khác nhận
 * 404. Agent token bị chặn cứng toàn bộ vùng này (`AGENT_DENIED_PREFIXES`): AI không tự tạo hay công bố workflow.
 * Route `guide` khai báo trước `:id` để không bị hiểu là một id.
 */
@ApiTags('CRM - Workflows')
@ApiBearerAuth()
@UseGuards(CrmFeatureGuard)
@Controller('crm/workflows')
export class WorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get('guide')
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Hướng dẫn upload: giới hạn, danh sách loại nút, prompt cho AI chuyển đổi và danh sách file tải về (JSON Schema, file mẫu, file lỗi mẫu)',
  })
  @ApiDataResponse(WorkflowGuideResponseDto)
  getGuide() {
    return { data: this.workflows.getGuide() };
  }

  @Get('guide/files/:key')
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Tải một file hướng dẫn: key = schema (JSON Schema, cùng file backend dùng để kiểm tra), sample (mẫu đúng), error-sample (mẫu lỗi)',
  })
  @ApiResponse({ status: 200, description: 'Nội dung file JSON (attachment)' })
  @ApiResponse({ status: 404, description: 'RESOURCE_NOT_FOUND khi key lạ' })
  getGuideFile(
    @Param('key') key: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): StreamableFile {
    const file = this.workflows.getGuideFile(key);
    reply.header(
      'Content-Disposition',
      `attachment; filename="${file.fileName}"`,
    );
    return new StreamableFile(Buffer.from(file.text, 'utf8'), {
      type: 'application/json; charset=utf-8',
    });
  }

  @Get()
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Danh sách workflow của tôi (mới cập nhật trước). Mặc định ẩn workflow đã lưu trữ; status=ARCHIVED để xem',
  })
  @ApiPaginatedResponse(WorkflowResponseDto)
  list(@CurrentUser() user: JwtPayload, @Query() query: ListWorkflowsQueryDto) {
    return this.workflows.list(user, query);
  }

  @Get(':id')
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Chi tiết workflow của tôi: bản đang công bố, bản xem trước (kèm cảnh báo) và lịch sử bản. Người khác nhận 404',
  })
  @ApiDataResponse(WorkflowDetailResponseDto)
  @ApiResponse({ status: 404, description: 'WORKFLOW_NOT_FOUND' })
  async getById(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return { data: await this.workflows.getById(user, id) };
  }

  @Post()
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Tạo workflow từ file JSON (multipart, trường `file`, tối đa 2 MB, 200 nút, 500 cạnh): 201 kèm bản xem trước (chưa công bố). Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILE_BODY)
  @ApiDataResponse(WorkflowDetailResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 413, description: 'FILE_TOO_LARGE' })
  @ApiResponse({
    status: 415,
    description:
      'WORKFLOW_FORMAT_UNSUPPORTED (không phải JSON), details.hint hướng dẫn chuyển sang JSON',
  })
  @ApiResponse({
    status: 422,
    description:
      'WORKFLOW_VALIDATION_FAILED, details.errors[{path (JSON pointer), message}] và details.warnings',
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Req() request: FastifyRequest,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey?: string,
  ) {
    const file = await readSingleFile(request, UPLOAD_READ_LIMIT_BYTES);
    return { data: await this.workflows.create(user, file, idempotencyKey) };
  }

  @Post(':id/versions')
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Tải bản mới của workflow (thay cho sửa nháp): ra bản xem trước mới, bản đã công bố giữ nguyên. Workflow đã lưu trữ => 409. Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILE_BODY)
  @ApiDataResponse(WorkflowDetailResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: 'WORKFLOW_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'WORKFLOW_STATE_INVALID' })
  @ApiResponse({ status: 413, description: 'FILE_TOO_LARGE' })
  @ApiResponse({ status: 415, description: 'WORKFLOW_FORMAT_UNSUPPORTED' })
  @ApiResponse({ status: 422, description: 'WORKFLOW_VALIDATION_FAILED' })
  async uploadVersion(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Req() request: FastifyRequest,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey?: string,
  ) {
    const file = await readSingleFile(request, UPLOAD_READ_LIMIT_BYTES);
    return {
      data: await this.workflows.uploadVersion(user, id, file, idempotencyKey),
    };
  }

  @Post(':id/publish')
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Công bố bản xem trước mới nhất thành bản bất biến và đặt làm bản hiện hành (không bao giờ tự công bố). Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(WorkflowDetailResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: 'WORKFLOW_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description:
      'WORKFLOW_NOTHING_TO_PUBLISH (không có bản xem trước) hoặc WORKFLOW_STATE_INVALID (đã lưu trữ)',
  })
  async publish(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey?: string,
  ) {
    return { data: await this.workflows.publish(user, id, idempotencyKey) };
  }

  @Post(':id/archive')
  @ActiveCrmUser()
  @ApiOperation({
    summary:
      'Lưu trữ workflow (xóa mềm). Khách đang chạy theo workflow vẫn giữ tiến độ. Hỗ trợ X-Idempotency-Key',
  })
  @ApiHeader({ name: 'X-Idempotency-Key', required: false })
  @ApiDataResponse(WorkflowDetailResponseDto, HttpStatus.CREATED)
  @ApiResponse({ status: 404, description: 'WORKFLOW_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'WORKFLOW_STATE_INVALID (đã lưu trữ)',
  })
  async archive(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseObjectIdPipe) id: string,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey?: string,
  ) {
    return { data: await this.workflows.archive(user, id, idempotencyKey) };
  }
}

import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import type { JwtPayload } from '../../../common/decorators/current-user.decorator';
import { PaginationMetaDto } from '../../../common/dto/paginated-response.dto';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { IdempotencyService } from '../../../common/services/idempotency.service';
import {
  buildPaginationMeta,
  normalizePagination,
} from '../../../common/utils/pagination.util';
import { withTransaction } from '../../../shared/database/with-transaction.util';
import {
  CrmAuditAction,
  CrmAuditChange,
  CrmAuditEntityType,
} from '../audit-logs/crm-audit.constants';
import { CrmAuditLogService } from '../audit-logs/crm-audit-log.service';
import { runCrmIdempotent } from '../common/idempotency.helper';
import type { UploadedFile } from '../care-logs/utils/multipart-upload.util';
import {
  ListWorkflowsQueryDto,
  WorkflowDetailResponseDto,
  WorkflowGuideResponseDto,
  WorkflowResponseDto,
  WorkflowVersionDetailResponseDto,
  WorkflowVersionSummaryResponseDto,
} from './dtos/workflow.dto';
import {
  buildWorkflowConversionPrompt,
  findWorkflowAsset,
  getWorkflowAssetText,
  WORKFLOW_ASSETS,
} from './workflow-assets';
import {
  normalizeWorkflowGraph,
  validateWorkflowFile,
  FORMAT_UNSUPPORTED_HINT,
} from './workflow-file.validator';
import {
  NODE_KINDS,
  WORKFLOW_LIMITS,
  WORKFLOW_SCHEMA_VERSION,
  WorkflowStatus,
  WorkflowVersionStatus,
} from './workflow.constants';
import type { WorkflowGraph, WorkflowWarning } from './workflow.types';
import {
  CareWorkflow,
  CareWorkflowDocument,
} from './schemas/care-workflow.schema';
import {
  CareWorkflowVersion,
  CareWorkflowVersionDocument,
} from './schemas/care-workflow-version.schema';

const NOT_FOUND_MESSAGE = 'Không tìm thấy workflow';

/** Route làm khóa idempotency (gắn theo người dùng + route, xem `runCrmIdempotent`). */
const ROUTE = {
  create: 'POST /crm/workflows',
  newVersion: 'POST /crm/workflows/:id/versions',
  publish: 'POST /crm/workflows/:id/publish',
  archive: 'POST /crm/workflows/:id/archive',
} as const;

/**
 * MIME chấp nhận cho file workflow. Trình duyệt và công cụ gửi JSON dưới nhiều tên, và nhiều máy gửi rỗng hoặc
 * `application/octet-stream`, nên danh sách là các loại "có thể là JSON"; nội dung vẫn phải qua `JSON.parse`.
 */
const JSON_LIKE_MIME =
  /^(application\/(json|octet-stream)|text\/plain)?(;.*)?$/i;

/** Dòng header đọc ra (lean) đủ để dựng response. */
interface WorkflowRow {
  _id: Types.ObjectId;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  currentVersion: number | null;
  lastVersion: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Kết quả đọc và kiểm tra file tải lên. */
interface ParsedUpload {
  name: string;
  description: string | null;
  graph: WorkflowGraph;
  warnings: WorkflowWarning[];
  source: { fileName: string | null; sha256: string; sizeBytes: number };
}

/** Hình dạng dòng lean của một bản, đủ cho `toVersionDetail`. */
type VersionLean = Pick<
  CareWorkflowVersion,
  | 'version'
  | 'status'
  | 'startNode'
  | 'nodes'
  | 'edges'
  | 'warnings'
  | 'source'
  | 'createdAt'
  | 'publishedAt'
>;

/**
 * Quản lý workflow chăm sóc khách (tài liệu 03, W2 và W3). Mọi hàm nhận `user` và lấy `ownerId = user.sub` làm phạm vi:
 * workflow không thuộc người gọi (hoặc không có) đều trả 404 `WORKFLOW_NOT_FOUND`, kể cả Quản trị, để không ai dò được
 * workflow của người khác. Ghi nhiều collection (header + bản + audit) luôn nằm trong một transaction. Bản đã công bố
 * không bao giờ bị ghi đè: tải file mới luôn sinh bản mới, công bố chỉ đổi trạng thái bản xem trước.
 */
@Injectable()
export class WorkflowsService {
  constructor(
    @InjectModel(CareWorkflow.name)
    private readonly workflowModel: Model<CareWorkflowDocument>,
    @InjectModel(CareWorkflowVersion.name)
    private readonly versionModel: Model<CareWorkflowVersionDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly audit: CrmAuditLogService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /** Hướng dẫn cho màn upload: giới hạn, prompt cho AI và danh sách file tải về. */
  getGuide(): WorkflowGuideResponseDto {
    return {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      limits: { ...WORKFLOW_LIMITS },
      nodeKinds: [...NODE_KINDS],
      prompt: buildWorkflowConversionPrompt(),
      files: WORKFLOW_ASSETS.map((asset) => ({
        key: asset.key,
        fileName: asset.fileName,
        description: asset.description,
        downloadPath: `/api/v1/crm/workflows/guide/files/${asset.key}`,
      })),
    };
  }

  /** Nội dung một file tải về; khóa lạ trả 404 (không lộ cấu trúc thư mục). */
  getGuideFile(key: string): { fileName: string; text: string } {
    const asset = findWorkflowAsset(key);
    if (!asset) {
      throw new BusinessException(
        ErrorCode.RESOURCE_NOT_FOUND,
        'Không có tài nguyên này',
        HttpStatus.NOT_FOUND,
      );
    }
    return {
      fileName: asset.fileName,
      text: getWorkflowAssetText(asset.key),
    };
  }

  async list(
    user: JwtPayload,
    query: ListWorkflowsQueryDto,
  ): Promise<{ data: WorkflowResponseDto[]; meta: PaginationMetaDto }> {
    const { page, limit, skip } = normalizePagination(query.page, query.limit);
    const filter = {
      ownerId: new Types.ObjectId(user.sub),
      status: query.status ?? {
        $in: [WorkflowStatus.DRAFT, WorkflowStatus.ACTIVE],
      },
    };
    const [rows, total] = await Promise.all([
      this.workflowModel
        .find(filter)
        .sort({ updatedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.workflowModel.countDocuments(filter).exec(),
    ]);
    return {
      data: rows.map((row) => this.toResponse(row)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async getById(
    user: JwtPayload,
    id: string,
  ): Promise<WorkflowDetailResponseDto> {
    const workflow = await this.findOwned(user.sub, id);
    return this.buildDetail(workflow);
  }

  /** Tạo workflow mới từ file JSON: ra workflow DRAFT kèm bản 1 là bản xem trước. */
  create(
    user: JwtPayload,
    file: UploadedFile,
    clientKey?: string,
  ): Promise<WorkflowDetailResponseDto> {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      ROUTE.create,
      clientKey,
      async () => {
        const parsed = this.parseUpload(file);
        const ownerId = new Types.ObjectId(user.sub);
        const workflow = await withTransaction(
          this.connection,
          async (session) => {
            const [created] = await this.workflowModel.create(
              [
                {
                  name: parsed.name,
                  description: parsed.description,
                  ownerId,
                  status: WorkflowStatus.DRAFT,
                  lastVersion: 1,
                },
              ],
              { session },
            );
            await this.versionModel.create(
              [this.buildVersionRow(created._id, 1, ownerId, parsed)],
              { session },
            );
            await this.audit.record(
              {
                entityType: CrmAuditEntityType.WORKFLOW,
                entityId: created._id,
                action: CrmAuditAction.WORKFLOW_CREATED,
                actor: { sub: user.sub },
                changes: [
                  { field: 'name', from: null, to: parsed.name },
                  { field: 'version', from: null, to: 1 },
                ],
              },
              session,
            );
            return created.toObject();
          },
        );
        return this.buildDetail(workflow);
      },
    );
  }

  /** Tải bản mới của workflow (thay cho "sửa nháp"): ra bản xem trước mới, bản đã công bố giữ nguyên. */
  uploadVersion(
    user: JwtPayload,
    id: string,
    file: UploadedFile,
    clientKey?: string,
  ): Promise<WorkflowDetailResponseDto> {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      ROUTE.newVersion,
      clientKey,
      async () => {
        const parsed = this.parseUpload(file);
        const ownerId = new Types.ObjectId(user.sub);
        const workflow = await withTransaction(
          this.connection,
          async (session) => {
            const current = await this.findOwnedInSession(
              user.sub,
              id,
              session,
            );
            this.assertNotArchived(current);
            // `$inc` nguyên tử cấp số bản: hai lần tải đồng thời không bao giờ trùng số.
            const updated = await this.workflowModel
              .findOneAndUpdate(
                { _id: current._id, ownerId },
                { $inc: { lastVersion: 1 } },
                { returnDocument: 'after', session },
              )
              .lean()
              .exec();
            if (!updated) throw this.notFound();
            await this.versionModel.create(
              [
                this.buildVersionRow(
                  current._id,
                  updated.lastVersion,
                  ownerId,
                  parsed,
                ),
              ],
              { session },
            );
            await this.audit.record(
              {
                entityType: CrmAuditEntityType.WORKFLOW,
                entityId: current._id,
                action: CrmAuditAction.WORKFLOW_VERSION_UPLOADED,
                actor: { sub: user.sub },
                changes: [
                  {
                    field: 'lastVersion',
                    from: current.lastVersion,
                    to: updated.lastVersion,
                  },
                ],
              },
              session,
            );
            return updated;
          },
        );
        return this.buildDetail(workflow);
      },
    );
  }

  /**
   * Công bố bản xem trước (bản mới nhất, đang DRAFT) thành bản bất biến và đặt làm bản hiện hành. Không bao giờ tự
   * công bố. Lọc `status: DRAFT` ngay trong câu cập nhật nên hai lần bấm đồng thời chỉ một lần thắng.
   */
  publish(
    user: JwtPayload,
    id: string,
    clientKey?: string,
  ): Promise<WorkflowDetailResponseDto> {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      ROUTE.publish,
      clientKey,
      async () => {
        const workflow = await withTransaction(
          this.connection,
          async (session) => {
            const current = await this.findOwnedInSession(
              user.sub,
              id,
              session,
            );
            this.assertNotArchived(current);
            const published = await this.versionModel
              .findOneAndUpdate(
                {
                  workflowId: current._id,
                  version: current.lastVersion,
                  status: WorkflowVersionStatus.DRAFT,
                },
                {
                  $set: {
                    status: WorkflowVersionStatus.PUBLISHED,
                    publishedAt: new Date(),
                    publishedBy: new Types.ObjectId(user.sub),
                  },
                },
                { returnDocument: 'after', session },
              )
              .lean()
              .exec();
            if (!published) {
              throw new BusinessException(
                ErrorCode.WORKFLOW_NOTHING_TO_PUBLISH,
                'Không có bản xem trước nào chờ công bố. Hãy tải file JSON bản mới lên trước',
                HttpStatus.CONFLICT,
              );
            }
            const updated = await this.workflowModel
              .findOneAndUpdate(
                { _id: current._id },
                {
                  $set: {
                    currentVersion: published.version,
                    status: WorkflowStatus.ACTIVE,
                  },
                },
                { returnDocument: 'after', session },
              )
              .lean()
              .exec();
            if (!updated) throw this.notFound();
            const changes: CrmAuditChange[] = [
              {
                field: 'currentVersion',
                from: current.currentVersion,
                to: published.version,
              },
              { field: 'status', from: current.status, to: updated.status },
            ];
            await this.audit.record(
              {
                entityType: CrmAuditEntityType.WORKFLOW,
                entityId: current._id,
                action: CrmAuditAction.WORKFLOW_PUBLISHED,
                actor: { sub: user.sub },
                changes,
              },
              session,
            );
            return updated;
          },
        );
        return this.buildDetail(workflow);
      },
    );
  }

  /**
   * Lưu trữ workflow (xóa mềm, không xóa thật). Khách đang chạy theo workflow này vẫn giữ tiến độ vì bản đã gắn
   * không bị đụng; chỉ là không tải bản mới hay công bố thêm được nữa.
   */
  archive(
    user: JwtPayload,
    id: string,
    clientKey?: string,
  ): Promise<WorkflowDetailResponseDto> {
    return runCrmIdempotent(
      this.idempotency,
      user.sub,
      ROUTE.archive,
      clientKey,
      async () => {
        const workflow = await withTransaction(
          this.connection,
          async (session) => {
            const current = await this.findOwnedInSession(
              user.sub,
              id,
              session,
            );
            this.assertNotArchived(current);
            const actorId = new Types.ObjectId(user.sub);
            const updated = await this.workflowModel
              .findOneAndUpdate(
                { _id: current._id },
                {
                  $set: {
                    status: WorkflowStatus.ARCHIVED,
                    archivedAt: new Date(),
                    archivedBy: actorId,
                  },
                },
                { returnDocument: 'after', session },
              )
              .lean()
              .exec();
            if (!updated) throw this.notFound();
            await this.audit.record(
              {
                entityType: CrmAuditEntityType.WORKFLOW,
                entityId: current._id,
                action: CrmAuditAction.WORKFLOW_ARCHIVED,
                actor: { sub: user.sub },
                changes: [
                  { field: 'status', from: current.status, to: updated.status },
                ],
              },
              session,
            );
            return updated;
          },
        );
        return this.buildDetail(workflow);
      },
    );
  }

  // ---------- nội bộ ----------

  private notFound(): BusinessException {
    return new BusinessException(
      ErrorCode.WORKFLOW_NOT_FOUND,
      NOT_FOUND_MESSAGE,
      HttpStatus.NOT_FOUND,
    );
  }

  /** Workflow của người gọi, hoặc 404 (không phân biệt "không có" với "của người khác"). */
  private async findOwned(ownerId: string, id: string) {
    const workflow = await this.workflowModel
      .findOne({
        _id: new Types.ObjectId(id),
        ownerId: new Types.ObjectId(ownerId),
      })
      .lean()
      .exec();
    if (!workflow) throw this.notFound();
    return workflow;
  }

  private async findOwnedInSession(
    ownerId: string,
    id: string,
    session: ClientSession,
  ) {
    const workflow = await this.workflowModel
      .findOne({
        _id: new Types.ObjectId(id),
        ownerId: new Types.ObjectId(ownerId),
      })
      .session(session)
      .lean()
      .exec();
    if (!workflow) throw this.notFound();
    return workflow;
  }

  private assertNotArchived(workflow: { status: WorkflowStatus }): void {
    if (workflow.status === WorkflowStatus.ARCHIVED) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_STATE_INVALID,
        'Workflow đã lưu trữ, không thể thay đổi',
        HttpStatus.CONFLICT,
      );
    }
  }

  /**
   * Đọc, kiểm tra và chuẩn hóa file tải lên. Lỗi file trả 415 (không phải JSON) hoặc 422 (sai định dạng, kèm
   * danh sách lỗi theo JSON pointer và cảnh báo để sửa một lượt). Thành công trả đồ thị đã chuẩn hóa cùng
   * dấu vân tay file.
   */
  private parseUpload(file: UploadedFile): ParsedUpload {
    if (!JSON_LIKE_MIME.test(file.mimeType.trim())) {
      throw new BusinessException(
        ErrorCode.WORKFLOW_FORMAT_UNSUPPORTED,
        'File tải lên không phải JSON',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        { hint: FORMAT_UNSUPPORTED_HINT, receivedMimeType: file.mimeType },
      );
    }
    const result = validateWorkflowFile(
      file.buffer.toString('utf8'),
      file.originalName,
    );
    if (!result.ok) {
      throw new BusinessException(
        result.code === 'WORKFLOW_FORMAT_UNSUPPORTED'
          ? ErrorCode.WORKFLOW_FORMAT_UNSUPPORTED
          : ErrorCode.WORKFLOW_VALIDATION_FAILED,
        result.code === 'WORKFLOW_FORMAT_UNSUPPORTED'
          ? 'File tải lên không phải JSON'
          : 'File workflow có lỗi, xem danh sách lỗi theo đường dẫn',
        result.httpStatus,
        {
          errors: result.errors,
          warnings: result.warnings ?? [],
          ...(result.hint ? { hint: result.hint } : {}),
        },
      );
    }
    return {
      name: result.file.name,
      description: result.file.description ?? null,
      graph: normalizeWorkflowGraph(result.file),
      warnings: result.warnings,
      source: {
        fileName: file.originalName || null,
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
        sizeBytes: file.buffer.length,
      },
    };
  }

  private buildVersionRow(
    workflowId: Types.ObjectId,
    version: number,
    createdBy: Types.ObjectId,
    parsed: ParsedUpload,
  ) {
    return {
      workflowId,
      version,
      status: WorkflowVersionStatus.DRAFT,
      startNode: parsed.graph.startNode,
      nodes: parsed.graph.nodes,
      edges: parsed.graph.edges,
      warnings: parsed.warnings,
      source: parsed.source,
      createdBy,
    };
  }

  private toResponse(row: WorkflowRow): WorkflowResponseDto {
    return {
      id: row._id.toHexString(),
      name: row.name,
      description: row.description ?? null,
      status: row.status,
      currentVersion: row.currentVersion ?? null,
      lastVersion: row.lastVersion,
      hasPreview:
        row.status !== WorkflowStatus.ARCHIVED &&
        row.lastVersion > (row.currentVersion ?? 0),
      archivedAt: row.archivedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private toVersionSummary(row: {
    version: number;
    status: WorkflowVersionStatus;
    nodeCount: number;
    edgeCount: number;
    warningCount: number;
    source: VersionLean['source'];
    createdAt: Date;
    publishedAt: Date | null;
  }): WorkflowVersionSummaryResponseDto {
    return {
      version: row.version,
      status: row.status,
      nodeCount: row.nodeCount,
      edgeCount: row.edgeCount,
      warningCount: row.warningCount,
      source: {
        fileName: row.source.fileName ?? null,
        sha256: row.source.sha256,
        sizeBytes: row.source.sizeBytes,
      },
      createdAt: row.createdAt,
      publishedAt: row.publishedAt ?? null,
    };
  }

  private toVersionDetail(row: VersionLean): WorkflowVersionDetailResponseDto {
    return {
      ...this.toVersionSummary({
        ...row,
        nodeCount: row.nodes.length,
        edgeCount: row.edges.length,
        warningCount: row.warnings.length,
      }),
      startNode: row.startNode,
      nodes: row.nodes as unknown as Record<string, unknown>[],
      edges: row.edges as unknown as Record<string, unknown>[],
      warnings: row.warnings,
    };
  }

  /**
   * Chi tiết = header + bản hiện hành + bản xem trước + lịch sử bản. Đúng hai truy vấn bất kể số bản: một
   * aggregate lấy tóm tắt (đếm bằng `$size`, không kéo đồ thị) và một `find` lấy đồ thị của tối đa hai bản cần hiển thị.
   */
  private async buildDetail(
    workflow: WorkflowRow,
  ): Promise<WorkflowDetailResponseDto> {
    const base = this.toResponse(workflow);
    const wanted = [
      workflow.currentVersion ?? null,
      base.hasPreview ? workflow.lastVersion : null,
    ].filter((value): value is number => value !== null);
    const [summaries, fullRows] = await Promise.all([
      this.versionModel
        .aggregate<{
          version: number;
          status: WorkflowVersionStatus;
          nodeCount: number;
          edgeCount: number;
          warningCount: number;
          source: VersionLean['source'];
          createdAt: Date;
          publishedAt: Date | null;
        }>([
          { $match: { workflowId: workflow._id } },
          { $sort: { version: -1 } },
          {
            $project: {
              _id: 0,
              version: 1,
              status: 1,
              source: 1,
              createdAt: 1,
              publishedAt: 1,
              nodeCount: { $size: '$nodes' },
              edgeCount: { $size: '$edges' },
              warningCount: { $size: '$warnings' },
            },
          },
        ])
        .exec(),
      this.versionModel
        .find({ workflowId: workflow._id, version: { $in: wanted } })
        .lean()
        .exec(),
    ]);
    const byVersion = new Map(fullRows.map((row) => [row.version, row]));
    const pick = (version: number | null) => {
      const row = version === null ? undefined : byVersion.get(version);
      return row ? this.toVersionDetail(row) : null;
    };
    return {
      ...base,
      current: pick(workflow.currentVersion ?? null),
      preview: pick(base.hasPreview ? workflow.lastVersion : null),
      versions: summaries.map((row) => this.toVersionSummary(row)),
    };
  }
}

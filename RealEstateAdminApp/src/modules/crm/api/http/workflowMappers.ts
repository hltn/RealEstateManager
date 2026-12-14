/**
 * Response THÔ của backend workflow chăm sóc (`RealEstateBackendApp/src/modules/crm/workflows/dtos`) và mapper sang kiểu UI
 * (`@crm/workflows/types`). Chỉ dùng trong lớp `api/http`.
 */
import type {
  BulkAgentCareReport,
  CareWorkflow,
  CareWorkflowVersion,
  CustomerAgentCare,
  CustomerWorkflowProgress,
  CustomerWorkflowState,
  CustomerWorkflowView,
  EffectiveMode,
  ProgressEndedReason,
  VisitedDelivery,
  VisitedEntry,
  VisitedKind,
  WorkflowDetail,
  WorkflowEdge,
  WorkflowNode,
  WorkflowSource,
  WorkflowStatus,
  WorkflowVersionStatus,
  WorkflowVersionSummary,
  WorkflowWarning,
} from '@crm/workflows/types';

export interface WorkflowDto {
  id: string;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  currentVersion: number | null;
  lastVersion: number;
  hasPreview: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVersionSummaryDto {
  version: number;
  status: WorkflowVersionStatus;
  nodeCount: number;
  edgeCount: number;
  warningCount: number;
  source: WorkflowSource;
  createdAt: string;
  publishedAt: string | null;
}

export interface WorkflowVersionDetailDto extends WorkflowVersionSummaryDto {
  startNode: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  warnings: WorkflowWarning[];
}

export interface WorkflowDetailDto extends WorkflowDto {
  current: WorkflowVersionDetailDto | null;
  preview: WorkflowVersionDetailDto | null;
  versions: WorkflowVersionSummaryDto[];
}

export interface WorkflowGuideFileDto {
  key: string;
  fileName: string;
  description?: string;
  downloadPath?: string;
}

/** `GET /crm/workflows/guide`: prompt chuyển đổi + danh sách file hướng dẫn tải về. */
export interface WorkflowGuideDto {
  prompt: string;
  files: WorkflowGuideFileDto[];
  [extra: string]: unknown;
}

interface VisitedDto {
  nodeCode: string;
  at: string;
  kind: VisitedKind;
  delivery: VisitedDelivery;
  scheduledAt?: string;
  appointmentId?: string;
  text: string;
  conditionCode?: string;
  careLogId?: string;
  byCredentialId?: string;
  tokenName?: string;
}

interface ProgressDto {
  id: string;
  customerId: string;
  workflowId: string;
  version: number;
  currentNode: string;
  visited: VisitedDto[];
  startedAt: string;
  endedAt: string | null;
  endedReason: ProgressEndedReason | null;
}

export interface CustomerWorkflowViewDto {
  agentCare: CustomerAgentCare;
  state: { kind: 'OFF' | 'NO_WORKFLOW' | 'RUNNING' };
  workflow: WorkflowDto | null;
  version: WorkflowVersionDetailDto | null;
  progress: ProgressDto | null;
  nextNodes: { edge: WorkflowEdge; node: WorkflowNode }[];
  effectiveMode: EffectiveMode;
  hasNewerVersion: boolean;
  latestVersion: number | null;
  canEdit: boolean;
  canAct: boolean;
  readOnlyReason: string | null;
  closedProgress: ProgressDto[];
}

export interface BulkResultDto {
  succeeded: string[];
  failed: { customerId: string; errorCode: string }[];
}

export const toWorkflow = (dto: WorkflowDto): CareWorkflow => ({
  id: dto.id,
  name: dto.name,
  description: dto.description ?? '',
  status: dto.status,
  currentVersion: dto.currentVersion ?? 0,
  lastVersion: dto.lastVersion,
  hasPreview: dto.hasPreview,
  archivedAt: dto.archivedAt,
  createdAt: dto.createdAt,
  updatedAt: dto.updatedAt,
});

/** Backend không cấp id cho từng bản; ghép `<workflowId>:<version>` làm khóa React ổn định. */
export const toVersionDetail = (workflowId: string, dto: WorkflowVersionDetailDto): CareWorkflowVersion => ({
  id: `${workflowId}:${dto.version}`,
  workflowId,
  version: dto.version,
  status: dto.status,
  startNode: dto.startNode,
  nodes: dto.nodes,
  edges: dto.edges,
  warnings: dto.warnings,
  source: dto.source,
  createdAt: dto.createdAt,
  publishedAt: dto.publishedAt,
});

const toVersionSummary = (workflowId: string, dto: WorkflowVersionSummaryDto): WorkflowVersionSummary => ({
  id: `${workflowId}:${dto.version}`,
  version: dto.version,
  status: dto.status,
  nodeCount: dto.nodeCount,
  edgeCount: dto.edgeCount,
  warningCount: dto.warningCount,
  source: dto.source,
  createdAt: dto.createdAt,
  publishedAt: dto.publishedAt,
});

export const toWorkflowDetail = (dto: WorkflowDetailDto): WorkflowDetail => ({
  workflow: toWorkflow(dto),
  current: dto.current ? toVersionDetail(dto.id, dto.current) : null,
  preview: dto.preview ? toVersionDetail(dto.id, dto.preview) : null,
  versions: dto.versions.map((version) => toVersionSummary(dto.id, version)),
});

const toVisited = (dto: VisitedDto): VisitedEntry => ({ ...dto });

const toProgress = (dto: ProgressDto): CustomerWorkflowProgress => ({ ...dto, visited: dto.visited.map(toVisited) });

export const toCustomerWorkflowView = (dto: CustomerWorkflowViewDto): CustomerWorkflowView => {
  const progress = dto.progress ? toProgress(dto.progress) : null;
  // Backend trả `state.kind` và `progress` rời nhau; ghép thành union để UI không phải đoán tổ hợp hợp lệ.
  const state: CustomerWorkflowState =
    dto.state.kind === 'RUNNING' && progress ? { kind: 'RUNNING', progress } : { kind: dto.state.kind === 'OFF' ? 'OFF' : 'NO_WORKFLOW' };
  return {
    agentCare: dto.agentCare,
    state,
    workflow: dto.workflow ? toWorkflow(dto.workflow) : null,
    version: dto.workflow && dto.version ? toVersionDetail(dto.workflow.id, dto.version) : null,
    progress,
    nextNodes: dto.nextNodes.map(({ edge, node }) => ({ edge, node })),
    effectiveMode: dto.effectiveMode,
    hasNewerVersion: dto.hasNewerVersion,
    latestVersion: dto.latestVersion,
    canEdit: dto.canEdit,
    canAct: dto.canAct,
    readOnlyReason: dto.readOnlyReason,
    closedProgress: dto.closedProgress.map(toProgress),
  };
};

/** Báo cáo hàng loạt: `failed[].errorCode` của backend thành `skipped[].reason` (từng khách bị bỏ qua, không phải lỗi cả lô). */
export const toBulkAgentCareReport = (result: BulkResultDto): BulkAgentCareReport => ({
  succeeded: result.succeeded,
  skipped: result.failed.map((item) => ({ customerId: item.customerId, reason: item.errorCode })),
});

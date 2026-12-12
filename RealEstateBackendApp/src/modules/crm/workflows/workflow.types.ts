/**
 * Kiểu dữ liệu workflow (tài liệu 03, mục 3.1 và 3.2).
 * Hình dạng khớp `stnd-crm-unified/src/modules/crm/workflows/types.ts` để Admin App chép sang gần như nguyên vẹn.
 * Dữ liệu thuần JSON, không Date/Map, vì đồ thị lưu thẳng trong tài liệu Mongo.
 */
import type {
  NodeKind,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
  WorkflowWarningCode,
  WORKFLOW_SCHEMA_VERSION,
} from './workflow.constants';

export interface WorkflowTemplate {
  code: string;
  title?: string;
  text: string;
  /** Tên chỗ trống trong `text`, không kèm ngoặc vuông. */
  placeholders: string[];
}

export interface WorkflowCondition {
  /** Mã điều kiện, duy nhất trong cả workflow; agent hoặc nhân viên báo mã này khi đi theo cạnh. */
  code: string;
  text: string;
  afterMinutes?: number;
  afterDays?: number;
}

export interface WorkflowNode {
  code: string;
  title: string;
  kind: NodeKind;
  stage?: string;
  goal?: string;
  steps: string[];
  templates: WorkflowTemplate[];
  notes?: string;
  situations: string[];
  dayOffset?: number;
  channel?: string;
}

export interface WorkflowEdge {
  from: string;
  to: string;
  label: string;
  /** Thứ tự hiển thị các cạnh cùng đi ra từ một nút. */
  order: number;
  condition?: WorkflowCondition;
}

/** Dạng NHẬP của file JSON: các trường danh sách, `order`, `condition.code` có thể bỏ trống. */
export interface WorkflowTemplateInput {
  code: string;
  title?: string;
  text: string;
  placeholders?: string[];
}
export interface WorkflowConditionInput {
  code?: string;
  text: string;
  afterMinutes?: number;
  afterDays?: number;
}
export interface WorkflowNodeInput {
  code: string;
  title: string;
  kind: NodeKind;
  stage?: string;
  goal?: string;
  steps?: string[];
  templates?: WorkflowTemplateInput[];
  notes?: string;
  situations?: string[];
  dayOffset?: number;
  channel?: string;
}
export interface WorkflowEdgeInput {
  from: string;
  to: string;
  label: string;
  order?: number;
  condition?: WorkflowConditionInput;
}

/** File JSON người dùng tải lên. */
export interface CareWorkflowFile {
  schemaVersion: typeof WORKFLOW_SCHEMA_VERSION;
  name: string;
  description?: string;
  startNode: string;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
}

/** Đồ thị đã chuẩn hóa, là phần lưu trong bản (version). */
export interface WorkflowGraph {
  startNode: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowWarning {
  /** JSON pointer tới chỗ cảnh báo, ví dụ `/nodes/3`. */
  path: string;
  code: WorkflowWarningCode;
  message: string;
}

export interface ValidationError {
  /** JSON pointer (RFC 6901); chuỗi rỗng là cả file. */
  path: string;
  message: string;
}

export type WorkflowErrorCode =
  | 'WORKFLOW_FORMAT_UNSUPPORTED'
  | 'WORKFLOW_VALIDATION_FAILED';

export type ValidationResult =
  | { ok: true; file: CareWorkflowFile; warnings: WorkflowWarning[] }
  | {
      ok: false;
      code: WorkflowErrorCode;
      httpStatus: 415 | 422;
      errors: ValidationError[];
      hint?: string;
      warnings?: WorkflowWarning[];
    };

/** Một lần agent hoặc nhân viên đi qua nút (lưu trong tiến độ của khách). */
export interface VisitedEntry {
  nodeCode: string;
  at: Date;
  kind: WorkflowVisitedKind;
  delivery: WorkflowVisitedDelivery;
  scheduledAt?: Date;
  appointmentId?: string;
  text: string;
  /** Mã điều kiện của cạnh đã đi vào nút này; rỗng với nút bắt đầu. */
  conditionCode?: string;
  careLogId?: string;
  byCredentialId?: string;
  tokenName?: string;
}

/** Phần tiến độ mà engine cần đọc và trả lại. */
export interface ProgressState {
  currentNode: string;
  visited: VisitedEntry[];
}

export interface NextNodeOption {
  edge: WorkflowEdge;
  node: WorkflowNode;
}

/** Dữ liệu một bước đi tiếp do người gọi (agent hoặc nhân viên) báo lên. */
export interface ApplyStepInput {
  toNode: string;
  conditionCode?: string;
  kind: WorkflowVisitedKind;
  delivery: WorkflowVisitedDelivery;
  text: string;
  scheduledAt?: Date;
  appointmentId?: string;
  careLogId?: string;
  byCredentialId?: string;
  tokenName?: string;
}

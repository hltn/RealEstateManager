/**
 * Kiểu dữ liệu workflow chăm sóc khách (spec 03 §3.1–3.3).
 *
 * [Prototype] Mirror shape của backend: app chính sẽ có cùng tên kiểu/trường để Admin App chép sang gần như nguyên vẹn.
 * Dữ liệu chỉ là thuần JSON (không Date/Map/Set) vì lưu thẳng vào localStorage và tải lên/xuống dạng file JSON.
 */

/** Phiên bản định dạng file workflow hiện hỗ trợ. */
export const WORKFLOW_SCHEMA_VERSION = 1 as const;

/** Giới hạn file (spec 3.2) — validator và backend dùng cùng số. */
export const WORKFLOW_LIMITS = { maxNodes: 200, maxEdges: 500, maxFileBytes: 2 * 1024 * 1024 } as const;

/** Mã chung (mã mẫu tin...): chữ-số, `.`, `_`, `-`, 1–40 ký tự. */
export const WORKFLOW_CODE_PATTERN = /^[A-Za-z0-9._-]{1,40}$/;

/**
 * Mã nút `N01`..`N99` (`N001`.. khi có từ 100 nút): số thứ tự theo mạch đọc từ nút bắt đầu, nên nhìn mã nút cuối là biết workflow có bao nhiêu nút.
 * Mã đã cấp bất biến; bản mới thêm nút thì lấy số tiếp theo.
 */
export const NODE_CODE_PATTERN = /^N\d{2,3}$/;

/** Mã điều kiện rẽ nhánh `N03#khong`: mã nút nguồn + `#` + tên điều kiện (chữ thường, số, không dấu). */
export const CONDITION_CODE_PATTERN = /^N\d{2,3}#[a-z0-9]{1,30}$/;

// ---------------------------------------------------------------------------
// Nội dung workflow (file JSON + bản lưu)
// ---------------------------------------------------------------------------

export const NODE_KINDS = ['TASK', 'CALL', 'DECISION', 'GOAL', 'END', 'REST', 'MEETING'] as const;
/** Loại nút: việc, cuộc gọi, rẽ nhánh, mục tiêu, kết thúc, nghỉ/chờ, cuộc gặp trực tiếp. */
export type NodeKind = (typeof NODE_KINDS)[number];

export interface WorkflowTemplate {
  /** Mã mẫu tin (vd `Z1`) — duy nhất trong nút. */
  code: string;
  /** Tên hiển thị của mẫu (vd "Lời mời kết bạn"); [Prototype] mở rộng thêm so với spec để giữ nhãn của tài liệu gốc. */
  title?: string;
  text: string;
  /** Tên chỗ trống trong `text` dạng `{ten_khach}` (không kèm ngoặc). */
  placeholders: string[];
}

export interface WorkflowCondition {
  /** Mã điều kiện — duy nhất trong cả workflow; agent/nhân viên báo mã này khi đi theo cạnh. */
  code: string;
  text: string;
  afterMinutes?: number;
  afterDays?: number;
}

export interface WorkflowNode {
  code: string;
  title: string;
  kind: NodeKind;
  /** Giai đoạn (nhóm hiển thị), tùy chọn. */
  stage?: string;
  goal?: string;
  steps: string[];
  templates: WorkflowTemplate[];
  notes?: string;
  /** Tình huống thường gặp / cách xử lý. */
  situations: string[];
  /** Ngày (tính từ lúc bắt đầu lộ trình chứa nút) nên thực hiện nút này — gợi ý lịch nhắc. */
  dayOffset?: number;
  channel?: string;
}

export interface WorkflowEdge {
  from: string;
  to: string;
  label: string;
  /** Thứ tự hiển thị trong các cạnh ra cùng một nút. */
  order: number;
  condition?: WorkflowCondition;
}

/**
 * Dạng NHẬP của file JSON (spec 3.2): các trường danh sách/`order`/`condition.code` được bỏ trống, backend chuẩn hóa
 * (mảng rỗng, `order` = vị trí cạnh, mã điều kiện sinh `<from>.C<n>`) trước khi lưu thành `WorkflowNode`/`WorkflowEdge`.
 */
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

/** File JSON người dùng tải lên (spec 3.2). `schemaVersion` bắt buộc = 1. */
export interface CareWorkflowFile {
  schemaVersion: typeof WORKFLOW_SCHEMA_VERSION;
  name: string;
  description?: string;
  startNode: string;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
}

// ---------------------------------------------------------------------------
// Bản ghi lưu trong store (care_workflows / care_workflow_versions)
// ---------------------------------------------------------------------------

export type WorkflowStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
export type WorkflowVersionStatus = 'DRAFT' | 'PUBLISHED';

export interface WorkflowWarning {
  /** JSON pointer tới chỗ cảnh báo (vd `/nodes/3`). */
  path: string;
  code: 'ORPHAN_NODE' | 'NO_TERMINAL_NODE' | 'MEETING_WITHOUT_EXIT';
  message: string;
}

/** Dòng đầu mục (header) của workflow — chỉ của chủ sở hữu. */
export interface CareWorkflow {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  status: WorkflowStatus;
  /** Số hiệu bản đã PUBLISHED mới nhất (0 nếu chưa có). */
  currentVersion: number;
  source: { fileName: string; sha256: string };
  warnings: WorkflowWarning[];
  createdAt: string;
  updatedAt: string;
}

/** Bản dữ liệu bất biến sau khi PUBLISHED. Khách gắn với 1 version cụ thể. */
export interface CareWorkflowVersion {
  id: string;
  workflowId: string;
  version: number;
  status: WorkflowVersionStatus;
  startNode: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  warnings: WorkflowWarning[];
  createdAt: string;
  publishedAt: string | null;
}

// ---------------------------------------------------------------------------
// Theo dõi trên khách (customer.agentCare + tiến độ)
// ---------------------------------------------------------------------------

/** Cấu hình theo dõi trên khách (spec 3.3). Mặc định: tắt. */
export interface CustomerAgentCare {
  enabled: boolean;
  workflowId: string | null;
  version: number | null;
  autoSend: boolean;
}

export const DEFAULT_AGENT_CARE: CustomerAgentCare = { enabled: false, workflowId: null, version: null, autoSend: false };

export type VisitedKind = 'REMINDER' | 'CARE_MESSAGE' | 'APPOINTMENT';
export type VisitedDelivery = 'NOTIFIED' | 'SENT_BY_AGENT' | 'NONE';

/** Một lần agent/nhân viên đi qua nút (spec 3.3). */
export interface VisitedEntry {
  nodeCode: string;
  at: string;
  kind: VisitedKind;
  delivery: VisitedDelivery;
  scheduledAt?: string;
  appointmentId?: string;
  text: string;
  /** Mã điều kiện của cạnh đã đi vào nút này (rỗng với nút bắt đầu). */
  conditionCode?: string;
  careLogId?: string;
  byCredentialId?: string;
  /** Tên token để hiển thị (prototype không có bảng token nên lưu thẳng). */
  tokenName?: string;
}

export type ProgressEndedReason = 'REPLACED' | 'DISABLED' | 'PRIMARY_CHANGED';

/** Tiến độ của một khách trên 1 phiên bản workflow. Đổi workflow/version thì đóng dòng cũ (giữ lại tra cứu), mở dòng mới. */
export interface CustomerWorkflowProgress {
  id: string;
  customerId: string;
  workflowId: string;
  version: number;
  currentNode: string;
  visited: VisitedEntry[];
  startedAt: string;
  /** `null` = đang chạy. */
  endedAt: string | null;
  endedReason: ProgressEndedReason | null;
}

// ---------------------------------------------------------------------------
// Chế độ chạy + quyền thao tác
// ---------------------------------------------------------------------------

/** NOTIFY = chỉ nhắc nhân viên; AUTO = agent tự gửi. v1: luôn NOTIFY vì `isAutoCareAvailable()` = false. */
export type EffectiveMode = 'NOTIFY' | 'AUTO';

/** Cờ khả dụng tính năng tự gửi — hằng số, bật khi app chính hỗ trợ kênh gửi thật. */
export const AGENT_AUTO_CARE_AVAILABLE = false;
export const isAutoCareAvailable = (): boolean => AGENT_AUTO_CARE_AVAILABLE;

// ---------------------------------------------------------------------------
// Kiểm tra file
// ---------------------------------------------------------------------------

export interface ValidationError {
  /** JSON pointer (RFC 6901), rỗng = cả file. */
  path: string;
  message: string;
}

export type WorkflowErrorCode = 'WORKFLOW_FORMAT_UNSUPPORTED' | 'WORKFLOW_VALIDATION_FAILED';

export type ValidationResult =
  | { ok: true; file: CareWorkflowFile; warnings: WorkflowWarning[] }
  | { ok: false; code: WorkflowErrorCode; httpStatus: 415 | 422; errors: ValidationError[]; hint?: string; warnings?: WorkflowWarning[] };

/** Kết quả tải lên thành công: đã lưu bản nháp, UI hiển thị preview + cảnh báo. */
export interface WorkflowUploadPreview {
  fileName: string;
  sha256: string;
  file: CareWorkflowFile;
  warnings: WorkflowWarning[];
  workflowId: string;
  version: number;
}

export type WorkflowUploadResult =
  | { ok: true; preview: WorkflowUploadPreview }
  | { ok: false; code: WorkflowErrorCode; httpStatus: 415 | 422; errors: ValidationError[]; hint?: string; warnings?: WorkflowWarning[] }
  /** Upload bản mới cho workflow không phải của mình / không tồn tại: 404 (workflow là riêng tư theo chủ, kể cả Quản trị). */
  | { ok: false; code: 'WORKFLOW_NOT_FOUND'; httpStatus: 404; errors: ValidationError[] };

// ---------------------------------------------------------------------------
// Kết quả cho UI (hook useWorkflows / useWorkflow / useWorkflowVersion)
// ---------------------------------------------------------------------------

/** Một dòng của danh sách "Workflow của tôi". */
export interface WorkflowSummary extends CareWorkflow {
  /** Số nút của bản mới nhất (nháp nếu chưa công bố bản nào). */
  nodeCount: number;
  versionCount: number;
  /** Các số hiệu bản đã công bố (tăng dần). */
  publishedVersions: number[];
  /** Số hiệu bản nháp đang chờ công bố (xem trước), `null` nếu không có. */
  draftVersion: number | null;
  /** Số khách đang được theo dõi bằng workflow này (mọi bản). */
  watchingCount: number;
}

/** Bản tóm tắt (không kèm nút/cạnh) để liệt kê bản của 1 workflow. */
export interface WorkflowVersionSummary {
  id: string;
  version: number;
  status: WorkflowVersionStatus;
  nodeCount: number;
  edgeCount: number;
  warnings: WorkflowWarning[];
  createdAt: string;
  publishedAt: string | null;
  /** Số khách đang chạy đúng bản này. */
  watchingCount: number;
}

export interface WorkflowDetail {
  workflow: CareWorkflow;
  versions: WorkflowVersionSummary[];
  watchingCount: number;
}

// ---------------------------------------------------------------------------
// Kết quả cho UI (hook useCustomerWorkflow)
// ---------------------------------------------------------------------------

/** Vì sao khách đang không chạy workflow — discriminated union thay cho cờ boolean rời rạc. */
export type CustomerWorkflowState =
  | { kind: 'OFF' }
  | { kind: 'NO_WORKFLOW' }
  | { kind: 'RUNNING'; progress: CustomerWorkflowProgress };

export interface NextNodeOption {
  edge: WorkflowEdge;
  node: WorkflowNode;
}

export interface CustomerWorkflowView {
  agentCare: CustomerAgentCare;
  state: CustomerWorkflowState;
  workflow: CareWorkflow | null;
  /** Bản khách đang chạy (đúng version đã gắn). */
  version: CareWorkflowVersion | null;
  progress: CustomerWorkflowProgress | null;
  nextNodes: NextNodeOption[];
  effectiveMode: EffectiveMode;
  /** Có bản PUBLISHED mới hơn bản khách đang chạy. */
  hasNewerVersion: boolean;
  latestVersion: number | null;
  /** Người xem là phụ trách chính -> bật/tắt theo dõi, chọn workflow, autoSend. */
  canEdit: boolean;
  /** Người xem sở hữu workflow -> được đi tiếp bước (giống token chủ workflow ở backend). */
  canAct: boolean;
  /** Lý do khi `canEdit`=false (hiện dưới nút bị khóa). */
  readOnlyReason: string | null;
  /** Các tiến độ đã đóng của khách (mới đóng trước) — tra cứu "trước đây chạy bản nào, tới nút nào". */
  closedProgress: CustomerWorkflowProgress[];
}

// ---------------------------------------------------------------------------
// Ghi (write API)
// ---------------------------------------------------------------------------

export interface SetAgentCareInput {
  enabled?: boolean;
  workflowId?: string | null;
  autoSend?: boolean;
}

/** Backend trả `failed[{customerId, errorCode}]` (mã lỗi tự do); prototype mô phỏng ba mã đã biết, mã lạ vẫn đọc được nhờ `describeBulkSkipReason`. */
export type BulkAgentCareSkipReason = 'NOT_PRIMARY_ASSIGNEE' | 'NO_WORKFLOW' | 'CUSTOMER_NOT_FOUND';

export interface BulkAgentCareReport {
  succeeded: string[];
  skipped: { customerId: string; reason: BulkAgentCareSkipReason }[];
}

export interface BulkAssignWorkflowReport {
  succeeded: string[];
  skipped: { customerId: string; reason: 'NOT_PRIMARY_ASSIGNEE' }[];
}

/** Ghi 1 bước agent đi qua nút (dùng cho seed và cho "agent đi tiếp" giả lập ở màn U2). */
export interface AdvanceProgressInput {
  customerId: string;
  toNode: string;
  conditionCode?: string;
  kind: VisitedKind;
  delivery: VisitedDelivery;
  text: string;
  scheduledAt?: string;
  tokenName?: string;
}

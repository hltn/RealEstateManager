/**
 * Kiểu dữ liệu workflow chăm sóc khách (spec 03 §3.1–3.3).
 *
 * Kiểu phía UI. Mapper ở `api/http/workflowMappers.ts` đổi response thô của backend (`RealEstateBackendApp/.../workflows`) sang các kiểu này.
 * Dữ liệu chỉ là thuần JSON (không Date/Map/Set): ngày giờ là chuỗi ISO như backend trả.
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
  /** Tên hiển thị của mẫu (vd "Lời mời kết bạn"). */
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

export type WorkflowWarningCode = 'ORPHAN_NODE' | 'NO_TERMINAL_NODE' | 'MEETING_WITHOUT_EXIT';

export interface WorkflowWarning {
  /** JSON pointer tới chỗ cảnh báo (vd `/nodes/3`). */
  path: string;
  code: WorkflowWarningCode;
  message: string;
}

/** File nguồn của một bản (để hiện "đã tải lên file nào"). */
export interface WorkflowSource {
  fileName: string | null;
  sha256: string;
  sizeBytes: number;
}

/**
 * Dòng đầu mục của workflow — chỉ của chủ sở hữu (workflow riêng tư, người khác nhận 404).
 * Danh sách `GET /crm/workflows` KHÔNG kèm số nút, số bản đã công bố hay số khách đang theo dõi: đừng dựa vào các số đó ở UI.
 */
export interface CareWorkflow {
  id: string;
  name: string;
  description: string;
  status: WorkflowStatus;
  /** Số hiệu bản đang công bố; 0 khi chưa công bố bản nào (backend trả null). */
  currentVersion: number;
  /** Số hiệu bản lớn nhất đã tải lên. */
  lastVersion: number;
  /** Có bản xem trước chờ công bố. */
  hasPreview: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Bản dữ liệu bất biến sau khi PUBLISHED. Khách gắn với 1 version cụ thể. */
export interface CareWorkflowVersion {
  /** Backend không có id riêng cho bản; mapper ghép `<workflowId>:<version>` để có khóa React ổn định. */
  id: string;
  workflowId: string;
  version: number;
  status: WorkflowVersionStatus;
  startNode: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  warnings: WorkflowWarning[];
  source: WorkflowSource;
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
  /** Tên workflow đang gán (backend trả cùng `agentCare`, kể cả workflow của người khác); thiếu = backend cũ. */
  workflowName?: string | null;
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

/** Cờ khả dụng tính năng tự gửi phía UI — hằng số, bật khi backend hỗ trợ kênh gửi thật (`AGENT_AUTO_CARE_AVAILABLE`). Chế độ hiệu lực thật do backend trả (`effectiveMode`). */
export const AGENT_AUTO_CARE_AVAILABLE = false;
export const isAutoCareAvailable = (): boolean => AGENT_AUTO_CARE_AVAILABLE;

// ---------------------------------------------------------------------------
// Kiểm tra file (backend kiểm; UI chỉ hiển thị)
// ---------------------------------------------------------------------------

export interface ValidationError {
  /** JSON pointer (RFC 6901), rỗng = cả file. */
  path: string;
  message: string;
}

export type WorkflowErrorCode = 'WORKFLOW_FORMAT_UNSUPPORTED' | 'WORKFLOW_VALIDATION_FAILED';

// ---------------------------------------------------------------------------
// Kết quả cho UI (hook useWorkflows / useWorkflow)
// ---------------------------------------------------------------------------

/** Một dòng của danh sách "Workflow của tôi". */
export type WorkflowSummary = CareWorkflow;

/** Bản tóm tắt (không kèm nút/cạnh) để liệt kê bản của 1 workflow. */
export interface WorkflowVersionSummary {
  id: string;
  version: number;
  status: WorkflowVersionStatus;
  nodeCount: number;
  edgeCount: number;
  warningCount: number;
  source: WorkflowSource;
  createdAt: string;
  publishedAt: string | null;
}

/** `GET /crm/workflows/:id` (và kết quả upload/công bố/lưu trữ): thông tin + bản đang công bố + bản xem trước + lịch sử bản. */
export interface WorkflowDetail {
  workflow: CareWorkflow;
  /** Bản đang công bố (đủ nút/cạnh), `null` khi chưa công bố. */
  current: CareWorkflowVersion | null;
  /** Bản xem trước chờ công bố (đủ nút/cạnh kèm cảnh báo), `null` khi không có. */
  preview: CareWorkflowVersion | null;
  /** Mọi bản, mới nhất trước. */
  versions: WorkflowVersionSummary[];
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
  /** Người xem sở hữu workflow -> agent của họ được đi tiếp bước. */
  canAct: boolean;
  /** Lý do khi `canEdit`=false (hiện dưới nút bị khóa). */
  readOnlyReason: string | null;
  /** Các tiến độ đã đóng của khách (mới đóng trước, tối đa 20) — tra cứu "trước đây chạy bản nào, tới nút nào". */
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

/** Một khách bị bỏ qua trong thao tác hàng loạt; `reason` là mã lỗi của backend (`NOT_PRIMARY_ASSIGNEE`, `NO_WORKFLOW`, hoặc mã khác). */
export interface BulkAgentCareSkip {
  customerId: string;
  reason: string;
}

export interface BulkAgentCareReport {
  succeeded: string[];
  skipped: BulkAgentCareSkip[];
}

export type BulkAssignWorkflowReport = BulkAgentCareReport;

// ---------------------------------------------------------------------------
// Dấu vết trong nhật ký và thông báo
// ---------------------------------------------------------------------------

/** Nguồn một dòng nhật ký chăm sóc; `AGENT_NOTICE` = dòng vết do agent ghi khi đi qua một nút workflow (không phải lần liên hệ khách). */
export type CareLogSource = 'MANUAL' | 'IMPORT' | 'SYSTEM' | 'AGENT_NOTICE';

/** Nút workflow mà một dòng nhật ký `AGENT_NOTICE` nói tới (để link sâu tới nút trên sơ đồ). */
export interface CareLogWorkflowRef {
  workflowId: string;
  version: number;
  nodeCode: string;
}

/**
 * Nội dung có cấu trúc của thông báo `WORKFLOW_NOTICE` (`data.workflowNotice` của backend). `scheduledAt` là GIỜ NHẮN KHÁCH và
 * VẮNG khi agent gửi ngay (khác với bản mock của prototype luôn có giờ).
 */
export interface WorkflowNoticeInfo {
  customerName: string;
  nodeCode: string;
  version: number;
  scheduledAt?: string;
  /** Nội dung cần nhắn khách (nút "Sao chép" chép đúng chuỗi này). */
  text: string;
}

/**
 * Nguồn AI của một lịch hẹn (nút MEETING của workflow), do backend trả (`aiSource`, null khi nhân viên tự tạo).
 * Ở Admin vẫn là trường TÙY CHỌN để chịu được backend cũ: có thì hiện nhãn "Tạo bởi AI", không có thì ẩn.
 */
export interface AppointmentAiSource {
  tokenName: string;
  workflowId: string;
  version: number;
  nodeCode: string;
}

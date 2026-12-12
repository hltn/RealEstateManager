/**
 * Hằng số workflow chăm sóc khách (tài liệu 03, mục 3.1 và 3.2).
 * Các số giới hạn và mẫu mã ở đây phải khớp `assets/care-workflow.schema.json`;
 * `workflow-assets.spec.ts` đối chiếu hai nguồn để không lệch nhau.
 */

/** Phiên bản định dạng file workflow hiện hỗ trợ. */
export const WORKFLOW_SCHEMA_VERSION = 1 as const;

/** Giới hạn file. Số nút và số cạnh cũng nằm trong JSON Schema (maxItems). */
export const WORKFLOW_LIMITS = {
  maxNodes: 200,
  maxEdges: 500,
  maxFileBytes: 2 * 1024 * 1024,
} as const;

/** Mã nút `N01`..`N99`, từ 100 nút trở lên là `N001`. Đã cấp thì bất biến giữa các phiên bản. */
export const NODE_CODE_PATTERN = /^N[0-9]{2,3}$/;

/** Mã điều kiện rẽ nhánh `N03#khong`: mã nút nguồn, dấu `#`, tên không dấu viết thường. */
export const CONDITION_CODE_PATTERN = /^N[0-9]{2,3}#[a-z0-9]{1,30}$/;

/** Mã chung (mã mẫu tin): chữ, số, `.`, `_`, `-`, 1 đến 40 ký tự. */
export const WORKFLOW_CODE_PATTERN = /^[A-Za-z0-9._-]{1,40}$/;

/** Khóa không bao giờ được xuất hiện trong file tải lên (chống prototype pollution). */
export const FORBIDDEN_JSON_KEYS: readonly string[] = [
  '__proto__',
  'constructor',
];

/** Số lỗi tối đa trả về, để file hỏng nặng không tạo phản hồi dài vô tận. */
export const MAX_VALIDATION_ERRORS = 100;

export const NODE_KINDS = [
  'TASK',
  'CALL',
  'DECISION',
  'GOAL',
  'END',
  'REST',
  'MEETING',
] as const;
/** Loại nút: việc, cuộc gọi, rẽ nhánh, mục tiêu, kết thúc, nghỉ, gặp trực tiếp. */
export type NodeKind = (typeof NODE_KINDS)[number];

/** Nút kết thúc: tới đây thì workflow xong. */
export const TERMINAL_NODE_KINDS: readonly NodeKind[] = ['END', 'GOAL'];

export enum WorkflowStatus {
  DRAFT = 'DRAFT',
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
}

export enum WorkflowVersionStatus {
  DRAFT = 'DRAFT',
  PUBLISHED = 'PUBLISHED',
}

/** Mã cảnh báo không chặn khi tải file lên. */
export enum WorkflowWarningCode {
  ORPHAN_NODE = 'ORPHAN_NODE',
  NO_TERMINAL_NODE = 'NO_TERMINAL_NODE',
  MEETING_WITHOUT_EXIT = 'MEETING_WITHOUT_EXIT',
}

/** Loại việc đã ghi cho một lần đi qua nút (W5 trở đi dùng). */
export enum WorkflowVisitedKind {
  REMINDER = 'REMINDER',
  CARE_MESSAGE = 'CARE_MESSAGE',
  APPOINTMENT = 'APPOINTMENT',
}

export enum WorkflowVisitedDelivery {
  NOTIFIED = 'NOTIFIED',
  SENT_BY_AGENT = 'SENT_BY_AGENT',
  NONE = 'NONE',
}

export enum WorkflowProgressEndedReason {
  REPLACED = 'REPLACED',
  DISABLED = 'DISABLED',
  PRIMARY_CHANGED = 'PRIMARY_CHANGED',
}

/** NOTIFY chỉ nhắc nhân viên; AUTO để agent tự gửi (cờ khả dụng thuộc W5). */
export enum WorkflowEffectiveMode {
  NOTIFY = 'NOTIFY',
  AUTO = 'AUTO',
}

/** Tên collection Mongo của module. */
export const CARE_WORKFLOWS_COLLECTION = 'care_workflows';
export const CARE_WORKFLOW_VERSIONS_COLLECTION = 'care_workflow_versions';
export const CUSTOMER_WORKFLOW_PROGRESS_COLLECTION =
  'customer_workflow_progress';

/**
 * Mã lỗi nghiệp vụ (`errorCode`) trả về cho client — khớp bảng ở tài liệu 05 mục 5.
 * Frontend dựa vào mã này (không dựa vào `message`) để rẽ nhánh xử lý.
 * Chỉ THÊM mã mới, không đổi/xóa mã đã công bố (tương thích ngược).
 */
export enum ErrorCode {
  // 400
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  INVALID_PHONE = 'INVALID_PHONE',
  PRIMARY_REQUIRED = 'PRIMARY_REQUIRED',
  USER_NOT_ASSIGNABLE = 'USER_NOT_ASSIGNABLE',
  PERSONA_VALUE_INVALID = 'PERSONA_VALUE_INVALID',
  SENSITIVE_FIELD_CONSENT_REQUIRED = 'SENSITIVE_FIELD_CONSENT_REQUIRED',
  INVALID_SORT_FIELD = 'INVALID_SORT_FIELD',
  ATTACHMENT_LIMIT_EXCEEDED = 'ATTACHMENT_LIMIT_EXCEEDED',
  /** Thêm ở v1.0.4 (FR-01): đăng ký Web Push sai (endpoint không https/không thuộc allowlist, khóa sai độ dài). */
  PUSH_SUBSCRIPTION_INVALID = 'PUSH_SUBSCRIPTION_INVALID',
  // 401 / 403
  UNAUTHORIZED = 'UNAUTHORIZED',
  INSUFFICIENT_ROLE = 'INSUFFICIENT_ROLE',
  NATIONAL_ID_FORBIDDEN = 'NATIONAL_ID_FORBIDDEN',
  CARE_TEAM_ACTION_FORBIDDEN = 'CARE_TEAM_ACTION_FORBIDDEN',
  /** Thêm ở MCP: JWT của Agent credential gọi route/method nằm ngoài scope của credential (bảng ở `agent-scope-policy.ts`). */
  AGENT_SCOPE_DENIED = 'AGENT_SCOPE_DENIED',
  /** Thêm ở workflow CSKH (W5): chỉ phụ trách chính của khách được bật/tắt theo dõi và chọn workflow (kể cả Quản trị/Quản lý không được). */
  AGENT_CARE_NOT_PRIMARY = 'AGENT_CARE_NOT_PRIMARY',
  /** Thêm ở workflow CSKH (W6): mã báo cáo hàng loạt cho khách mà người thao tác không phải phụ trách chính (Admin App hiển thị như "bỏ qua"). */
  NOT_PRIMARY_ASSIGNEE = 'NOT_PRIMARY_ASSIGNEE',
  /** Thêm ở workflow CSKH (W6): mã báo cáo hàng loạt khi bật theo dõi cho khách chưa có workflow (hiển thị như "bỏ qua"). */
  NO_WORKFLOW = 'NO_WORKFLOW',
  /** Thêm ở workflow CSKH (W5): token AI không thuộc chủ workflow của khách nên không được ghi bước. */
  AGENT_NOT_WORKFLOW_OWNER = 'AGENT_NOT_WORKFLOW_OWNER',
  // 404
  CUSTOMER_NOT_FOUND = 'CUSTOMER_NOT_FOUND',
  /** Thêm ở token AI theo tài khoản: không có token này của chủ (hoặc token của người khác: cố ý không phân biệt để không dò được). */
  AGENT_CREDENTIAL_NOT_FOUND = 'AGENT_CREDENTIAL_NOT_FOUND',
  RESOURCE_NOT_FOUND = 'RESOURCE_NOT_FOUND',
  /** Thêm ở workflow CSKH (W5): bản workflow đã gắn cho khách không còn (hoặc chưa công bố). */
  WORKFLOW_VERSION_NOT_FOUND = 'WORKFLOW_VERSION_NOT_FOUND',
  /** Thêm ở workflow CSKH: workflow không có hoặc của người khác (cố ý không phân biệt, kể cả với Quản trị). */
  WORKFLOW_NOT_FOUND = 'WORKFLOW_NOT_FOUND',
  // 409
  /** Thêm ở v1.0.5 (FR-11): phụ trách chính bị khóa, không gỡ/đổi được (kể cả Quản trị/Quản lý). */
  PRIMARY_LOCKED = 'PRIMARY_LOCKED',
  /** Thêm ở v1.0.5 (FR-17): mỗi khách tối đa 10 thành viên phụ (MEMBER); vượt thì chặn thêm. */
  CARE_TEAM_LIMIT_EXCEEDED = 'CARE_TEAM_LIMIT_EXCEEDED',
  CUSTOMER_ANONYMIZED = 'CUSTOMER_ANONYMIZED',
  /** Thêm ở v1.0.2 mục D: xóa vĩnh viễn khách chưa bị xóa mềm. */
  CUSTOMER_NOT_DELETED = 'CUSTOMER_NOT_DELETED',
  /** Thêm ở v1.0.2 mục D: khách đang trong quá trình xóa vĩnh viễn nên không khôi phục/ẩn danh hóa/xóa vĩnh viễn song song được. */
  CUSTOMER_PURGE_IN_PROGRESS = 'CUSTOMER_PURGE_IN_PROGRESS',
  /** Thêm ở v1.0.5 (FR-04): xem/gọi số của khách không có SĐT (`phone` null) — không có gì để xem, không ghi `PHONE_VIEWED`. */
  CUSTOMER_PHONE_NOT_SET = 'CUSTOMER_PHONE_NOT_SET',
  /** Thêm ở MCP Giai đoạn 1: AI đã có đủ nhắc đang chờ cho cùng người nhận về cùng một khách; chờ gửi xong mới tạo thêm. */
  AI_REMINDER_LIMIT_EXCEEDED = 'AI_REMINDER_LIMIT_EXCEEDED',
  VERSION_CONFLICT = 'VERSION_CONFLICT',
  IDEMPOTENCY_IN_PROGRESS = 'IDEMPOTENCY_IN_PROGRESS',
  ALREADY_IN_CARE_TEAM = 'ALREADY_IN_CARE_TEAM',
  PROJECT_CODE_DUPLICATED = 'PROJECT_CODE_DUPLICATED',
  /** Thêm ở v1.0.4 (FR-40, Q1): mã dự án là khóa tham chiếu nên bất biến sau khi tạo (chỉ đổi hoa/thường được). */
  PROJECT_CODE_IMMUTABLE = 'PROJECT_CODE_IMMUTABLE',
  PROJECT_IN_USE = 'PROJECT_IN_USE',
  CATALOG_DUPLICATED = 'CATALOG_DUPLICATED',
  CATALOG_IN_USE = 'CATALOG_IN_USE',
  CATALOG_SYSTEM = 'CATALOG_SYSTEM',
  PERSONA_FIELD_TYPE_LOCKED = 'PERSONA_FIELD_TYPE_LOCKED',
  PERSONA_FIELD_SYSTEM = 'PERSONA_FIELD_SYSTEM',
  TEAM_NOT_EMPTY = 'TEAM_NOT_EMPTY',
  LAST_ADMIN_REQUIRED = 'LAST_ADMIN_REQUIRED',
  TEAM_CODE_DUPLICATED = 'TEAM_CODE_DUPLICATED',
  /** Thêm ở MCP bước 1: xoay vòng token của credential đã thu hồi. */
  AGENT_CREDENTIAL_REVOKED = 'AGENT_CREDENTIAL_REVOKED',
  /** Thêm ở token AI theo tài khoản: một tài khoản có tối đa 10 token chưa xóa. */
  AGENT_CREDENTIAL_LIMIT_EXCEEDED = 'AGENT_CREDENTIAL_LIMIT_EXCEEDED',
  /** Thêm ở token AI theo tài khoản: tên token đã có trong cùng chủ (không phân biệt hoa/thường). */
  AGENT_CREDENTIAL_NAME_TAKEN = 'AGENT_CREDENTIAL_NAME_TAKEN',
  /** Thêm ở token AI theo tài khoản: chủ token bị khóa hoặc không có vai trò CRM nên không cấp được token. */
  AGENT_CREDENTIAL_OWNER_INVALID = 'AGENT_CREDENTIAL_OWNER_INVALID',
  IMPORT_NOT_VALIDATED = 'IMPORT_NOT_VALIDATED',
  /** Thêm ở M5: chuyển trạng thái lịch hẹn không hợp lệ (vd sửa lịch đã hoàn thành/hủy, DONE -> CANCELED). */
  APPOINTMENT_STATUS_INVALID = 'APPOINTMENT_STATUS_INVALID',
  /** Thêm ở workflow CSKH: công bố bản không còn là bản xem trước (đã công bố rồi), hoặc workflow đã lưu trữ. */
  WORKFLOW_STATE_INVALID = 'WORKFLOW_STATE_INVALID',
  /** Thêm ở workflow CSKH: chưa có bản nào chờ công bố để công bố. */
  WORKFLOW_NOTHING_TO_PUBLISH = 'WORKFLOW_NOTHING_TO_PUBLISH',
  /** Thêm ở workflow CSKH (W5): bật theo dõi khi khách chưa được gán workflow. */
  WORKFLOW_REQUIRED = 'WORKFLOW_REQUIRED',
  /** Thêm ở workflow CSKH (W5): workflow đã lưu trữ, không gán cho khách mới được. */
  WORKFLOW_ARCHIVED = 'WORKFLOW_ARCHIVED',
  /** Thêm ở workflow CSKH (W5): workflow chưa công bố bản nào, chưa gán cho khách được. */
  WORKFLOW_NOT_PUBLISHED = 'WORKFLOW_NOT_PUBLISHED',
  /** Thêm ở workflow CSKH (W5): khách chưa chạy workflow nào (chưa bật theo dõi hoặc chưa gán). */
  AGENT_CARE_NOT_ENABLED = 'AGENT_CARE_NOT_ENABLED',
  /** Thêm ở workflow CSKH (W7): kiểu gửi của agent không khớp chế độ đang áp dụng (NOTIFY hay AUTO) của khách. */
  AGENT_MODE_MISMATCH = 'AGENT_MODE_MISMATCH',
  /** Thêm ở workflow CSKH (W5): tính năng tự gửi chưa bật ở hệ thống nên agent không được gửi thay nhân viên. */
  AGENT_AUTO_UNAVAILABLE = 'AGENT_AUTO_UNAVAILABLE',
  /** Thêm ở workflow CSKH (W7): nút đích không nằm trong các bước kế tiếp từ nút hiện tại. */
  WORKFLOW_STEP_INVALID = 'WORKFLOW_STEP_INVALID',
  /** Thêm ở workflow CSKH (W7): đã ghi một bước cùng loại cho cùng nút của khách (chống ghi trùng khi agent gửi lại). */
  WORKFLOW_STEP_DUPLICATED = 'WORKFLOW_STEP_DUPLICATED',
  // 413 / 415 / 422
  FILE_TOO_LARGE = 'FILE_TOO_LARGE',
  /** Thêm ở workflow CSKH: file tải lên không phải JSON (HTML, Word, JSON hỏng); kèm gợi ý chuyển đổi. */
  WORKFLOW_FORMAT_UNSUPPORTED = 'WORKFLOW_FORMAT_UNSUPPORTED',
  /** Thêm ở workflow CSKH: là JSON nhưng sai định dạng; `details.errors` là danh sách lỗi theo JSON pointer. */
  WORKFLOW_VALIDATION_FAILED = 'WORKFLOW_VALIDATION_FAILED',
  IMPORT_FILE_TYPE_INVALID = 'IMPORT_FILE_TYPE_INVALID',
  ATTACHMENT_TYPE_INVALID = 'ATTACHMENT_TYPE_INVALID',
  // 429
  RATE_LIMITED = 'RATE_LIMITED',
  // 500 / 503
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
}

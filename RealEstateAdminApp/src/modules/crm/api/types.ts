/**
 * Kiểu request/response (view-type) của lớp truy cập dữ liệu CRM — bám tài liệu 05 (§1.2–1.6).
 * UI chỉ làm việc với các kiểu này; mapper ở `api/http/*` đổi response thô của backend sang các kiểu này.
 */
import type { CustomerFilters } from '@crm/types/app';
import type { AppointmentAiSource, CareLogSource, CareLogWorkflowRef, CustomerAgentCare } from '@crm/workflows/types';
import type {
  AppointmentStatus,
  AppointmentType,
  CareTeamRole,
  ContactChannel,
  CreatedVia,
  CriterionKey,
  DailyTaskGroup,
  DailyTaskKind,
  FieldChange,
  GalleryImage,
  NextAction,
  PersonaFieldType,
  PersonaGroupCode,
  PersonaSource,
  PersonaValue,
  Ref,
  StatusRef,
  UserRef,
} from '@crm/types/crm';
import type { PaginationMeta } from '../../../types/pagination';

export type { PaginationMeta };

export interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

/** Lỗi theo `GlobalExceptionFilter` mở rộng (05 §1.3). */
export interface ApiError {
  statusCode: number;
  errorCode: string;
  message: string;
  details?: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

// ---------------------------------------------------------------------------
// Khách hàng (05 §2.3)
// ---------------------------------------------------------------------------

export type CustomerSortField =
  | 'lastUpdatedAt'
  | 'fullName'
  | 'progress'
  | 'createdAt'
  | 'nextAppointmentAt'
  | 'lastCareLogAt'
  | 'personaCompleteness';

/** `sort` của 05 §1.4: tiền tố `-` = giảm dần. */
export type CustomerSort = CustomerSortField | `-${CustomerSortField}`;

export interface CustomerListQuery extends Partial<CustomerFilters> {
  page?: number;
  limit?: number;
  sort?: CustomerSort;
  /** Chỉ lấy các khách này (xuất CSV các dòng đã chọn). */
  customerIds?: string[];
}

export interface CustomerListItem {
  id: string;
  fullName: string;
  /** SĐT đã che ("0912 345 •••"); null = khách chưa có SĐT. Số đầy đủ CHỈ lấy qua `createPhoneView` (kiểm phạm vi + ghi log PHONE_VIEWED). */
  phoneMasked: string | null;
  /** Mã khách "KH-000123" cho mọi vai trò; null = chưa được cấp (khoảng trống ngắn sau deploy). */
  customerCode: string | null;
  /** MÃ lựa chọn trường chân dung "Mục đích mua" (`purchase_purposes`, vd `LIVING`); rỗng khi chưa có. UI dịch mã sang nhãn. */
  purchasePurposes: string[];
  status: StatusRef;
  source: Ref | null;
  projects: Ref[];
  area: Ref | null;
  tags: Ref[];
  progress: number;
  criteriaDone: Record<CriterionKey, boolean>;
  /** `isLocked` = tài khoản người chăm sóc chính bị khóa (hiện nhãn "đã khóa" cho Quản trị/Quản lý). */
  primaryAssignee: UserRef | null;
  careTeamSize: number;
  nextAppointmentAt: string | null;
  lastCareLogAt: string | null;
  lastUpdatedAt: string;
  /** Chỉ có ở chi tiết; danh sách của backend không trả `createdAt`. */
  createdAt?: string;
  personaCompleteness: number;
  /** Theo dõi bằng workflow (bản tóm tắt cho cột/lọc; chi tiết ở `useCustomerWorkflow`). Chỉ có `workflowId`, không có tên workflow. */
  agentCare: CustomerAgentCare;
}

export interface CriterionView {
  isDone: boolean;
  description: string;
  updatedAt: string | null;
  updatedBy: UserRef | null;
}

export interface CareTeamMemberView {
  user: UserRef & { fullName: string; jobTitle: string; avatarUrl?: string };
  role: CareTeamRole;
  addedAt: string;
  addedBy: UserRef;
}

export interface CustomerPermissions {
  canEdit: boolean;
  /** Mời/gỡ thành viên: Quản trị, người tạo khách, Manager nhóm chủ (FR-31; cờ do backend trả, không suy từ vai trò). */
  canManageCareTeam: boolean;
  /** Đặt người chăm sóc chính MỘT LẦN cho khách `careTeam` rỗng: Quản trị/Quản lý (v1.0.5, PRIMARY sau đó bị khóa, không đổi/gỡ được). */
  canSetInitialPrimary: boolean;
  /** Xóa khách: Quản trị hoặc người tạo, mọi tình trạng (FR-31; cờ do backend trả). */
  canDelete: boolean;
  /** Xem CCCD đầy đủ: Quản trị, người tạo khách, Manager nhóm chủ (FR-31; cờ do backend trả). */
  canRevealNationalId: boolean;
}

/** Người nhóm chủ khách / người tạo khách (FR-30): đủ để chọn làm người thực hiện lịch hẹn. */
export interface OwnerRef {
  userId: string;
  fullName: string;
  role: string;
}

export interface CustomerDetail extends CustomerListItem {
  /** Chuỗi rỗng khi chưa có email. */
  email: string;
  createdAt: string;
  criteria: Record<CriterionKey, CriterionView>;
  careTeam: CareTeamMemberView[];
  nationalIdMasked: string | null;
  hasNationalId: boolean;
  lastUpdatedBy: UserRef;
  createdBy: UserRef;
  createdVia: CreatedVia;
  /** Manager ACTIVE của nhóm chủ (nhóm của người tạo khách), chưa ở `careTeam` (FR-30). */
  ownerManagers: OwnerRef[];
  /** Người tạo khách ACTIVE, có vai trò CRM, chưa ở `careTeam`/`ownerManagers`; null = không có (FR-30). */
  creator: OwnerRef | null;
  /** Gợi ý bước tiếp theo THẬT (từ nhật ký); rỗng = giao diện ẩn khối gợi ý. */
  nextActionSuggestions: string[];
  permissions: CustomerPermissions;
  version: number;
}

export interface ListCounts {
  NOT_CONTACTED: number;
  INTERESTED: number;
  NET: number;
  DROPPED: number;
  ALL: number;
  byStatus: { statusId: string; count: number }[];
}

/**
 * Tạo khách (v1.0.5): chỉ `fullName` bắt buộc; `phone` null/vắng = chưa có SĐT. KHÔNG có `careTeam`: backend tự đặt người tạo làm
 * PRIMARY (mọi vai trò, kể cả Quản trị) và từ chối trường lạ bằng 400.
 */
export interface CreateCustomerInput {
  fullName: string;
  phone?: string | null;
  email?: string;
  statusId?: string;
  sourceId?: string | null;
  interestedProjectIds?: string[];
  areaId?: string | null;
  tagIds?: string[];
  nationalId?: string;
  criteria?: CriteriaPatch;
}

export interface UpdateCustomerInput {
  version: number;
  fullName?: string;
  /** `null` (hoặc rỗng) = xóa SĐT; bỏ trống = không đổi. */
  phone?: string | null;
  email?: string;
  sourceId?: string | null;
  interestedProjectIds?: string[];
  areaId?: string | null;
  tagIds?: string[];
}

export interface UpdateStatusResult {
  status: StatusRef;
  previousStatusId: string;
  version: number;
  lastUpdatedAt: string;
}

/** Kết quả `PATCH /crm/customers/:id/criteria` (PT-023): `autoStatusChange` chỉ có khi tình trạng vừa TỰ đổi theo tiến độ; khi đó `version` là version SAU CÙNG. */
export interface UpdateCriteriaResult {
  progress: number;
  version: number;
  lastUpdatedAt: string;
  autoStatusChange?: { from: StatusRef | null; to: StatusRef };
}

/** Thao tác hàng loạt (`POST /crm/customer-bulk-operations`, 05 §2.3). ASSIGN chỉ thêm MEMBER (backend 400 nếu gửi `primaryUserId`). */
export type BulkOperation =
  | { type: 'CHANGE_STATUS'; customerIds: string[]; statusId: string }
  | { type: 'ADD_TAGS'; customerIds: string[]; tagIds: string[] }
  | { type: 'REMOVE_TAGS'; customerIds: string[]; tagIds: string[] }
  | { type: 'ASSIGN'; customerIds: string[]; memberIds: string[] }
  /** Xóa mềm khách (Quản trị hoặc người tạo, mọi tình trạng - FR-31); một lý do chung (bắt buộc, ≤ 500 ký tự), tối đa 200 khách. */
  | { type: 'DELETE'; customerIds: string[]; reason: string }
  /** Gán workflow CỦA TÔI (đã công bố) và bật theo dõi; khách không do tôi phụ trách chính vào `failed[]` (`NOT_PRIMARY_ASSIGNEE`). */
  | { type: 'ASSIGN_WORKFLOW'; customerIds: string[]; workflowId: string }
  /** Bật/tắt theo dõi; bật cho khách chưa có workflow -> `failed[]` với `NO_WORKFLOW`. */
  | { type: 'SET_AGENT_CARE'; customerIds: string[]; enabled: boolean };

/** Khách ĐÃ XÓA MỀM trong `GET /crm/deleted-customers` (chỉ Quản trị): `deleteReason` null khi đã ẩn danh hóa. */
export interface DeletedCustomerItem extends CustomerListItem {
  deletedAt: string;
  deletedBy: UserRef | null;
  anonymizedAt: string | null;
  deleteReason: string | null;
  /** Đang/đã dở dang xóa vĩnh viễn (lỗi kho tệp): KHÔNG khôi phục được nữa, chỉ bấm Xóa vĩnh viễn lại để hoàn tất. */
  purgeInProgress: boolean;
}

/** Kết quả `DELETE /crm/deleted-customers/:id`: số dữ liệu con đã xóa vĩnh viễn. */
export interface PurgeResult {
  customerId: string;
  purged: { careLogs: number; attachments: number; files: number; appointments: number; careTeamRequests: number; reminders: number; notifications: number; auditLogs: number };
}

export interface DeletedCustomerQuery {
  page?: number;
  limit?: number;
  q?: string;
}

export type CriteriaPatch = Partial<Record<CriterionKey, { isDone?: boolean; description?: string }>>;

// ---------------------------------------------------------------------------
// Chân dung (05 §2.7)
// ---------------------------------------------------------------------------

export interface PersonaFieldValueView {
  fieldKey: string;
  label: string;
  groupCode: PersonaGroupCode;
  type: PersonaFieldType;
  value: PersonaValue | null;
  source: PersonaSource | null;
  updatedAt: string | null;
  updatedBy: UserRef | null;
}

export interface CustomerPersonaView {
  groups: { code: PersonaGroupCode; label: string; fields: PersonaFieldValueView[] }[];
  completeness: number;
  missingSuggestions: { fieldKey: string; label: string; groupCode: PersonaGroupCode }[];
  /** Giá trị thô (để dựng form sửa; `updatedBy` là id người sửa). */
  values: PersonaValue[];
  /** Version hồ sơ để gửi kèm PATCH (khóa lạc quan). */
  version: number;
}

export interface PersonaValueInput {
  fieldKey: string;
  /** null = xoá giá trị. */
  value: Omit<PersonaValue, 'fieldKey' | 'source' | 'updatedBy' | 'updatedAt'> | null;
  source: Exclude<PersonaSource, 'IMPORTED'>;
}

// ---------------------------------------------------------------------------
// Nhật ký, lịch hẹn, việc hôm nay (05 §2.6, §2.9)
// ---------------------------------------------------------------------------

export interface CareLogView {
  id: string;
  customerId: string;
  author: UserRef;
  /** Tác giả đúng là phụ trách chính HIỆN TẠI của khách -> hiện dấu "Chính". */
  isPrimaryAuthor: boolean;
  occurredAt: string;
  content: string;
  contactChannel: ContactChannel;
  contactResult: Ref | null;
  nextAction: NextAction | null;
  source: CareLogSource;
  /** Chỉ có ở nhật ký `AGENT_NOTICE`: nút workflow dòng này nói tới (link sâu tới sơ đồ). */
  workflowRef: CareLogWorkflowRef | null;
  /** Ảnh đính kèm: `src` là URL có chữ ký (hết hạn 15 phút), không phải dữ liệu nhúng. */
  images: GalleryImage[];
  attachmentIds: string[];
  editedAt: string | null;
  /** Người gọi còn quyền sửa/xóa (tác giả, Quản trị, Quản lý trong phạm vi; BE tính, FE không kiểm giờ). */
  canEdit: boolean;
}

export interface CreateCareLogInput {
  content: string;
  contactChannel: ContactChannel;
  occurredAt?: string;
  contactResultId?: string | null;
  nextAction?: {
    suggestion?: string;
    dueAt?: string | null;
    /** Tạo kèm lịch hẹn tại `dueAt` (bắt buộc có `dueAt`). */
    appointment?: { type: AppointmentType; location?: string; remindBeforeMinutes?: number[]; /** Dự án của lịch (không bắt buộc; dự án phải còn hoạt động). */ projectId?: string | null };
  };
  /** Id ảnh đã tải lên (`POST care-log-attachments`), tối đa 5. */
  attachmentIds?: string[];
}

export interface AppointmentView {
  id: string;
  /** `phoneMasked` ("0912 ••• 678") do backend trả; null = khách chưa có SĐT (ẩn dòng SĐT). `projects` không có trong response lịch hẹn. */
  customer: { id: string; fullName: string; phoneMasked: string | null; status: StatusRef; projects?: Ref[] };
  type: AppointmentType;
  title: string;
  startAt: string;
  endAt: string | null;
  location: string;
  note: string;
  /** Dự án gắn với lịch (vd dự án khách đi xem); null = lịch không gắn dự án (kể cả lịch cũ). */
  project: Ref | null;
  /** Người thực hiện đầu tiên (deprecated, chỉ cho nơi cần một tên); hiển thị đủ dùng `assignees`. */
  assignee: UserRef;
  /** Mọi người thực hiện theo thứ tự chọn (FR-30). */
  assignees: UserRef[];
  remindBeforeMinutes: number[];
  status: AppointmentStatus;
  completedAt: string | null;
  outcome: string | null;
  createdBy: UserRef;
  /** Có khi lịch do AI tạo ở bước hẹn gặp của workflow (nhãn "Tạo bởi AI"). Backend chưa trả trường này nên hiện chưa bao giờ có; thiếu/null = nhân viên tự tạo. */
  aiSource?: AppointmentAiSource | null;
  /** Khóa lạc quan, gửi kèm khi sửa/đổi trạng thái. */
  version: number;
  /** Người gọi được sửa/đổi trạng thái lịch này: người tạo lịch hoặc Quản trị (FR-32; cờ do backend trả, không suy từ vai trò). */
  canEdit: boolean;
  /** Người gọi được xóa lịch này: cùng luật với `canEdit` (FR-32). */
  canDelete: boolean;
}

export interface AppointmentListQuery {
  /** Khoá ngày VN "YYYY-MM-DD" (bao gồm). */
  from?: string;
  to?: string;
  customerId?: string;
  /** Lọc theo dự án của lịch (dự án không tồn tại/ngừng hoạt động: backend trả 400). */
  projectId?: string;
  status?: AppointmentStatus;
  /** Giới hạn tối đa 100/trang; hook tự gom trang cho cửa sổ ≤ 62 ngày. */
  assigneeIds?: string[];
  types?: AppointmentType[];
}

export interface CreateAppointmentInput {
  customerId: string;
  type: AppointmentType;
  startAt: string;
  title?: string;
  location?: string;
  note?: string;
  /** 1..20 người thực hiện (FR-30); bỏ trống = backend mặc định theo người tạo lịch. */
  assigneeIds?: string[];
  endAt?: string;
  remindBeforeMinutes?: number[];
  /** Dự án của lịch: id = gắn, null = không gắn; bỏ trống = không gửi. */
  projectId?: string | null;
}

export interface DailyTask {
  id: string;
  kind: DailyTaskKind;
  dueAt: string;
  group: DailyTaskGroup;
  /** `projects` = dự án khách quan tâm (mọi loại việc). */
  customer: { id: string; fullName: string; phoneMasked: string | null; status: StatusRef; projects: Ref[] };
  /** Dự án của lịch hẹn: chỉ có khi việc là APPOINTMENT và lịch có dự án; ngược lại null. */
  project: Ref | null;
  title: string;
  lastCareLog: { occurredAt: string; excerpt: string } | null;
  suggestion: string;
  appointmentId?: string;
  careLogId?: string;
  assignee: UserRef | null;
  /** Mọi người thực hiện (FR-30; lịch hẹn nhiều người, việc nguồn khác 0..1 người). */
  assignees: UserRef[];
  /** Chỉ việc kiểu APPOINTMENT: người gọi được sửa/đổi trạng thái lịch (FR-32). Vắng = việc không phải lịch hẹn. */
  canEdit?: boolean;
  /** Chỉ việc kiểu APPOINTMENT: người gọi được xóa lịch (FR-32). */
  canDelete?: boolean;
  /** Người dùng hiện tại là phụ trách chính của khách. */
  isPrimary: boolean;
}

export type DailyTaskScope = 'mine' | 'team';

export interface DailyTaskQuery {
  scope?: DailyTaskScope;
  /** Từ khoá tìm; lọc phía giao diện trên các việc đã tải (API không có tham số tìm). */
  q?: string;
}

// ---------------------------------------------------------------------------
// Lịch sử, CCCD, nhóm chăm sóc (05 §2.4, §2.5, §2.11)
// ---------------------------------------------------------------------------

export interface HistoryEntry {
  id: string;
  /** Mã hành động của audit (vd `STATUS_CHANGED`); mã lạ hiển thị nguyên văn. */
  action: string;
  actor: UserRef;
  actorRole: string;
  changes: FieldChange[];
  reason?: string;
  source: string;
  /** Tên token AI đã làm thao tác này; có giá trị = hiện "qua AI: tên token". Vắng khi người dùng tự làm. */
  agentCredentialName?: string;
  createdAt: string;
}

export interface NationalIdViewEntry {
  viewer: UserRef;
  viewedAt: string;
  purpose: string | null;
}

/** Người có thể được mời vào nhóm chăm sóc (`GET /crm/care-team-invitees`): chỉ tên + tên nhóm, không email/SĐT/vai trò/id nhóm (FR-14). */
export interface CareTeamInvitee {
  id: string;
  displayName: string;
  teamNames: string[];
}

/** Tham số `GET /crm/care-team-invitees`: có `customerId` = mời vào khách đó; bỏ trống = thao tác hàng loạt (chỉ Quản trị/Quản lý). */
export interface CareTeamInviteeQuery {
  customerId?: string;
  q?: string;
  page?: number;
  limit?: number;
}

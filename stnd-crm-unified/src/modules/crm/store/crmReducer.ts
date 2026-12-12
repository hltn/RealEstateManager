/**
 * Reducer thuần của store CRM (mô phỏng phía máy chủ cho prototype).
 * - Không side effect: id, thời điểm, người thực hiện đi kèm action (`MutationMeta`) -> test được tuyệt đối.
 * - Mọi cập nhật hồ sơ khách đi qua `applyCustomerUpdate`: tự ghi `lastUpdatedAt/By` (C7), tăng `version`,
 *   tính lại trường phi chuẩn hoá (primaryAssigneeId, searchText, occasions, personaCompleteness) và ghi `changeLogs` (X4).
 * - Bất biến được chặn ngay ở reducer (giống ràng buộc DB): SĐT duy nhất (QT4), nhóm chăm sóc đúng 1 PRIMARY (QT7).
 */
import { PERSONA_FIELDS } from '@crm/data/personaFields';
import { getAppointmentAssigneeIds } from '@crm/lib/appointmentAssignees';
import { diffCustomer } from '@crm/lib/changeTracking';
import {
  buildSearchText,
  computeOccasions,
  computePersonaCompleteness,
  findNonAssignableUserIds,
  getPrimaryUserId,
  isCareTeamValid,
} from '@crm/lib/customerRules';
import { isContactLog } from '@crm/lib/careLogs';
import { normalizePhone } from '@crm/lib/phone';
import type { ActiveModal, CustomerFilters } from '@crm/types/app';
import type {
  AdminUser,
  Appointment,
  AppointmentStatus,
  Area,
  AuditLog,
  CareLog,
  CareTeamRequest,
  CatalogItem,
  ChangeAction,
  ChangeLog,
  ContactResult,
  CrmCatalogs,
  CrmSettings,
  CrmUser,
  Customer,
  CustomerStatusItem,
  FieldChange,
  NationalIdView,
  Project,
  StoredNotification,
  Tag,
  Team,
} from '@crm/types/crm';
import {
  DEFAULT_AGENT_CARE,
  type CareWorkflow,
  type CareWorkflowVersion,
  type CustomerAgentCare,
  type CustomerWorkflowProgress,
  type ProgressEndedReason,
  type VisitedEntry,
} from '@crm/workflows/types';

/** Phần dữ liệu nghiệp vụ được lưu localStorage (mô phỏng database). */
export interface CrmDataState {
  /** [Prototype] Tài khoản mẫu đủ `roles[]` + `teamIds[]` (nguồn chung với `/users` của mock adapter). */
  users: AdminUser[];
  teams: Team[];
  catalogs: CrmCatalogs;
  settings: CrmSettings;
  customers: Customer[];
  careLogs: CareLog[];
  appointments: Appointment[];
  changeLogs: ChangeLog[];
  nationalIdViews: NationalIdView[];
  careTeamRequests: CareTeamRequest[];
  /** Nhật ký thao tác không thuộc riêng 1 khách: dự án, xuất danh sách (04 §3.7). Mới nhất trước. */
  auditLogs: AuditLog[];
  /** [Prototype] Hộp thông báo trong app (backend `notifications` của TỪNG người; ở đây lọc theo `userId` khi đọc). */
  notifications: StoredNotification[];
  /** [Prototype] Workflow chăm sóc (riêng từng chủ, `ownerId`). Mỗi workflow có nhiều bản ở `workflowVersions`. */
  workflows: CareWorkflow[];
  workflowVersions: CareWorkflowVersion[];
  /** [Prototype] Tiến độ chạy workflow của từng khách. Mỗi khách tối đa MỘT dòng đang chạy (`endedAt` = null); dòng đã đóng giữ để tra cứu. */
  workflowProgress: CustomerWorkflowProgress[];
}

export interface CrmSession {
  /** Người dùng đang đăng nhập (mock). */
  currentUserId: string;
}

export interface CrmState extends CrmDataState {
  session: CrmSession;
  filters: CustomerFilters;
  /**
   * Khách đang chọn. Trên route `/crm/customers/:customerId/*`, CrmProvider ghi đè giá trị này bằng id trong URL.
   */
  selectedCustomerId: string | null;
  activeModal: ActiveModal | null;
}

/** Ai làm, lúc nào, id bản ghi nhật ký thay đổi — do lớp API sinh. */
export interface MutationMeta {
  actorId: string;
  now: string;
  changeLogId: string;
  source?: ChangeLog['source'];
  reason?: string;
}

export type CustomerPatch = Partial<
  Omit<Customer, 'id' | 'lastUpdatedAt' | 'lastUpdatedBy' | 'version' | 'searchText' | 'primaryAssigneeId' | 'occasions' | 'personaCompleteness'>
>;

export type CatalogKind = 'statuses' | 'leadSources' | 'areas' | 'projects' | 'tags' | 'contactResults';

type CatalogItemOf<K extends CatalogKind> = CrmCatalogs[K][number];

export type CrmAction =
  | { type: 'session/setUser'; userId: string }
  | { type: 'customers/select'; customerId: string }
  | { type: 'customers/create'; customer: Customer; meta: MutationMeta; action?: ChangeAction }
  | { type: 'customers/update'; customerId: string; patch: CustomerPatch; action: ChangeAction; meta: MutationMeta }
  | { type: 'careLogs/add'; careLog: CareLog; meta: MutationMeta }
  /** [Prototype] Lưu workflow (+ 1 bản). Thêm mới hoặc ghi đè theo `id`; bản nháp được upload lại thì ghi đè đúng id bản nháp. */
  | { type: 'workflows/save'; workflow: CareWorkflow; version?: CareWorkflowVersion }
  /** [Prototype] Đóng mọi tiến độ đang chạy của khách (kèm lý do) rồi mở tiến độ mới nếu có (`open`). */
  | { type: 'workflowProgress/restart'; customerId: string; reason: ProgressEndedReason; at: string; open: CustomerWorkflowProgress | null }
  /**
   * [Prototype] Đổi cấu hình theo dõi workflow của khách (`customer.agentCare`) KÈM đóng/mở tiến độ trong cùng một lần ghi.
   * Không đi qua `customers/update` vì cấu hình này không nằm trong hồ sơ (không đổi `version`, không vào lịch sử thay đổi): nếu đi qua đó thì
   * mỗi lần bật/tắt theo dõi sẽ làm form hồ sơ đang mở của người khác bị `VERSION_CONFLICT`, và diff không thấy thay đổi nên bị bỏ qua.
   */
  | {
      type: 'agentCare/set';
      customerId: string;
      agentCare: CustomerAgentCare;
      progress?: { reason: ProgressEndedReason; at: string; open: CustomerWorkflowProgress | null };
    }
  /** [Prototype] Ghi 1 lần đi qua nút: đổi `currentNode` và thêm vào `visited` của tiến độ. */
  | { type: 'workflowProgress/advance'; progressId: string; currentNode: string; entry: VisitedEntry }
  | { type: 'followUps/complete'; careLogId: string; meta: MutationMeta }
  | { type: 'appointments/add'; appointment: Appointment; meta: MutationMeta }
  | { type: 'appointments/setStatus'; appointmentId: string; status: AppointmentStatus; outcome?: string | null; meta: MutationMeta }
  /** [Prototype] Dời giờ lịch đang chờ (backend `PATCH /crm/appointments/:id`). */
  | { type: 'appointments/update'; appointmentId: string; patch: { startAt?: string; endAt?: string | null }; meta: MutationMeta }
  | { type: 'appointments/delete'; appointmentId: string; meta: MutationMeta }
  /** [Prototype] Xóa mềm / khôi phục / xóa vĩnh viễn khách (Sửa đổi D). */
  | { type: 'customers/softDelete'; customerId: string; reason: string; meta: MutationMeta }
  | { type: 'customers/restore'; customerId: string; meta: MutationMeta }
  | { type: 'customers/purge'; customerId: string }
  | { type: 'careLogs/update'; careLogId: string; patch: Partial<Pick<CareLog, 'content' | 'contactChannel' | 'contactResultId' | 'occurredAt'>>; meta: MutationMeta }
  | { type: 'careLogs/delete'; careLogId: string; meta: MutationMeta }
  | { type: 'teams/upsert'; team: Team }
  | { type: 'teams/remove'; teamId: string }
  | { type: 'notifications/add'; item: StoredNotification }
  | { type: 'notifications/markRead'; id: string; userId: string; isRead: boolean }
  | { type: 'notifications/markAllRead'; userId: string }
  | { type: 'nationalIds/viewed'; view: NationalIdView; meta: MutationMeta }
  | { type: 'phones/viewed'; customerId: string; meta: MutationMeta }
  | { type: 'catalogs/upsert'; kind: CatalogKind; item: CatalogItemOf<CatalogKind> }
  | { type: 'auditLogs/add'; log: AuditLog }
  | { type: 'users/upsert'; user: AdminUser }
  | { type: 'settings/update'; changes: Partial<CrmSettings> }
  | { type: 'filters/set'; changes: Partial<CustomerFilters> }
  | { type: 'filters/reset' }
  | { type: 'modal/open'; modal: ActiveModal }
  | { type: 'modal/close' };

/** Giới hạn log trong localStorage (PROTOTYPE: backend dùng collection riêng + TTL/lưu trữ): giữ mục mới nhất. */
export const MAX_AUDIT_LOGS = 1000;
export const MAX_PHONE_VIEW_LOGS = 1000;

export const DEFAULT_FILTERS: CustomerFilters = {
  q: '',
  listGroup: 'ALL',
  statusIds: [],
  sourceIds: [],
  projectIds: [],
  areaIds: [],
  assigneeIds: [],
  primaryAssigneeIds: [],
  progress: [],
  updatedFrom: '',
  updatedTo: '',
  occupation: '',
  tagIds: [],
};

export const createInitialState = (data: CrmDataState, session: CrmSession): CrmState => ({
  ...data,
  session,
  filters: DEFAULT_FILTERS,
  selectedCustomerId: null,
  activeModal: null,
});

// ---------------------------------------------------------------------------
// Tiện ích nội bộ
// ---------------------------------------------------------------------------

const findUser = (state: CrmDataState, userId: string): CrmUser | undefined => state.users.find((user) => user.id === userId);

/** Trường phi chuẩn hoá luôn tính lại từ dữ liệu gốc (không bao giờ nhận từ client). */
const withDerivedFields = (customer: Customer): Customer => ({
  ...customer,
  primaryAssigneeId: getPrimaryUserId(customer.careTeam),
  searchText: buildSearchText(customer),
  occasions: computeOccasions(customer.persona, PERSONA_FIELDS),
  personaCompleteness: computePersonaCompleteness(customer.persona, PERSONA_FIELDS),
});

const createChangeLog = (
  state: CrmDataState,
  customerId: string,
  action: ChangeAction,
  changes: FieldChange[],
  meta: MutationMeta,
): ChangeLog => {
  const actor = findUser(state, meta.actorId);
  return {
    id: meta.changeLogId,
    customerId,
    action,
    actorId: meta.actorId,
    actorName: actor?.displayName ?? 'Hệ thống',
    actorRole: actor?.role ?? 'ADMIN',
    changes,
    reason: meta.reason,
    source: meta.source ?? 'WEB',
    createdAt: meta.now,
  };
};

/** Lịch hẹn sắp tới gần nhất (SCHEDULED, chưa qua) của khách — cột "HẸN" (04 §3.2 `nextAppointmentAt`). */
const getNextAppointmentAt = (appointments: readonly Appointment[], customerId: string, now: string): string | null =>
  appointments
    .filter((appointment) => appointment.customerId === customerId && appointment.status === 'SCHEDULED' && appointment.startAt >= now)
    .map((appointment) => appointment.startAt)
    .sort()[0] ?? null;

/** Mốc nhật ký mới nhất của khách (null nếu không còn nhật ký) — `lastCareLogAt` phi chuẩn hoá. Nhật ký `AGENT_NOTICE` không tính (không phải lần liên hệ). */
const getLastCareLogAt = (careLogs: readonly CareLog[], customerId: string): string | null =>
  careLogs
    .filter((log) => log.customerId === customerId && isContactLog(log))
    .map((log) => log.occurredAt)
    .sort()
    .at(-1) ?? null;

/**
 * Người chăm chính đổi thì workflow (của người cũ) hết hiệu lực với khách (spec 03 §3.3): tắt theo dõi, tắt tự gửi, bỏ gắn workflow
 * và đóng tiến độ đang chạy với lý do `PRIMARY_CHANGED`. Người mới tự gán workflow của mình. Trả null nếu khách chưa có gì để reset.
 * Làm CHUNG với việc đổi nhóm chăm sóc (cùng một lần ghi) để không có lúc workflow của người cũ vẫn chạy cho người mới.
 */
const resetAgentCareForPrimaryChange = (state: CrmDataState, before: Customer, now: string): { agentCare: CustomerAgentCare; progress: CustomerWorkflowProgress[]; change: FieldChange } | null => {
  const hasRunning = state.workflowProgress.some((item) => item.customerId === before.id && item.endedAt === null);
  const care = before.agentCare;
  if (!hasRunning && !care.enabled && !care.autoSend && care.workflowId === null) return null;
  return {
    agentCare: { ...DEFAULT_AGENT_CARE },
    progress: state.workflowProgress.map((item) => (item.customerId === before.id && item.endedAt === null ? { ...item, endedAt: now, endedReason: 'PRIMARY_CHANGED' as const } : item)),
    change: { field: 'Chăm sóc theo workflow', from: care.enabled ? 'Đang theo dõi' : 'Đã gắn workflow', to: 'Tắt (đổi người chăm chính)' },
  };
};

interface WorkHandover {
  appointments: Appointment[];
  careLogs: CareLog[];
  changes: FieldChange[];
}

/** Việc của người vừa bị gỡ khỏi nhóm -> PRIMARY mới của khách. Không có người bị gỡ/không có PRIMARY -> null. */
const reassignWorkOfRemovedMembers = (state: CrmDataState, before: Customer, after: Customer): WorkHandover | null => {
  const removedIds = before.careTeam.map((member) => member.userId).filter((userId) => !after.careTeam.some((member) => member.userId === userId));
  const primaryId = getPrimaryUserId(after.careTeam);
  if (removedIds.length === 0 || !primaryId) return null;
  const nameOf = (userId: string) => findUser(state, userId)?.displayName ?? userId;
  const changes: FieldChange[] = [];
  const appointments = state.appointments.map((appointment) => {
    if (appointment.customerId !== before.id || appointment.status !== 'SCHEDULED') return appointment;
    const currentIds = getAppointmentAssigneeIds(appointment);
    const removedAssigneeIds = currentIds.filter((userId) => removedIds.includes(userId));
    if (removedAssigneeIds.length === 0) return appointment;
    changes.push({ field: `Lịch hẹn "${appointment.title}" chuyển người thực hiện`, from: removedAssigneeIds.map(nameOf).join(', '), to: nameOf(primaryId) });
    // Người bị gỡ được thay bằng PRIMARY tại đúng vị trí; người còn lại giữ nguyên, bỏ trùng.
    const assigneeIds = [...new Set(currentIds.map((userId) => (removedIds.includes(userId) ? primaryId : userId)))];
    return { ...appointment, assigneeId: assigneeIds[0], assigneeIds };
  });
  const careLogs = state.careLogs.map((log) => {
    const next = log.nextAction;
    if (log.customerId !== before.id || !next?.dueAt || next.completedAt || next.appointmentId) return log;
    const ownerId = next.assigneeId ?? (log.source === 'SYSTEM' ? getPrimaryUserId(before.careTeam) : log.authorId);
    if (!ownerId || !removedIds.includes(ownerId)) return log;
    changes.push({ field: `Bước tiếp theo "${next.suggestion || 'Chăm sóc tiếp theo'}" chuyển người phụ trách`, from: nameOf(ownerId), to: nameOf(primaryId) });
    return { ...log, nextAction: { ...next, assigneeId: primaryId } };
  });
  return changes.length === 0 ? null : { appointments, careLogs, changes };
};

/**
 * Cập nhật 1 khách theo chuẩn backend: kiểm bất biến -> áp patch -> tính lại phi chuẩn hoá -> diff -> ghi changeLog.
 * Không có thay đổi thực sự -> giữ nguyên state (không tăng version, không ghi log rỗng).
 */
const applyCustomerUpdate = (
  state: CrmState,
  customerId: string,
  patch: CustomerPatch,
  action: ChangeAction,
  meta: MutationMeta,
  extraChanges: FieldChange[] = [],
): CrmState => {
  const before = state.customers.find((customer) => customer.id === customerId);
  if (!before) return state;
  if (patch.careTeam !== undefined) {
    if (!isCareTeamValid(patch.careTeam)) return state;
    // Chỉ kiểm người MỚI vào nhóm (người cũ đã khoá vẫn được giữ cho tới khi bị gỡ).
    const newcomers = patch.careTeam.map((member) => member.userId).filter((userId) => !before.careTeam.some((member) => member.userId === userId));
    if (findNonAssignableUserIds(state.users, newcomers).length > 0) return state;
  }

  const statusChangedAt = patch.statusId !== undefined && patch.statusId !== before.statusId ? meta.now : before.statusChangedAt;
  const primaryReset =
    patch.careTeam !== undefined && getPrimaryUserId(patch.careTeam) !== getPrimaryUserId(before.careTeam) ? resetAgentCareForPrimaryChange(state, before, meta.now) : null;
  const merged = withDerivedFields({ ...before, ...patch, ...(primaryReset ? { agentCare: primaryReset.agentCare } : {}), id: before.id, statusChangedAt });
  const changes = [...diffCustomer(before, merged, state.catalogs, state.users), ...extraChanges, ...(primaryReset ? [primaryReset.change] : [])];
  // Đổi số CCCD mà 4 số cuối trùng số cũ: diff không thấy -> ghi nhận bằng dấu thời gian đổi CCCD.
  if (patch.nationalIdUpdatedAt && patch.nationalIdUpdatedAt !== before.nationalIdUpdatedAt && !changes.some((change) => change.field === 'CCCD')) {
    const masked = before.nationalIdLast4 ? `••••${before.nationalIdLast4}` : '';
    changes.push({ field: 'CCCD', from: masked, to: `${masked} (đã đổi số)` });
  }
  const hasTouchedDerived = merged.lastCareLogAt !== before.lastCareLogAt || merged.nextAppointmentAt !== before.nextAppointmentAt;
  if (changes.length === 0 && !hasTouchedDerived) return state;

  const after: Customer = { ...merged, lastUpdatedAt: meta.now, lastUpdatedBy: meta.actorId, version: before.version + 1 };
  // Gỡ người khỏi nhóm: chuyển lịch hẹn đang chờ + bước tiếp theo chưa xong của họ sang phụ trách chính (C5).
  const handover = patch.careTeam !== undefined ? reassignWorkOfRemovedMembers(state, before, after) : null;
  const allChanges = handover ? [...changes, ...handover.changes] : changes;
  return {
    ...state,
    appointments: handover?.appointments ?? state.appointments,
    careLogs: handover?.careLogs ?? state.careLogs,
    workflowProgress: primaryReset?.progress ?? state.workflowProgress,
    customers: state.customers.map((customer) => (customer.id === customerId ? after : customer)),
    changeLogs: allChanges.length > 0 ? [createChangeLog(state, customerId, action, allChanges, meta), ...state.changeLogs] : state.changeLogs,
  };
};

/** Chỉ giữ MAX_PHONE_VIEW_LOGS log xem SĐT mới nhất (các loại log khác không bị đụng). Mới nhất đứng đầu mảng. */
const capPhoneViewLogs = (changeLogs: ChangeLog[]): ChangeLog[] => {
  let remaining = MAX_PHONE_VIEW_LOGS;
  return changeLogs.filter((log) => log.action !== 'PHONE_VIEWED' || (remaining-- > 0));
};

/**
 * Đóng mọi tiến độ đang chạy của khách (kèm lý do) rồi mở tiến độ mới nếu có. Trả CHÍNH mảng cũ khi không có gì đổi để store không render lại.
 * Mỗi khách chỉ có tối đa một dòng đang chạy (`endedAt` = null) — bất biến này được giữ ở đây, không để nơi gọi tự đóng/mở rời rạc.
 */
const restartProgress = (
  list: CustomerWorkflowProgress[],
  customerId: string,
  reason: ProgressEndedReason,
  at: string,
  open: CustomerWorkflowProgress | null,
): CustomerWorkflowProgress[] => {
  const hasRunning = list.some((item) => item.customerId === customerId && item.endedAt === null);
  if (!hasRunning && !open) return list;
  const closed = list.map((item) => (item.customerId === customerId && item.endedAt === null ? { ...item, endedAt: at, endedReason: reason } : item));
  return open ? [...closed, open] : closed;
};

const upsertById = <T extends { id: string }>(items: readonly T[], item: T): T[] =>
  items.some((candidate) => candidate.id === item.id)
    ? items.map((candidate) => (candidate.id === item.id ? item : candidate))
    : [...items, item];

const upsertCatalog = (catalogs: CrmCatalogs, kind: CatalogKind, item: CatalogItemOf<CatalogKind>): CrmCatalogs => {
  switch (kind) {
    case 'statuses':
      return { ...catalogs, statuses: upsertById(catalogs.statuses, item as CustomerStatusItem) };
    case 'leadSources':
      return { ...catalogs, leadSources: upsertById(catalogs.leadSources, item as CatalogItem) };
    case 'areas':
      return { ...catalogs, areas: upsertById(catalogs.areas, item as Area) };
    case 'projects':
      return { ...catalogs, projects: upsertById(catalogs.projects, item as Project) };
    case 'tags':
      return { ...catalogs, tags: upsertById(catalogs.tags, item as Tag) };
    case 'contactResults':
      return { ...catalogs, contactResults: upsertById(catalogs.contactResults, item as ContactResult) };
    default:
      return catalogs;
  }
};

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export const crmReducer = (state: CrmState, action: CrmAction): CrmState => {
  switch (action.type) {
    case 'session/setUser':
      return state.users.some((user) => user.id === action.userId)
        ? { ...state, session: { currentUserId: action.userId } }
        : state;

    case 'customers/select':
      return state.customers.some((customer) => customer.id === action.customerId)
        ? { ...state, selectedCustomerId: action.customerId }
        : state;

    case 'customers/create': {
      const { customer, meta } = action;
      // v1.0.5: SĐT TÙY CHỌN (null được) và KHÔNG còn duy nhất; có thì phải chuẩn hóa được. QT7: nhóm chăm sóc hợp lệ.
      if (!customer.fullName.trim() || (customer.phone !== null && !normalizePhone(customer.phone))) return state;
      if (state.customers.some((item) => item.id === customer.id)) return state;
      // Người tạo luôn là PRIMARY của khách mình tạo (kể cả Quản trị) nên không bị kiểm "không phải Quản trị"; người khác vẫn bị kiểm.
      const otherMemberIds = customer.careTeam.map((member) => member.userId).filter((userId) => userId !== meta.actorId);
      if (!isCareTeamValid(customer.careTeam) || findNonAssignableUserIds(state.users, otherMemberIds).length > 0) return state;
      const created = withDerivedFields({ ...customer, lastUpdatedAt: meta.now, lastUpdatedBy: meta.actorId, version: 1 });
      return {
        ...state,
        customers: [created, ...state.customers],
        changeLogs: [createChangeLog(state, created.id, action.action ?? 'CUSTOMER_CREATED', [], meta), ...state.changeLogs],
      };
    }

    case 'customers/update':
      return applyCustomerUpdate(state, action.customerId, action.patch, action.action, action.meta);

    case 'careLogs/add': {
      const { careLog, meta } = action;
      const customer = state.customers.find((item) => item.id === careLog.customerId);
      if (!customer || !careLog.content.trim()) return state;
      const withLog = { ...state, careLogs: [careLog, ...state.careLogs] };
      // AGENT_NOTICE là dòng vết của agent: chỉ thêm vào nhật ký, KHÔNG đổi hồ sơ khách (lastCareLogAt, version, lịch sử thay đổi) để không
      // làm khách trông như vừa được chăm sóc.
      if (!isContactLog(careLog)) return withLog;
      const lastCareLogAt = customer.lastCareLogAt && customer.lastCareLogAt > careLog.occurredAt ? customer.lastCareLogAt : careLog.occurredAt;
      return applyCustomerUpdate(withLog, customer.id, { lastCareLogAt }, 'CARE_LOG_CREATED', meta, [
        { field: 'Nhật ký chăm sóc', from: '', to: careLog.content.length > 80 ? `${careLog.content.slice(0, 80)}…` : careLog.content },
      ]);
    }

    case 'workflows/save': {
      const workflows = upsertById(state.workflows, action.workflow);
      const workflowVersions = action.version ? upsertById(state.workflowVersions, action.version) : state.workflowVersions;
      return { ...state, workflows, workflowVersions };
    }

    case 'workflowProgress/restart': {
      const workflowProgress = restartProgress(state.workflowProgress, action.customerId, action.reason, action.at, action.open);
      return workflowProgress === state.workflowProgress ? state : { ...state, workflowProgress };
    }

    case 'agentCare/set': {
      if (!state.customers.some((customer) => customer.id === action.customerId)) return state;
      const workflowProgress = action.progress
        ? restartProgress(state.workflowProgress, action.customerId, action.progress.reason, action.progress.at, action.progress.open)
        : state.workflowProgress;
      return {
        ...state,
        workflowProgress,
        customers: state.customers.map((customer) => (customer.id === action.customerId ? { ...customer, agentCare: action.agentCare } : customer)),
      };
    }

    case 'workflowProgress/advance': {
      if (!state.workflowProgress.some((item) => item.id === action.progressId && item.endedAt === null)) return state;
      return {
        ...state,
        workflowProgress: state.workflowProgress.map((item) =>
          item.id === action.progressId ? { ...item, currentNode: action.currentNode, visited: [...item.visited, action.entry] } : item,
        ),
      };
    }

    case 'followUps/complete': {
      const target = state.careLogs.find((log) => log.id === action.careLogId);
      if (!target?.nextAction || target.nextAction.completedAt) return state;
      const withDone = {
        ...state,
        careLogs: state.careLogs.map((log) =>
          log.id === action.careLogId && log.nextAction ? { ...log, nextAction: { ...log.nextAction, completedAt: action.meta.now } } : log,
        ),
      };
      // Ghi lịch sử + cập nhật lastUpdatedAt/By/version như mọi thay đổi hồ sơ khác (TB4).
      return applyCustomerUpdate(withDone, target.customerId, {}, 'FOLLOW_UP_COMPLETED', action.meta, [
        { field: 'Bước tiếp theo', from: target.nextAction.suggestion || 'Chăm sóc tiếp theo', to: 'Đã hoàn thành' },
      ]);
    }

    case 'appointments/add': {
      const { appointment, meta } = action;
      const customer = state.customers.find((item) => item.id === appointment.customerId);
      if (!customer) return state;
      const appointments = [appointment, ...state.appointments];
      const withAppointment = { ...state, appointments };
      return applyCustomerUpdate(
        withAppointment,
        customer.id,
        { nextAppointmentAt: getNextAppointmentAt(appointments, customer.id, meta.now) },
        'APPOINTMENT_CREATED',
        meta,
        [{ field: 'Lịch hẹn', from: '', to: appointment.title }],
      );
    }

    case 'appointments/setStatus': {
      const target = state.appointments.find((appointment) => appointment.id === action.appointmentId);
      if (!target || target.status === action.status) return state;
      const appointments = state.appointments.map((appointment) =>
        appointment.id === action.appointmentId
          ? {
              ...appointment,
              status: action.status,
              completedAt: action.status === 'DONE' ? action.meta.now : null,
              // [Prototype] kết quả buổi hẹn chỉ ghi khi hoàn thành/hủy; mở lại (SCHEDULED) thì xóa.
              outcome: action.status === 'SCHEDULED' ? null : (action.outcome ?? appointment.outcome ?? null),
              version: (appointment.version ?? 1) + 1,
            }
          : appointment,
      );
      return applyCustomerUpdate(
        { ...state, appointments },
        target.customerId,
        { nextAppointmentAt: getNextAppointmentAt(appointments, target.customerId, action.meta.now) },
        'APPOINTMENT_UPDATED',
        action.meta,
        [{ field: `Lịch hẹn "${target.title}"`, from: target.status, to: action.status }],
      );
    }

    case 'appointments/update': {
      const target = state.appointments.find((appointment) => appointment.id === action.appointmentId);
      if (!target) return state;
      const next = { ...target, ...action.patch, version: (target.version ?? 1) + 1 };
      const appointments = state.appointments.map((appointment) => (appointment.id === target.id ? next : appointment));
      return applyCustomerUpdate(
        { ...state, appointments },
        target.customerId,
        { nextAppointmentAt: getNextAppointmentAt(appointments, target.customerId, action.meta.now) },
        'APPOINTMENT_UPDATED',
        action.meta,
        [{ field: `Giờ hẹn "${target.title}"`, from: target.startAt, to: next.startAt }],
      );
    }

    case 'appointments/delete': {
      const target = state.appointments.find((appointment) => appointment.id === action.appointmentId);
      if (!target) return state;
      const appointments = state.appointments.filter((appointment) => appointment.id !== target.id);
      return applyCustomerUpdate(
        { ...state, appointments },
        target.customerId,
        { nextAppointmentAt: getNextAppointmentAt(appointments, target.customerId, action.meta.now) },
        'APPOINTMENT_DELETED',
        action.meta,
        [{ field: `Lịch hẹn "${target.title}"`, from: target.status, to: '(đã xóa)' }],
      );
    }

    case 'careLogs/update': {
      const target = state.careLogs.find((log) => log.id === action.careLogId);
      if (!target) return state;
      const next: CareLog = { ...target, ...action.patch, editedAt: action.meta.now };
      const careLogs = state.careLogs.map((log) => (log.id === target.id ? next : log));
      const changes: FieldChange[] = [];
      if (next.content !== target.content) changes.push({ field: 'Nội dung nhật ký', from: target.content, to: next.content });
      return applyCustomerUpdate(
        { ...state, careLogs },
        target.customerId,
        { lastCareLogAt: getLastCareLogAt(careLogs, target.customerId) },
        'CARE_LOG_UPDATED',
        action.meta,
        changes.length > 0 ? changes : [{ field: 'Nhật ký chăm sóc', from: '', to: 'Đã chỉnh sửa' }],
      );
    }

    case 'careLogs/delete': {
      const target = state.careLogs.find((log) => log.id === action.careLogId);
      if (!target) return state;
      const careLogs = state.careLogs.filter((log) => log.id !== target.id);
      return applyCustomerUpdate({ ...state, careLogs }, target.customerId, { lastCareLogAt: getLastCareLogAt(careLogs, target.customerId) }, 'CARE_LOG_DELETED', action.meta, [
        { field: 'Nhật ký chăm sóc', from: target.content.length > 80 ? `${target.content.slice(0, 80)}…` : target.content, to: '(đã xóa)' },
      ]);
    }

    case 'customers/softDelete': {
      const before = state.customers.find((customer) => customer.id === action.customerId);
      if (!before || before.deletedAt) return state;
      const after: Customer = {
        ...before,
        deletedAt: action.meta.now,
        deletedBy: action.meta.actorId,
        deleteReason: action.reason,
        lastUpdatedAt: action.meta.now,
        lastUpdatedBy: action.meta.actorId,
        version: before.version + 1,
      };
      return {
        ...state,
        customers: state.customers.map((customer) => (customer.id === before.id ? after : customer)),
        changeLogs: [createChangeLog(state, before.id, 'CUSTOMER_DELETED', [], { ...action.meta, reason: action.reason }), ...state.changeLogs],
      };
    }

    case 'customers/restore': {
      const before = state.customers.find((customer) => customer.id === action.customerId);
      if (!before?.deletedAt || before.anonymizedAt || before.isPurgeInProgress) return state;
      const after: Customer = {
        ...before,
        deletedAt: null,
        deletedBy: null,
        deleteReason: null,
        lastUpdatedAt: action.meta.now,
        lastUpdatedBy: action.meta.actorId,
        version: before.version + 1,
      };
      return {
        ...state,
        customers: state.customers.map((customer) => (customer.id === before.id ? after : customer)),
        changeLogs: [createChangeLog(state, before.id, 'CUSTOMER_RESTORED', [], action.meta), ...state.changeLogs],
      };
    }

    case 'customers/purge': {
      const { customerId } = action;
      if (!state.customers.some((customer) => customer.id === customerId)) return state;
      return {
        ...state,
        customers: state.customers.filter((customer) => customer.id !== customerId),
        careLogs: state.careLogs.filter((log) => log.customerId !== customerId),
        workflowProgress: state.workflowProgress.filter((item) => item.customerId !== customerId),
        appointments: state.appointments.filter((appointment) => appointment.customerId !== customerId),
        careTeamRequests: state.careTeamRequests.filter((request) => request.customerId !== customerId),
        changeLogs: state.changeLogs.filter((log) => log.customerId !== customerId),
        nationalIdViews: state.nationalIdViews.filter((view) => view.customerId !== customerId),
        notifications: state.notifications.filter((item) => item.customerId !== customerId),
        selectedCustomerId: state.selectedCustomerId === customerId ? null : state.selectedCustomerId,
      };
    }

    case 'phones/viewed': {
      if (!state.customers.some((customer) => customer.id === action.customerId)) return state;
      const changeLogs = [createChangeLog(state, action.customerId, 'PHONE_VIEWED', [], action.meta), ...state.changeLogs];
      return { ...state, changeLogs: capPhoneViewLogs(changeLogs) };
    }

    case 'nationalIds/viewed':
      return {
        ...state,
        nationalIdViews: [action.view, ...state.nationalIdViews],
        changeLogs: [createChangeLog(state, action.view.customerId, 'NATIONAL_ID_VIEWED', [], action.meta), ...state.changeLogs],
      };

    case 'catalogs/upsert':
      return { ...state, catalogs: upsertCatalog(state.catalogs, action.kind, action.item) };

    case 'auditLogs/add':
      return { ...state, auditLogs: [action.log, ...state.auditLogs].slice(0, MAX_AUDIT_LOGS) };

    case 'users/upsert': {
      // [Prototype] Quản lý của nhóm do Cài đặt > Nhóm quyết định (`teams.managerIds`); ở đây chỉ GỠ người bị khóa hoặc không còn role MANAGER
      // khỏi mọi nhóm (backend: bỏ MANAGER -> bỏ khỏi danh sách quản lý). Không tự thêm người vào danh sách quản lý nhóm.
      const { user } = action;
      const isManagerRole = user.isActive && user.roles.includes('MANAGER');
      const teams = isManagerRole
        ? state.teams
        : state.teams.map((team) => (team.managerIds.includes(user.id) ? { ...team, managerIds: team.managerIds.filter((id) => id !== user.id) } : team));
      return { ...state, users: upsertById(state.users, user), teams };
    }

    case 'teams/upsert':
      return { ...state, teams: upsertById(state.teams, action.team) };

    case 'teams/remove':
      return { ...state, teams: state.teams.filter((team) => team.id !== action.teamId) };

    case 'notifications/add':
      return { ...state, notifications: [action.item, ...state.notifications] };

    case 'notifications/markRead':
      return {
        ...state,
        notifications: state.notifications.map((item) => (item.id === action.id && item.userId === action.userId ? { ...item, isRead: action.isRead } : item)),
      };

    case 'notifications/markAllRead':
      return { ...state, notifications: state.notifications.map((item) => (item.userId === action.userId && !item.isRead ? { ...item, isRead: true } : item)) };

    case 'settings/update':
      return { ...state, settings: { ...state.settings, ...action.changes } };

    case 'filters/set':
      return { ...state, filters: { ...state.filters, ...action.changes } };

    case 'filters/reset':
      return { ...state, filters: { ...DEFAULT_FILTERS, listGroup: state.filters.listGroup } };

    case 'modal/open':
      return { ...state, activeModal: action.modal };

    case 'modal/close':
      return state.activeModal === null ? state : { ...state, activeModal: null };

    default:
      return state;
  }
};

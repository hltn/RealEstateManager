/**
 * Lưu/đọc dữ liệu CRM prototype trong localStorage, CÓ version schema + sao lưu khi hỏng.
 *
 * - [Prototype] Schema hiện tại: v7 (khóa riêng `stnd_crm_proto_*`, KHÔNG dùng chung với app chính). Khác app chính (chỉ dùng store cho
 *   dữ liệu mẫu báo cáo/nhập xuất), prototype lưu TOÀN BỘ dữ liệu CRM mẫu ở đây. Thêm so với bản đầu: tài khoản nhiều role/nhóm
 *   (`roles[]`, `teamIds[]`), nhóm có `code/isActive`, khách xóa mềm, thông báo trong app.
 * - v7 (v1.0.5): khách có `customerCode` (`KH-000123`, nullable) và `phone` có thể `null`. Dữ liệu v6 được NÂNG CẤP (không xóa): cấp mã khách tuần tự
 *   theo `createdAt`, giữ nguyên SĐT; bản v6 gốc giữ ở khóa `stnd_crm_proto_data_backup_v6`.
 * - v8 (workflow chăm sóc): thêm `workflows`, `workflowVersions`, `workflowProgress` và `customers[].agentCare` (mặc định tắt); nhật ký có thể có
 *   `source: 'AGENT_NOTICE'`. Dữ liệu v7 được NÂNG CẤP không mất gì (điền mặc định, bản v7 gốc giữ ở `stnd_crm_proto_data_backup_v7`); workflow mẫu
 *   chỉ có sau khi bấm "Đặt lại dữ liệu mẫu" (không chèn khách/workflow mẫu vào dữ liệu người dùng đã sửa).
 * - Dữ liệu cũ hơn v6 / payload hỏng nặng: không tương thích -> xoá và nạp lại seed (bản gốc giữ ở khóa `_corrupt_` để cứu thủ công).
 * - Một khách hỏng KHÔNG làm mất cả CSDL: khách hỏng bị loại riêng (kèm dữ liệu con), bản gốc lưu ở `stnd_crm_proto_data_corrupt_<timestamp>`.
 */
import { nextCustomerCode } from '@crm/lib/customerCode';
import { buildSearchText } from '@crm/lib/customerRules';
import { pruneNationalIds } from '@crm/lib/nationalIdVault';
import { DEFAULT_AGENT_CARE } from '@crm/workflows/types';
import type { CrmDataState, CrmSession } from './crmReducer';

export const CRM_SCHEMA_VERSION = 8;
/** Version cũ nhất còn nâng cấp được (v6 -> v7 -> v8). Cũ hơn: xóa và nạp lại seed. */
export const CRM_MIN_MIGRATABLE_VERSION = 6;
export const CRM_STORAGE_KEY = 'stnd_crm_proto_data';
export const CRM_SESSION_STORAGE_KEY = 'stnd_crm_proto_session_v1';
/** Khoá bản sao dữ liệu cũ (`<prefix><version>`). */
export const CRM_BACKUP_KEY_PREFIX = 'stnd_crm_proto_data_backup_v';

interface StoredPayload {
  schemaVersion: number;
  data: CrmDataState;
}

const getStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const DATA_ARRAY_KEYS: (keyof CrmDataState)[] = [
  'users',
  'teams',
  'customers',
  'careLogs',
  'appointments',
  'changeLogs',
  'nationalIdViews',
  'careTeamRequests',
  'auditLogs',
  'notifications',
  'workflows',
  'workflowVersions',
  'workflowProgress',
];

const CATALOG_KEYS = ['statuses', 'leadSources', 'areas', 'projects', 'tags', 'contactResults'] as const;

const isString = (value: unknown): value is string => typeof value === 'string';
const isNullableString = (value: unknown): boolean => value === null || isString(value);
const isStringArray = (value: unknown): boolean => Array.isArray(value) && value.every(isString);
const isArrayOf = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(check);

const ROLES = ['ADMIN', 'MANAGER', 'STAFF'];
const LIST_GROUPS = ['NOT_CONTACTED', 'INTERESTED', 'NET', 'DROPPED'];
const CRITERIA_FIELDS = ['demand', 'motivation', 'finance', 'timing'];

const isCriteria = (value: unknown): boolean =>
  isRecord(value) && CRITERIA_FIELDS.every((key) => isRecord(value[key]) && typeof (value[key] as Record<string, unknown>).isDone === 'boolean');

const isAgentCare = (value: unknown): boolean =>
  isRecord(value) && typeof value.enabled === 'boolean' && typeof value.autoSend === 'boolean' && isNullableString(value.workflowId) && (value.version === null || typeof value.version === 'number');

const isCareTeamMember = (value: unknown): boolean => isRecord(value) && isString(value.userId) && (value.role === 'PRIMARY' || value.role === 'MEMBER');

/** Kiểm tra đủ sâu 1 khách v4: mọi trường mà selector/UI truy cập trực tiếp (criteria, careTeam, persona...). */
const isCustomerV3 = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.id) &&
  isString(value.fullName) &&
  // v1.0.5: SĐT có thể null (khách chưa có số); mã khách nullable (khách cũ chưa cấp mã).
  isNullableString(value.phone) &&
  (value.customerCode === undefined || isNullableString(value.customerCode)) &&
  isString(value.statusId) &&
  isString(value.createdAt) &&
  isString(value.searchText) &&
  isCriteria(value.criteria) &&
  isArrayOf(value.careTeam, isCareTeamMember) &&
  isAgentCare(value.agentCare) &&
  isArrayOf(value.persona, (item) => isRecord(item) && isString(item.fieldKey)) &&
  isArrayOf(value.occasions, isRecord) &&
  isStringArray(value.interestedProjectIds) &&
  isStringArray(value.tagIds) &&
  isNullableString(value.sourceId) &&
  isNullableString(value.areaId) &&
  typeof value.version === 'number';

const isUserV3 = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.id) &&
  isString(value.fullName) &&
  isString(value.displayName) &&
  ROLES.includes(value.role as string) &&
  isStringArray(value.roles) &&
  isStringArray(value.teamIds) &&
  typeof value.isActive === 'boolean';

const isNextActionV3 = (value: unknown): boolean => value === null || (isRecord(value) && isString(value.suggestion) && isNullableString(value.dueAt));

const isCareLogV3 = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.id) &&
  isString(value.customerId) &&
  isString(value.content) &&
  isString(value.occurredAt) &&
  isString(value.authorId) &&
  isNextActionV3(value.nextAction) &&
  (value.images === undefined || Array.isArray(value.images));

const isChangeLogV3 = (value: unknown): boolean =>
  isRecord(value) && isString(value.id) && isString(value.customerId) && isString(value.action) && isString(value.createdAt) && isString(value.actorId) && Array.isArray(value.changes);

const isCareTeamRequestV3 = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.id) &&
  isString(value.customerId) &&
  isString(value.requesterId) &&
  isString(value.message) &&
  isString(value.status) &&
  isString(value.createdAt) &&
  isNullableString(value.resolvedBy) &&
  isNullableString(value.resolvedAt);

const isAppointmentV3 = (value: unknown): boolean =>
  isRecord(value) && isString(value.id) && isString(value.customerId) && isString(value.startAt) && isString(value.assigneeId) && isString(value.status);

const hasId = (value: unknown): boolean => isRecord(value) && isString(value.id);

const isStatusV3 = (value: unknown): boolean =>
  isRecord(value) && isString(value.id) && isString(value.label) && LIST_GROUPS.includes(value.listGroup as string) && typeof value.isActive === 'boolean';

const isSettingsV3 = (value: unknown): boolean =>
  isRecord(value) && typeof value.staleCustomerDays === 'number';

const isWorkflowV8 = (value: unknown): boolean => isRecord(value) && isString(value.id) && isString(value.ownerId) && isString(value.name) && typeof value.currentVersion === 'number';

const isWorkflowVersionV8 = (value: unknown): boolean =>
  isRecord(value) && isString(value.id) && isString(value.workflowId) && typeof value.version === 'number' && Array.isArray(value.nodes) && Array.isArray(value.edges);

const isWorkflowProgressV8 = (value: unknown): boolean =>
  isRecord(value) && isString(value.id) && isString(value.customerId) && isString(value.workflowId) && typeof value.version === 'number' && isString(value.currentNode) && Array.isArray(value.visited);

/** Kiểm tra cấu trúc dữ liệu v3 (sâu tới các trường UI/selector dùng trực tiếp). Sai -> nạp seed. */
export const isCrmDataState = (value: unknown): value is CrmDataState => {
  if (!isRecord(value)) return false;
  if (!DATA_ARRAY_KEYS.every((key) => Array.isArray(value[key]))) return false;
  const catalogs = value.catalogs;
  if (!isRecord(catalogs) || !CATALOG_KEYS.every((key) => Array.isArray(catalogs[key]))) return false;
  if (!isArrayOf(catalogs.statuses, isStatusV3)) return false;
  if (!(['leadSources', 'areas', 'tags', 'contactResults'] as const).every((key) => isArrayOf(catalogs[key], hasId))) return false;
  if (!isArrayOf(catalogs.projects, isProjectEntry)) return false;
  if (!isSettingsV3(value.settings)) return false;
  return (
    isArrayOf(value.users, isUserV3) &&
    isArrayOf(value.teams, (team) => hasId(team) && isStringArray((team as Record<string, unknown>).managerIds) && isString((team as Record<string, unknown>).code)) &&
    isArrayOf(value.customers, isCustomerV3) &&
    isArrayOf(value.careLogs, isCareLogV3) &&
    isArrayOf(value.appointments, isAppointmentV3) &&
    isArrayOf(value.changeLogs, isChangeLogV3) &&
    isArrayOf(value.nationalIdViews, isRecord) &&
    isArrayOf(value.careTeamRequests, isCareTeamRequestV3) &&
    isArrayOf(value.auditLogs, hasId) &&
    isArrayOf(value.notifications, (item) => hasId(item) && isString((item as Record<string, unknown>).userId)) &&
    isArrayOf(value.workflows, isWorkflowV8) &&
    isArrayOf(value.workflowVersions, isWorkflowVersionV8) &&
    isArrayOf(value.workflowProgress, isWorkflowProgressV8)
  );
};


// ---------------------------------------------------------------------------
// Chuẩn hoá: trường THIẾU nhẹ có giá trị mặc định an toàn (không bỏ cả CSDL vì lệch nhỏ)
// ---------------------------------------------------------------------------

const withDefault = <T>(value: unknown, isOk: (item: unknown) => boolean, fallback: T): unknown => (isOk(value) ? value : fallback);

const normalizeCustomer = (value: unknown): unknown =>
  isRecord(value)
    ? {
        ...value,
        customerCode: withDefault(value.customerCode, isNullableString, null),
        phone: withDefault(value.phone, isNullableString, null),
        occasions: withDefault(value.occasions, Array.isArray, []),
        persona: withDefault(value.persona, Array.isArray, []),
        tagIds: withDefault(value.tagIds, isStringArray, []),
        interestedProjectIds: withDefault(value.interestedProjectIds, isStringArray, []),
        careTeam: withDefault(value.careTeam, Array.isArray, []),
        agentCare: withDefault(value.agentCare, isAgentCare, DEFAULT_AGENT_CARE),
        version: withDefault(value.version, (item) => typeof item === 'number', 1),
        notes: withDefault(value.notes, isString, ''),
        email: withDefault(value.email, isString, ''),
        searchText: withDefault(value.searchText, isString, ''),
      }
    : value;

/**
 * Nâng cấp v6 -> v7: cấp `customerCode` cho khách chưa có, theo thứ tự `createdAt` tăng dần (bằng nhau thì giữ thứ tự mảng), nối tiếp mã lớn
 * nhất đã có; dựng lại `searchText` để tìm theo mã. Không đổi SĐT. Dữ liệu sai hình dạng giữ nguyên (bước kiểm sau sẽ vá/loại).
 */
export const migrateV6ToV7 = (data: unknown): unknown => {
  if (!isRecord(data) || !Array.isArray(data.customers)) return data;
  const customers = data.customers as unknown[];
  const codeOf = (customer: unknown): string | null => (isRecord(customer) && isString(customer.customerCode) ? customer.customerCode : null);
  const createdAtOf = (customer: unknown): string => (isRecord(customer) && isString(customer.createdAt) ? customer.createdAt : '');
  const issued = new Map<unknown, string>();
  const existingCodes: (string | null)[] = customers.map(codeOf);
  customers
    .map((customer, index) => ({ customer, index }))
    .filter(({ customer }) => isRecord(customer) && !codeOf(customer))
    .sort((first, second) => createdAtOf(first.customer).localeCompare(createdAtOf(second.customer)) || first.index - second.index)
    .forEach(({ customer }) => {
      const code = nextCustomerCode(existingCodes);
      existingCodes.push(code);
      issued.set(customer, code);
    });
  return {
    ...data,
    customers: customers.map((customer) => {
      const code = issued.get(customer);
      if (!code || !isRecord(customer)) return customer;
      const canRebuild = isString(customer.fullName);
      return {
        ...customer,
        customerCode: code,
        phone: isString(customer.phone) ? customer.phone : null,
        ...(canRebuild
          ? {
              searchText: buildSearchText({
                fullName: customer.fullName as string,
                phone: isString(customer.phone) ? customer.phone : null,
                email: isString(customer.email) ? customer.email : undefined,
                customerCode: code,
              }),
            }
          : {}),
      };
    }),
  };
};

const normalizeCareLog = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  const { images, ...rest } = value;
  return { ...rest, nextAction: value.nextAction === undefined ? null : value.nextAction, ...(Array.isArray(images) ? { images } : {}) };
};

/** Nhật ký thay đổi: bỏ bản ghi không có id; điền mặc định cho trường thiếu để UI không vỡ. */
const normalizeChangeLogs = (value: unknown): unknown =>
  Array.isArray(value)
    ? value
        .filter((item) => isRecord(item) && isString(item.id))
        .map((item) => ({
          customerId: '',
          action: 'CUSTOMER_UPDATED',
          actorId: '',
          actorName: '',
          actorRole: 'STAFF',
          source: 'WEB',
          createdAt: '1970-01-01T00:00:00.000Z',
          ...(item as Record<string, unknown>),
          changes: Array.isArray((item as Record<string, unknown>).changes) ? (item as Record<string, unknown>).changes : [],
        }))
    : value;

const normalizeCrmData = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  return {
    ...value,
    customers: Array.isArray(value.customers) ? value.customers.map(normalizeCustomer) : value.customers,
    careLogs: Array.isArray(value.careLogs) ? value.careLogs.map(normalizeCareLog) : value.careLogs,
    changeLogs: normalizeChangeLogs(value.changeLogs),
    auditLogs: Array.isArray(value.auditLogs) ? value.auditLogs : [],
    notifications: Array.isArray(value.notifications) ? value.notifications : [],
    workflows: Array.isArray(value.workflows) ? value.workflows : [],
    workflowVersions: Array.isArray(value.workflowVersions) ? value.workflowVersions : [],
    workflowProgress: Array.isArray(value.workflowProgress) ? value.workflowProgress : [],
  };
};

// ---------------------------------------------------------------------------
// Sao lưu dữ liệu hỏng
// ---------------------------------------------------------------------------

export const MAX_CORRUPT_BACKUPS = 3;

const CORRUPT_KEY_PREFIX = `${CRM_STORAGE_KEY}_corrupt_`;

const keysWithPrefix = (storage: Storage, prefix: string): string[] => {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
};

/** Xoá mọi bản sao (backup theo version + _corrupt_) để giải phóng dung lượng. */
const removeAllBackups = (storage: Storage): void => {
  [...keysWithPrefix(storage, CRM_BACKUP_KEY_PREFIX), ...keysWithPrefix(storage, CORRUPT_KEY_PREFIX)].forEach((key) => {
    try {
      storage.removeItem(key);
    } catch {
      // Bỏ qua.
    }
  });
};

/**
 * `setItem` có xử lý hết dung lượng: lỗi (QUOTA...) -> xoá MỌI bản sao rồi thử lại 1 lần (dữ liệu chính quan trọng hơn bản sao).
 * Trả true nếu ghi được.
 */
const setItemWithQuotaRetry = (storage: Storage, key: string, value: string): boolean => {
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    removeAllBackups(storage);
    try {
      storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }
};

/** Lưu bản sao `<key>_corrupt_<timestamp>` (giữ tối đa 3 bản mới nhất) để có thể cứu dữ liệu thủ công. */
const backupCorruptPayload = (storage: Storage, raw: string): void => {
  try {
    let stamp = Date.now();
    while (storage.getItem(`${CORRUPT_KEY_PREFIX}${stamp}`) !== null) stamp += 1;
    if (!setItemWithQuotaRetry(storage, `${CORRUPT_KEY_PREFIX}${stamp}`, raw)) return;
    keysWithPrefix(storage, CORRUPT_KEY_PREFIX)
      .sort((first, second) => Number(first.slice(CORRUPT_KEY_PREFIX.length)) - Number(second.slice(CORRUPT_KEY_PREFIX.length)))
      .slice(0, Math.max(0, keysWithPrefix(storage, CORRUPT_KEY_PREFIX).length - MAX_CORRUPT_BACKUPS))
      .forEach((key) => storage.removeItem(key));
  } catch {
    // Không sao lưu được: vẫn nạp seed.
  }
};

const isProjectEntry = (value: unknown): boolean => isRecord(value) && isString(value.id) && isString(value.name) && isString(value.code);

/**
 * Dữ liệu hợp lệ -> trả nguyên. Có bản ghi hỏng nhưng phần còn lại lành -> loại RIÊNG từng bản ghi hỏng (khách hỏng kéo theo dữ liệu con
 * trỏ tới họ; nhật ký/lịch hẹn/lịch sử/đề nghị/dự án hỏng cũng loại riêng), giữ phần lành. Không còn khách lành nào (trong khi có khách)
 * hoặc hỏng ở phần khác (người dùng, danh mục, cài đặt) -> null (nạp seed). `droppedCount` > 0 nghĩa là đã vá.
 */
const salvageCrmData = (data: unknown): { data: CrmDataState; droppedCount: number } | null => {
  if (isCrmDataState(data)) return { data, droppedCount: 0 };
  if (!isRecord(data) || !Array.isArray(data.customers)) return null;
  const healthy = data.customers.filter(isCustomerV3);
  if (data.customers.length > 0 && healthy.length === 0) return null;
  const ids = new Set(healthy.map((customer) => (customer as Record<string, unknown>).id));
  const isLinkedToHealthyCustomer = (item: unknown): boolean => isRecord(item) && (item.customerId === '' || ids.has(item.customerId));
  const keepOnly = (list: unknown, check: (item: unknown) => boolean): unknown => (Array.isArray(list) ? list.filter((item) => check(item) && isLinkedToHealthyCustomer(item)) : list);
  const catalogs = data.catalogs;
  const candidate = {
    ...data,
    customers: healthy,
    careLogs: keepOnly(data.careLogs, isCareLogV3),
    appointments: keepOnly(data.appointments, isAppointmentV3),
    changeLogs: keepOnly(data.changeLogs, isChangeLogV3),
    nationalIdViews: keepOnly(data.nationalIdViews, isRecord),
    careTeamRequests: keepOnly(data.careTeamRequests, isCareTeamRequestV3),
    workflows: Array.isArray(data.workflows) ? data.workflows.filter(isWorkflowV8) : data.workflows,
    workflowVersions: Array.isArray(data.workflowVersions) ? data.workflowVersions.filter(isWorkflowVersionV8) : data.workflowVersions,
    workflowProgress: keepOnly(data.workflowProgress, isWorkflowProgressV8),
    auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs.filter(hasId) : data.auditLogs,
    catalogs: isRecord(catalogs) && Array.isArray(catalogs.projects) ? { ...catalogs, projects: catalogs.projects.filter(isProjectEntry) } : catalogs,
  };
  if (!isCrmDataState(candidate)) return null;
  const count = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
  const projectCount = (value: unknown): number => (isRecord(value) ? count(value.projects) : 0);
  const droppedCount =
    count(data.customers) - healthy.length +
    (['careLogs', 'appointments', 'changeLogs', 'nationalIdViews', 'careTeamRequests', 'auditLogs', 'workflows', 'workflowVersions', 'workflowProgress'] as const).reduce((sum, key) => sum + count(data[key]) - count(candidate[key]), 0) +
    projectCount(catalogs) - projectCount(candidate.catalogs);
  return droppedCount > 0 ? { data: candidate, droppedCount } : null;
};

/**
 * Đọc dữ liệu đã lưu. Trả null (để nạp seed) nếu: chưa có, JSON hỏng, version không hỗ trợ, hỏng nặng.
 * Luôn dọn khoá schema cũ. Vá bản ghi hỏng (bản gốc ở khoá _corrupt_); khách bị loại cũng được dọn khỏi kho CCCD mô phỏng.
 */
export const loadCrmData = (): CrmDataState | null => {
  const storage = getStorage();
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(CRM_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      const version = parsed.schemaVersion;
      if (typeof version === 'number' && Number.isInteger(version) && version >= CRM_MIN_MIGRATABLE_VERSION && version <= CRM_SCHEMA_VERSION) {
        const isMigrating = version !== CRM_SCHEMA_VERSION;
        // v6 cần cấp mã khách; v7 -> v8 chỉ điền mặc định (đã làm trong normalizeCrmData).
        const result = salvageCrmData(normalizeCrmData(version === 6 ? migrateV6ToV7(parsed.data) : parsed.data));
        if (result) {
          const isPatched = result.droppedCount > 0;
          if (isPatched) {
            backupCorruptPayload(storage, raw);
            pruneNationalIds(new Set(result.data.customers.map((customer) => customer.id)));
          }
          if (isMigrating) {
            // Giữ bản gốc (v6/v7) để quay lại được, rồi ghi dữ liệu đã nâng cấp dưới version mới.
            setItemWithQuotaRetry(storage, `${CRM_BACKUP_KEY_PREFIX}${version}`, raw);
          }
          if (isPatched || isMigrating) {
            setItemWithQuotaRetry(storage, CRM_STORAGE_KEY, JSON.stringify({ schemaVersion: CRM_SCHEMA_VERSION, data: result.data }));
          }
          return result.data;
        }
      }
    }
  } catch {
    // JSON hỏng: rơi xuống nhánh sao lưu + nạp seed.
  }
  if (raw) backupCorruptPayload(storage, raw);
  try {
    storage.removeItem(CRM_STORAGE_KEY);
  } catch {
    // Bỏ qua.
  }
  return null;
};

export type SaveResult = { ok: true } | { ok: false; reason: 'QUOTA' | 'UNAVAILABLE' };

/**
 * Ghi dữ liệu. KHÔNG nuốt lỗi: trả `{ ok: false, reason }` để UI báo người dùng
 * (dữ liệu vẫn còn trong bộ nhớ phiên hiện tại nhưng sẽ mất khi tải lại trang).
 */
export const saveCrmData = (data: CrmDataState): SaveResult => {
  const storage = getStorage();
  if (!storage) return { ok: false, reason: 'UNAVAILABLE' };
  try {
    const payload: StoredPayload = { schemaVersion: CRM_SCHEMA_VERSION, data };
    storage.setItem(CRM_STORAGE_KEY, JSON.stringify(payload));
    return { ok: true };
  } catch (error) {
    const isQuota = error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return { ok: false, reason: isQuota ? 'QUOTA' : 'UNAVAILABLE' };
  }
};

export const loadCrmSession = (): CrmSession | null => {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(CRM_SESSION_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isRecord(parsed) && typeof parsed.currentUserId === 'string' ? { currentUserId: parsed.currentUserId } : null;
  } catch {
    return null;
  }
};

export const saveCrmSession = (session: CrmSession): void => {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CRM_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Bỏ qua.
  }
};

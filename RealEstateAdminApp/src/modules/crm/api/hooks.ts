/**
 * Hook React của lớp truy cập dữ liệu CRM — ĐIỂM NỐI giữa UI và API thật (React Query: cache, loading, race condition).
 * Chữ ký `{ data, isLoading }` giữ như bản mock để UI không phải đổi; thêm `error`/`isError`/`refetch` cho trạng thái lỗi.
 * Báo cáo, nhập/xuất (phase 2, M8) vẫn dùng mock có cờ ở `mockHooks.ts`.
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef } from 'react';
import { useAuthStore } from '../../../stores/auth.store';
import { useDebouncedValue } from '@crm/hooks/useDebouncedValue';
import { includesVietnamese } from '@crm/lib/text';
import { listProjectFilterOptions, type ProjectFilterOption } from '@crm/lib/projectRules';
import { buildAssigneeFilterOptions, type AssigneeFilterOption } from '@crm/lib/assigneeFilter';
import type { AdminPersonaField, AdminTag, AdminUser, CrmCatalogs, CrmSettings, CrmUser, PersonaFieldDefinition, Team, TeamMember } from '@crm/types/crm';
import type { CrmActor } from './access';
import * as admin from './http/adminApi';
import * as catalogApi from './http/catalogApi';
import { toResult } from './http/crmHttp';
import { CrmApiException, isNotFoundError, toApiError } from './http/crmErrors';
import { crmRoleOf } from '../../../utils/userRoles';
import * as care from './http/careApi';
import * as customerApi from './http/customerApi';
import * as scheduling from './http/schedulingApi';
import * as workflowApi from './http/workflowApi';
import { toBulkAgentCareReport, type WorkflowGuideDto } from './http/workflowMappers';
import type { CareWorkflow, CustomerWorkflowView, SetAgentCareInput, WorkflowDetail, WorkflowStatus } from '@crm/workflows/types';
import { createHttpCrmApi, type CrmApi } from './httpCrmApi';
import type {
  ApiError,
  AppointmentListQuery,
  AppointmentView,
  CareLogView,
  CareTeamInvitee,
  CustomerDetail,
  CustomerListItem,
  CustomerListQuery,
  CustomerPersonaView,
  DailyTask,
  DeletedCustomerItem,
  DeletedCustomerQuery,
  DailyTaskQuery,
  HistoryEntry,
  ListCounts,
  NationalIdViewEntry,
  Paginated,
} from './types';
import { addDaysToDateKey, getVnTodayKey } from '@crm/lib/dateTime';

export interface QueryState<T> {
  data: T;
  isLoading: boolean;
  /** Đang tải lại ở nền (đổi trang/bộ lọc) — dữ liệu cũ vẫn hiển thị. */
  isFetching: boolean;
  isError: boolean;
  error: ApiError | null;
  refetch: () => void;
}

/** Khóa query: `catalogs` ít đổi; `data` làm mới sau mỗi thao tác ghi. */
export const crmKeys = {
  catalogs: ['crm', 'catalogs'] as const,
  data: ['crm', 'data'] as const,
};

/** Tiền tố khóa query của `useCareTeamInvitees`: `['crm','care-team-invitees', customerId, q, page]`. */
const CARE_TEAM_INVITEES_KEY = ['crm', 'care-team-invitees'] as const;

const CATALOG_STALE_MS = 5 * 60 * 1000;
const DATA_STALE_MS = 15 * 1000;
/** Lịch sử thay đổi ít đổi và MỌI thao tác ghi đều làm mất hiệu lực (`invalidate`) nên giữ "tươi" lâu hơn: đóng/mở lại phần thu gọn không tải lại (PT-021). */
const HISTORY_STALE_MS = 5 * 60 * 1000;
const NOTIFICATION_POLL_MS = 60 * 1000;

/** Không thử lại 4xx (kết quả cuối), chỉ thử lại lỗi mạng/5xx tối đa 2 lần. */
const retryTransient = (failureCount: number, error: unknown): boolean => {
  const apiError = toApiError(error);
  const isTransient = apiError.statusCode === 0 || apiError.statusCode >= 500;
  return isTransient && failureCount < 2;
};

const stateOf = <T>(query: { data: T | undefined; isLoading: boolean; isFetching: boolean; isError: boolean; error: unknown; refetch: () => unknown }, fallback: T): QueryState<T> => ({
  data: query.data ?? fallback,
  isLoading: query.isLoading,
  isFetching: query.isFetching,
  isError: query.isError,
  error: query.isError ? toApiError(query.error) : null,
  refetch: () => void query.refetch(),
});

// ---------------------------------------------------------------------------------------------------------------------
// Người dùng hiện tại + quyền
// ---------------------------------------------------------------------------------------------------------------------

/** Actor (người dùng đăng nhập thật + nhóm quản lý) để ẩn nút theo quyền (UX; backend mới là nguồn sự thật). Ổn định tham chiếu. */
export const useCrmActor = (): CrmActor => {
  const user = useAuthStore((state) => state.user);
  const userId = user?._id ?? '';
  const role = crmRoleOf(user);
  const teamId = user?.teamId ?? null;
  const managedKey = (user?.managedTeamIds ?? []).join(',');
  return useMemo(() => ({ userId, role, teamId, managedTeamIds: managedKey ? managedKey.split(',') : [] }), [userId, role, teamId, managedKey]);
};

// ---------------------------------------------------------------------------------------------------------------------
// Danh mục (tải 1 lần — 04 §7.6)
// ---------------------------------------------------------------------------------------------------------------------

const catalogQuery = <T,>(key: string, queryFn: (signal: AbortSignal) => Promise<T>, enabled = true) => ({
  queryKey: [...crmKeys.catalogs, key],
  queryFn: ({ signal }: { signal: AbortSignal }) => queryFn(signal),
  staleTime: CATALOG_STALE_MS,
  retry: retryTransient,
  refetchOnWindowFocus: false,
  enabled,
});

const EMPTY_CATALOGS: CrmCatalogs = { statuses: [], leadSources: [], areas: [], projects: [], tags: [], contactResults: [] };
const EMPTY_FIELDS: PersonaFieldDefinition[] = [];
const EMPTY_USERS: CrmUser[] = [];
const EMPTY_ADMIN_USERS: AdminUser[] = [];
const EMPTY_ADMIN_TAGS: AdminTag[] = [];
const EMPTY_ADMIN_PERSONA_FIELDS: AdminPersonaField[] = [];
const EMPTY_TEAMS: (Team & { code: string; memberCount: number; isActive: boolean })[] = [];

/** Chỉ danh sách nhóm, dùng chung khóa cache với `useCatalogs`: cho màn chỉ cần chọn nhóm mà không phải tải cả bộ danh mục. */
export const useTeamOptions = (enabled = true) => useQuery(catalogQuery('teams', catalogApi.fetchTeams, enabled));

/** Danh mục + nhóm + cấu hình chân dung (không còn danh sách người dùng: mời dùng `useCareTeamInvitees`, lọc dùng `useAssigneeFilterOptions`). `isLoading` = còn danh mục bắt buộc chưa tải xong. */
export const useCatalogs = () => {
  const actor = useCrmActor();
  const canSeeTeams = actor.role === 'ADMIN' || actor.role === 'MANAGER';
  const statuses = useQuery(catalogQuery('statuses', catalogApi.fetchStatuses));
  const leadSources = useQuery(catalogQuery('lead-sources', catalogApi.fetchLeadSources));
  const areas = useQuery(catalogQuery('areas', catalogApi.fetchAreas));
  const contactResults = useQuery(catalogQuery('contact-results', catalogApi.fetchContactResults));
  const projects = useQuery(catalogQuery('projects', (signal) => catalogApi.fetchProjects({}, signal)));
  const tags = useQuery(catalogQuery('tags', catalogApi.fetchTags));
  const personaFields = useQuery(catalogQuery('persona-fields', catalogApi.fetchPersonaFields));
  const teams = useQuery(catalogQuery('teams', catalogApi.fetchTeams, canSeeTeams));
  const settings = useQuery(catalogQuery('settings', catalogApi.fetchCrmSettings, canSeeTeams));

  const required = [statuses, leadSources, areas, contactResults, projects, tags, personaFields];
  const firstError = required.find((query) => query.isError);

  const catalogs = useMemo<CrmCatalogs>(
    () =>
      statuses.data && leadSources.data && areas.data && projects.data && tags.data && contactResults.data
        ? { statuses: statuses.data, leadSources: leadSources.data, areas: areas.data, projects: projects.data, tags: tags.data, contactResults: contactResults.data }
        : EMPTY_CATALOGS,
    [statuses.data, leadSources.data, areas.data, projects.data, tags.data, contactResults.data],
  );

  const tagsData = tags.data;
  const hasTagsError = tags.isError;
  const existingTagIds = useMemo<string[] | null>(() => (tagsData && !hasTagsError ? tagsData.map((tag) => tag.id) : null), [tagsData, hasTagsError]);

  const refetch = () => required.forEach((query) => void query.refetch());

  return {
    catalogs,
    teams: teams.data ?? EMPTY_TEAMS,
    settings: (settings.data ?? null) as CrmSettings | null,
    personaFields: personaFields.data ?? EMPTY_FIELDS,
    isLoading: required.some((query) => query.isLoading),
    /**
     * Id thẻ THẬT từ server, độc lập với việc 5 danh mục khác đã tải đủ chưa (`catalogs.tags` là `[]` khi còn thiếu danh mục khác).
     * `null` = chưa có dữ liệu thật hoặc lần tải thẻ đang lỗi -> KHÔNG được dọn id thẻ mồ côi khỏi bộ lọc.
     */
    existingTagIds,
    isError: Boolean(firstError),
    error: firstError ? toApiError(firstError.error) : null,
    refetch,
  };
};

/**
 * Lựa chọn cho ô LỌC "Người phụ trách" (CustomerToolbar, AdvancedFilterModal, DailyTasks) — `GET /crm/customer-assignees`.
 * Query RIÊNG, thuộc `crmKeys.data` nên tự làm mới sau mỗi thao tác ghi
 * (đổi người phụ trách/nhóm chăm sóc làm tập người trong bộ lọc đổi theo).
 */
export const useAssigneeFilterOptions = (): AssigneeFilterOption[] => {
  const authUser = useAuthStore((state) => state.user);
  const result = useQuery({
    queryKey: [...crmKeys.data, 'assignee-filter-users'],
    queryFn: ({ signal }) => catalogApi.fetchAssigneeFilterUsers(signal),
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
    refetchOnWindowFocus: false,
  });
  return useMemo(() => {
    const self: CrmUser | null = authUser ? { id: authUser._id, fullName: authUser.displayName, displayName: authUser.displayName, role: crmRoleOf(authUser), jobTitle: '', teamId: authUser.teamId ?? null, isActive: true } : null;
    return buildAssigneeFilterOptions(result.data ?? EMPTY_USERS, self);
  }, [result.data, authUser]);
};

/** Map `fieldKey` -> định nghĩa trường (để đổi mã/nhãn lựa chọn). */
export const usePersonaFieldMap = (): ReadonlyMap<string, PersonaFieldDefinition> => {
  const { personaFields } = useCatalogs();
  return useMemo(() => new Map(personaFields.map((field) => [field.key, field])), [personaFields]);
};

/** Lựa chọn dự án cho ô lọc: dự án đang hoạt động + dự án đã ngừng nhưng còn khách (`customerCount`) — loại dự án xóa mềm. */
export const useProjectFilterOptions = (): ProjectFilterOption[] => {
  const { catalogs } = useCatalogs();
  const { data: counts } = useProjectsWithCounts();
  const referenced = useMemo(() => new Set([...counts].filter(([, count]) => count > 0).map(([id]) => id)), [counts]);
  return useMemo(() => listProjectFilterOptions(catalogs.projects, referenced), [catalogs.projects, referenced]);
};

// ---------------------------------------------------------------------------------------------------------------------
// Khách hàng
// ---------------------------------------------------------------------------------------------------------------------

const EMPTY_PAGE = <T,>(): Paginated<T> => ({ data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } });
const EMPTY_LIST_COUNTS: ListCounts = { ALL: 0, NOT_CONTACTED: 0, INTERESTED: 0, NET: 0, DROPPED: 0, byStatus: [] };

/** Từ khóa gõ dở (<2 ký tự) coi như chưa tìm; debounce để không vượt hạn mức tìm kiếm 30 lần/phút (05 §2.3). */
const useDebouncedQuery = (query: CustomerListQuery): CustomerListQuery => {
  const debouncedQ = useDebouncedValue(query.q ?? '', 400);
  const isTypingSearch = (query.q ?? '') !== debouncedQ;
  return useMemo(() => ({ ...query, q: isTypingSearch ? debouncedQ : query.q }), [query, debouncedQ, isTypingSearch]);
};

/** `GET /crm/customers` */
export const useCustomerList = (query: CustomerListQuery): QueryState<Paginated<CustomerListItem>> => {
  const effective = useDebouncedQuery(query);
  const key = JSON.stringify(effective);
  const result = useQuery({
    queryKey: [...crmKeys.data, 'customers', key],
    queryFn: ({ signal }) => customerApi.fetchCustomerList(effective, signal),
    placeholderData: keepPreviousData,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_PAGE());
};

/** `GET /crm/customers/list-counts` */
export const useListCounts = (query: CustomerListQuery): QueryState<ListCounts> => {
  const effective = useDebouncedQuery(query);
  const key = JSON.stringify({ ...effective, page: undefined, limit: undefined, sort: undefined, listGroup: undefined });
  const result = useQuery({
    queryKey: [...crmKeys.data, 'list-counts', key],
    queryFn: ({ signal }) => customerApi.fetchListCounts(effective, signal),
    placeholderData: keepPreviousData,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_LIST_COUNTS);
};

/** `GET /crm/customers/:id` — `data` null khi đang tải hoặc 404 (ngoài phạm vi); phân biệt bằng `isLoading`/`isNotFound`. */
export const useCustomerDetail = (customerId: string | null | undefined): QueryState<CustomerDetail | null> & { isNotFound: boolean } => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'customer', customerId],
    queryFn: ({ signal }) => customerApi.fetchCustomerDetail(customerId as string, signal),
    enabled: Boolean(customerId),
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  const state = stateOf(result, null);
  return { ...state, isNotFound: Boolean(state.error && isNotFoundError(state.error)) };
};

/** `GET /crm/customers/:id/persona` */
export const useCustomerPersona = (customerId: string | null | undefined): QueryState<CustomerPersonaView | null> => {
  const fieldMap = usePersonaFieldMap();
  const fieldMapRef = useRef(fieldMap);
  fieldMapRef.current = fieldMap;
  const hasFields = fieldMap.size > 0;
  const result = useQuery({
    queryKey: [...crmKeys.data, 'persona', customerId],
    queryFn: ({ signal }) => customerApi.fetchCustomerPersona(customerId as string, fieldMapRef.current, signal),
    enabled: Boolean(customerId) && hasFields,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, null);
};

const CARE_LOG_PAGE_SIZE = 20;

/** `GET /crm/customers/:id/care-logs` — tải dần (mới nhất trước); `isPrimaryAuthor` theo phụ trách chính hiện tại. */
export const useCareLogs = (customerId: string | null | undefined, primaryUserId: string | null = null) => {
  const result = useInfiniteQuery({
    queryKey: [...crmKeys.data, 'care-logs', customerId, primaryUserId],
    queryFn: ({ pageParam, signal }) => customerApi.fetchCareLogs(customerId as string, { page: pageParam, limit: CARE_LOG_PAGE_SIZE }, primaryUserId, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    enabled: Boolean(customerId),
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  const data = useMemo<CareLogView[]>(() => result.data?.pages.flatMap((page) => page.data) ?? [], [result.data]);
  return {
    ...stateOf({ ...result, data }, [] as CareLogView[]),
    hasMore: Boolean(result.hasNextPage),
    isFetchingMore: result.isFetchingNextPage,
    loadMore: () => void result.fetchNextPage(),
  };
};

/**
 * `GET /crm/customers/:id/histories` (50 mục mới nhất).
 * `isEnabled = false` (mặc định true): KHÔNG gọi API (lazy load, PT-021) — phần "Lịch sử thay đổi" thu gọn chỉ bật khi người dùng mở.
 * Dữ liệu đã tải vẫn nằm trong cache sau khi tắt lại, nên đóng rồi mở lại không phải tải lại (trừ khi đã quá hạn `HISTORY_STALE_MS` hoặc có thao tác ghi làm mất hiệu lực).
 */
export const useCustomerHistories = (customerId: string | null | undefined, isEnabled = true): QueryState<HistoryEntry[]> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'histories', customerId],
    queryFn: async ({ signal }) => (await customerApi.fetchHistories(customerId as string, { limit: 50 }, signal)).data,
    enabled: Boolean(customerId) && isEnabled,
    staleTime: HISTORY_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, []);
};

/** `GET /crm/customers/:id/national-id-views` — chỉ Quản trị/Quản lý (`isEnabled`). */
export const useNationalIdViews = (customerId: string | null | undefined, isEnabled = true): QueryState<NationalIdViewEntry[]> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'national-id-views', customerId],
    queryFn: async ({ signal }) => (await customerApi.fetchNationalIdViews(customerId as string, signal)).data,
    enabled: Boolean(customerId) && isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, []);
};

// ---------------------------------------------------------------------------------------------------------------------
// Nhóm chăm sóc, lịch hẹn, việc hôm nay
// ---------------------------------------------------------------------------------------------------------------------

/**
 * `GET /crm/care-team-invitees` (FR-14): người có thể mời vào nhóm chăm sóc (tên + tên nhóm). Có `customerId` = mời vào khách đó (loại người
 * đã trong nhóm); bỏ trống = thao tác hàng loạt (chỉ Quản trị/Quản lý). `q` do caller debounce (`useDebouncedValue`); `keepPreviousData` để
 * danh sách không nhấp nháy khi gõ/đổi trang. Khóa `['crm','care-team-invitees', customerId, q, page]` được `invalidateCrm` làm mới sau mỗi thao tác ghi.
 */
export const useCareTeamInvitees = (customerId: string | undefined, q: string, page: number, isEnabled = true): QueryState<Paginated<CareTeamInvitee>> => {
  const result = useQuery({
    queryKey: [...CARE_TEAM_INVITEES_KEY, customerId, q, page],
    queryFn: ({ signal }) => care.fetchCareTeamInvitees({ customerId, q, page }, signal),
    enabled: isEnabled,
    placeholderData: keepPreviousData,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_PAGE<CareTeamInvitee>());
};

/** Cửa sổ mặc định khi màn không chỉ định: 14 ngày trước tới 45 ngày sau (≤ 62 ngày theo 05 §2.9). */
export const getDefaultAppointmentWindow = (now: Date = new Date()): { from: string; to: string } => {
  const today = getVnTodayKey(now);
  return { from: addDaysToDateKey(today, -14), to: addDaysToDateKey(today, 45) };
};

/** `GET /crm/appointments` (gom trang). */
export const useAppointments = (query: AppointmentListQuery = {}): QueryState<AppointmentView[]> => {
  const defaults = useMemo(() => getDefaultAppointmentWindow(), []);
  const effective = { ...query, from: query.from ?? defaults.from, to: query.to ?? defaults.to };
  const key = JSON.stringify(effective);
  const result = useQuery({
    queryKey: [...crmKeys.data, 'appointments', key],
    queryFn: ({ signal }) => scheduling.fetchAppointments(effective, signal),
    placeholderData: keepPreviousData,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, []);
};

const toSearchable = (task: DailyTask): string => `${task.customer.fullName} ${task.title} ${task.suggestion}`;

/** `GET /crm/daily-tasks` (cả 3 nhóm). `q` lọc phía giao diện (API không có tham số tìm). */
export const useDailyTasks = (query: DailyTaskQuery = {}): QueryState<DailyTask[]> => {
  const { scope, q } = query;
  const result = useQuery({
    queryKey: [...crmKeys.data, 'daily-tasks', scope ?? 'mine'],
    queryFn: ({ signal }) => scheduling.fetchDailyTasks({ scope }, signal),
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  const tasks = useMemo(() => {
    const all = result.data ?? [];
    return q && q.trim() ? all.filter((task) => includesVietnamese(toSearchable(task), q)) : all;
  }, [result.data, q]);
  return stateOf({ ...result, data: tasks }, [] as DailyTask[]);
};

/** `GET /crm/daily-tasks/summary` — số việc mỗi nhóm cho badge tab. */
export const useDailyTaskSummary = (scope?: 'mine' | 'team') => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'daily-task-summary', scope ?? 'mine'],
    queryFn: ({ signal }) => scheduling.fetchDailyTaskSummary(scope, signal),
    staleTime: DATA_STALE_MS,
    refetchInterval: NOTIFICATION_POLL_MS,
    retry: retryTransient,
  });
  return stateOf(result, { overdue: 0, today: 0, upcoming: 0 });
};

// ---------------------------------------------------------------------------------------------------------------------
// Thông báo trong app
// ---------------------------------------------------------------------------------------------------------------------

/** `GET /notifications/unread-count` — làm mới định kỳ (chưa có push, M7). */
export const useUnreadNotificationCount = (isEnabled = true): number => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'notifications', 'unread-count'],
    queryFn: ({ signal }) => scheduling.fetchUnreadCount(signal),
    enabled: isEnabled,
    refetchInterval: NOTIFICATION_POLL_MS,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return result.data ?? 0;
};

/** `GET /notifications` */
export const useNotifications = (query: { isRead?: boolean; page?: number; limit?: number } = {}, isEnabled = true) => {
  const key = JSON.stringify(query);
  const result = useQuery({
    queryKey: [...crmKeys.data, 'notifications', 'list', key],
    queryFn: ({ signal }) => scheduling.fetchNotifications(query, signal),
    enabled: isEnabled,
    placeholderData: keepPreviousData,
    refetchInterval: NOTIFICATION_POLL_MS,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_PAGE<scheduling.NotificationItem>());
};

/** Số thông báo mỗi lần tải của danh sách cuộn vô hạn (FR-38). */
export const NOTIFICATION_PAGE_SIZE = 20;

const EMPTY_NOTIFICATIONS: scheduling.NotificationItem[] = [];

/**
 * `GET /notifications` theo trang, cuộn tới cuối thì tải thêm (FR-38): dùng cho màn `/notifications` (mobile) và dropdown desktop.
 * - 20 mục mỗi trang, mới nhất trước; còn trang kế khi `meta.page < meta.totalPages`.
 * - `loadMore` KHÔNG gọi trùng: bỏ qua khi đang tải (kể cả khi gọi liên tiếp trong cùng một nhịp trước lúc render lại).
 * - Gộp các trang và loại trùng theo `id` (thông báo mới đến làm lệch trang có thể lặp mục ở biên).
 * - Lỗi giữa chừng giữ nguyên các trang đã tải: `isLoadMoreError = true`, gọi lại `loadMore` để thử lại.
 * Hook `useNotifications` cũ giữ nguyên. Đánh dấu đã đọc (`useNotificationActions`) làm tươi cả danh sách này lẫn `unread-count`
 * vì cùng nằm dưới khóa `[...crmKeys.data, 'notifications']`.
 */
export const useInfiniteNotifications = (query: { isRead?: boolean } = {}, isEnabled = true) => {
  const isReadFilter = query.isRead;
  const result = useInfiniteQuery({
    queryKey: [...crmKeys.data, 'notifications', 'infinite', isReadFilter ?? 'all'],
    queryFn: ({ pageParam, signal }) => scheduling.fetchNotifications({ isRead: isReadFilter, page: pageParam, limit: NOTIFICATION_PAGE_SIZE }, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    enabled: isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  const { fetchNextPage, hasNextPage, isFetching } = result;

  const items = useMemo<scheduling.NotificationItem[]>(() => {
    if (!result.data) return EMPTY_NOTIFICATIONS;
    const seen = new Set<string>();
    return result.data.pages.flatMap((page) => page.data).filter((item) => !seen.has(item.id) && Boolean(seen.add(item.id)));
  }, [result.data]);

  // Khóa đồng bộ: IntersectionObserver có thể báo nhiều lần trước khi React kịp cập nhật `isFetchingNextPage`.
  const isLoadingMoreRef = useRef(false);
  const loadMore = useCallback(() => {
    if (!hasNextPage || isFetching || isLoadingMoreRef.current) return;
    isLoadingMoreRef.current = true;
    void fetchNextPage().finally(() => {
      isLoadingMoreRef.current = false;
    });
  }, [fetchNextPage, hasNextPage, isFetching]);

  return {
    data: items,
    total: result.data?.pages[0]?.meta.total ?? 0,
    isLoading: result.isLoading,
    isFetching,
    isFetchingMore: result.isFetchingNextPage,
    hasMore: Boolean(hasNextPage),
    isError: result.isError,
    /** Lỗi khi tải trang kế (các trang đã tải vẫn còn). */
    isLoadMoreError: result.isFetchNextPageError,
    error: result.isError ? toApiError(result.error) : null,
    refetch: () => void result.refetch(),
    loadMore,
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// Quản trị
// ---------------------------------------------------------------------------------------------------------------------

/** `GET /users` (Quản trị). */
export const useAdminUsers = (isEnabled = true): QueryState<AdminUser[]> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'admin-users'],
    queryFn: ({ signal }) => admin.fetchAllUsers(signal),
    enabled: isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_ADMIN_USERS);
};

/** `GET /crm/tags` cho màn quản trị (có số khách). Cùng nhóm khóa `catalogs` nên làm mới cùng danh mục sau khi sửa/gộp/xóa thẻ. */
export const useAdminTags = (isEnabled = true): QueryState<AdminTag[]> => {
  const result = useQuery({
    queryKey: [...crmKeys.catalogs, 'admin-tags'],
    queryFn: ({ signal }) => admin.fetchAdminTags(signal),
    enabled: isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
    refetchOnWindowFocus: false,
  });
  return stateOf(result, EMPTY_ADMIN_TAGS);
};

/**
 * `GET /crm/persona-fields` cho màn quản trị (có id, thứ tự, cờ hệ thống, cả trường đã tắt). Cùng nhóm khóa `catalogs` với
 * `persona-fields` nên sau khi sửa/sắp xếp, cả màn này lẫn form chân dung/bộ lọc đều được làm mới.
 */
export const useAdminPersonaFields = (isEnabled = true): QueryState<AdminPersonaField[]> => {
  const result = useQuery({
    queryKey: [...crmKeys.catalogs, 'admin-persona-fields'],
    queryFn: ({ signal }) => admin.fetchAdminPersonaFields(signal),
    enabled: isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
    refetchOnWindowFocus: false,
  });
  return stateOf(result, EMPTY_ADMIN_PERSONA_FIELDS);
};

/** `GET /teams/:id/members` — phân trang + tìm theo tên; giữ trang cũ khi đổi trang/tìm để danh sách không nhấp nháy. */
export const useTeamMembers = (teamId: string | null, query: admin.TeamMembersQuery): QueryState<Paginated<TeamMember>> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'team-members', teamId, query.page, query.limit, query.q ?? ''],
    queryFn: ({ signal }) => admin.fetchTeamMembers(teamId as string, query, signal),
    enabled: Boolean(teamId),
    placeholderData: keepPreviousData,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_PAGE());
};

/** `GET /crm/deleted-customers` (Quản trị) — khách đã xóa mềm; giữ trang cũ khi đổi trang để không nhấp nháy. Làm mới sau mọi thao tác ghi (`crmKeys.data`). */
export const useDeletedCustomers = (query: DeletedCustomerQuery, isEnabled = true): QueryState<Paginated<DeletedCustomerItem>> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'deleted-customers', query.page, query.limit, query.q ?? ''],
    queryFn: ({ signal }) => customerApi.fetchDeletedCustomers(query, signal),
    enabled: isEnabled,
    placeholderData: keepPreviousData,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_PAGE());
};

/** `GET /crm/projects?isDeleted=true` (Quản trị) — dự án đã xóa mềm. */
export const useDeletedProjects = (isEnabled = true) => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'deleted-projects'],
    queryFn: ({ signal }) => catalogApi.fetchProjects({ isDeleted: true }, signal),
    enabled: isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, [] as Awaited<ReturnType<typeof catalogApi.fetchProjects>>);
};

/** `GET /crm/projects` kèm `customerCount` (số khách quan tâm) cho trang Dự án. */
export const useProjectsWithCounts = (): QueryState<Map<string, number>> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'project-counts'],
    queryFn: async ({ signal }) => {
      const rows = await catalogApi.fetchAllPages<{ id: string; customerCount: number }>('/crm/projects', {}, signal);
      return new Map(rows.map((row) => [row.id, row.customerCount]));
    },
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, new Map<string, number>());
};

// ---------------------------------------------------------------------------------------------------------------------
// Hàm ghi
// ---------------------------------------------------------------------------------------------------------------------

/** Làm mới toàn bộ dữ liệu nghiệp vụ (và danh mục nếu thao tác quản trị đổi danh mục). */
export const invalidateCrm = async (queryClient: QueryClient, options: { shouldIncludeCatalogs?: boolean } = {}): Promise<void> => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: crmKeys.data }),
    // Người được mời loại người đã trong nhóm -> làm mới sau mỗi thao tác ghi (khóa nằm ngoài `crmKeys.data` theo kiến trúc).
    queryClient.invalidateQueries({ queryKey: CARE_TEAM_INVITEES_KEY }),
    options.shouldIncludeCatalogs ? queryClient.invalidateQueries({ queryKey: crmKeys.catalogs }) : Promise.resolve(),
  ]);
};

/** Hàm ghi (tên theo endpoint tài liệu 05) — bất đồng bộ, trả `ApiResult`. */
export const useCrmApi = (): CrmApi => {
  const queryClient = useQueryClient();
  const fieldMap = usePersonaFieldMap();
  const fieldMapRef = useRef(fieldMap);
  fieldMapRef.current = fieldMap;
  return useMemo(
    () =>
      createHttpCrmApi({
        // Danh mục chỉ làm mới khi thao tác quản trị/thẻ mới đổi danh mục ().
        invalidate: (options) => invalidateCrm(queryClient, options),
        getPersonaFields: () => fieldMapRef.current,
      }),
    [queryClient],
  );
};

/**
 * Thao tác với hộp thông báo (đánh dấu đã đọc). Nhẹ: KHÔNG kéo danh mục như `useCrmApi` nên dùng được ở header của mọi trang.
 * Sau khi ghi, làm mới danh sách + số chưa đọc.
 */
export const useNotificationActions = () => {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = () => queryClient.invalidateQueries({ queryKey: [...crmKeys.data, 'notifications'] });
    return {
      markRead: async (id: string, isRead: boolean) => {
        const result = await toResult(() => scheduling.patchNotificationRead(id, isRead));
        if (result.ok) await refresh();
        return result;
      },
      markAllRead: async () => {
        const result = await toResult(() => scheduling.patchAllNotificationsRead());
        if (result.ok) await refresh();
        return result;
      },
    };
  }, [queryClient]);
};

// ---------------------------------------------------------------------------------------------------------------------
// Workflow chăm sóc khách (W9/W10)
// ---------------------------------------------------------------------------------------------------------------------

const EMPTY_WORKFLOWS: CareWorkflow[] = [];
const EMPTY_WORKFLOW_NAMES: ReadonlyMap<string, string> = new Map();
/** Hướng dẫn (prompt + file mẫu) gần như bất biến trong một phiên. */
const WORKFLOW_GUIDE_STALE_MS = 10 * 60 * 1000;

/** `GET /crm/workflows` — workflow CỦA TÔI (mới cập nhật trước; mặc định ẩn đã lưu trữ). */
export const useWorkflows = (status?: WorkflowStatus, isEnabled = true): QueryState<CareWorkflow[]> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'workflows', status ?? 'visible'],
    queryFn: async ({ signal }) => (await workflowApi.fetchWorkflows(status, signal)).data,
    enabled: isEnabled,
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, EMPTY_WORKFLOWS);
};

/** `GET /crm/workflows/:id` — thông tin + bản hiện hành + bản xem trước + danh sách bản. 404 khi không phải của tôi (`data` null). */
export const useWorkflow = (workflowId: string | null | undefined): QueryState<WorkflowDetail | null> => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'workflow', workflowId],
    queryFn: ({ signal }) => workflowApi.fetchWorkflow(workflowId as string, signal),
    enabled: Boolean(workflowId),
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  return stateOf(result, null);
};

/** `GET /crm/workflows/guide` — prompt chuyển đổi và danh sách file hướng dẫn. */
export const useWorkflowGuide = (isEnabled = true): QueryState<WorkflowGuideDto | null> => {
  const result = useQuery({
    queryKey: [...crmKeys.catalogs, 'workflow-guide'],
    queryFn: ({ signal }) => workflowApi.fetchWorkflowGuide(signal),
    enabled: isEnabled,
    staleTime: WORKFLOW_GUIDE_STALE_MS,
    retry: retryTransient,
    refetchOnWindowFocus: false,
  });
  return stateOf(result, null);
};

/**
 * `GET /crm/customers/:id/workflow` — bản đang chạy, tiến độ, bước kế, `canEdit` (phụ trách chính), `canAct` (chủ workflow).
 * Ai xem được khách cũng đọc được; `data` null khi đang tải hoặc lỗi (404 ngoài phạm vi).
 */
export const useCustomerWorkflow = (customerId: string | null | undefined): QueryState<CustomerWorkflowView | null> & { isNotFound: boolean } => {
  const result = useQuery({
    queryKey: [...crmKeys.data, 'customer-workflow', customerId],
    queryFn: ({ signal }) => workflowApi.fetchCustomerWorkflow(customerId as string, signal),
    enabled: Boolean(customerId),
    staleTime: DATA_STALE_MS,
    retry: retryTransient,
  });
  const state = stateOf(result, null);
  return { ...state, isNotFound: Boolean(state.error && isNotFoundError(state.error)) };
};

/**
 * Bảng id -> tên cho workflow CỦA TÔI. Danh sách khách chỉ mang `agentCare.workflowId` và backend không lộ tên workflow của người khác,
 * nên workflow của người khác không có trong bảng: UI hiện nhãn chung thay vì đoán.
 */
export const useWorkflowNames = (): ReadonlyMap<string, string> => {
  const { data } = useWorkflows();
  return useMemo(() => (data.length === 0 ? EMPTY_WORKFLOW_NAMES : new Map(data.map((workflow) => [workflow.id, workflow.name]))), [data]);
};

/**
 * Thao tác ghi workflow ở màn "Cài đặt workflow". Nhẹ như `useNotificationActions`: KHÔNG kéo danh mục (`useCrmApi` nạp dự án/trường chân dung
 * mà màn này không dùng). Ghi xong luôn làm mới dữ liệu CRM, kể cả khi lỗi, để màn khớp với trạng thái thật ở máy chủ.
 */
export const useWorkflowActions = () => {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const write = async <T,>(run: () => Promise<T>) => {
      const result = await toResult(run);
      await invalidateCrm(queryClient);
      return result;
    };
    return {
      uploadWorkflow: (file: File) => write(() => workflowApi.postWorkflow(file)),
      uploadWorkflowVersion: (workflowId: string, file: File) => write(() => workflowApi.postWorkflowVersion(workflowId, file)),
      publishWorkflow: (workflowId: string) => write(() => workflowApi.postWorkflowPublish(workflowId)),
      archiveWorkflow: (workflowId: string) => write(() => workflowApi.postWorkflowArchive(workflowId)),
    };
  }, [queryClient]);
};

/** Khóa cache của `useCustomerWorkflow`: dùng chung để cập nhật lạc quan đúng bản ghi. */
const customerWorkflowKey = (customerId: string) => [...crmKeys.data, 'customer-workflow', customerId] as const;

/**
 * Ghi theo dõi workflow trên MỘT khách (`PUT agent-care`): bật/tắt, chọn workflow, chuyển bản. Có Optimistic UI cho công tắc
 * (chỉ đổi `enabled`) vì đây là thao tác lặp, nhẹ, dễ hoàn tác. Lỗi (vd 403 không phải phụ trách chính) -> khôi phục bản cũ.
 * Đổi workflow/chuyển bản KHÔNG cập nhật lạc quan: tiến độ mới (nút đầu, bước kế) chỉ backend mới biết, nên chờ phản hồi thật.
 * Xong luôn làm mới dữ liệu CRM (kể cả lỗi) để màn khớp với máy chủ.
 */
export const useAgentCareMutations = (customerId: string) => {
  const queryClient = useQueryClient();
  const key = customerWorkflowKey(customerId);
  const unwrap = async <T,>(run: () => Promise<T>): Promise<T> => {
    const result = await toResult(run);
    if (!result.ok) throw new CrmApiException(result.error);
    return result.data;
  };
  const setAgentCare = useMutation({
    mutationFn: (input: SetAgentCareInput) => unwrap(() => workflowApi.putAgentCare(customerId, input)),
    onMutate: async (input) => {
      const previous = queryClient.getQueryData<CustomerWorkflowView>(key);
      // Chỉ công tắc thuần (không đổi workflow) mới đáng cập nhật lạc quan.
      if (previous && input.enabled !== undefined && input.workflowId === undefined) {
        await queryClient.cancelQueries({ queryKey: key });
        queryClient.setQueryData<CustomerWorkflowView>(key, {
          ...previous,
          agentCare: { ...previous.agentCare, enabled: input.enabled },
          // Tắt: tiến độ đóng ngay. Bật: giữ nguyên, tiến độ mới do backend dựng rồi làm mới.
          ...(input.enabled ? {} : { state: { kind: 'OFF' as const }, progress: null, nextNodes: [] }),
        });
      }
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => invalidateCrm(queryClient),
  });
  const switchVersion = useMutation({
    mutationFn: (version?: number) => unwrap(() => workflowApi.postSwitchWorkflowVersion(customerId, version)),
    onSettled: () => invalidateCrm(queryClient),
  });
  return { setAgentCare, switchVersion };
};

/** Thao tác hàng loạt theo dõi workflow (danh sách khách): trả báo cáo theo từng khách, nhẹ như `useWorkflowActions`. */
export const useBulkAgentCareActions = () => {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const write = async <T,>(run: () => Promise<T>) => {
      const result = await toResult(run);
      await invalidateCrm(queryClient);
      return result;
    };
    return {
      assignWorkflow: (customerIds: string[], workflowId: string) => write(async () => toBulkAgentCareReport(await care.postBulkOperation({ type: 'ASSIGN_WORKFLOW', customerIds, workflowId }))),
      setAgentCare: (customerIds: string[], enabled: boolean) => write(async () => toBulkAgentCareReport(await care.postBulkOperation({ type: 'SET_AGENT_CARE', customerIds, enabled }))),
    };
  }, [queryClient]);
};

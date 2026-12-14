/**
 * Hàm GHI của lớp truy cập dữ liệu CRM gọi API thật (thay `mockCrmApi` cho các màn đã nối).
 * Tên hàm bám endpoint tài liệu 05; mỗi hàm trả `Promise<ApiResult<T>>` (`ok` hoặc `error` đã chuẩn hóa tiếng Việt).
 * Sau mỗi thao tác ghi thành công: làm mới dữ liệu đang hiển thị (`invalidate`). Backend là nguồn sự thật về quyền.
 */
import type { PersonaFieldDefinition } from '@crm/types/crm';
import * as admin from './http/adminApi';
import * as care from './http/careApi';
import type { BulkResult } from './http/careApi';
import { toResult } from './http/crmHttp';
import { toApiError } from './http/crmErrors';
import * as customerApi from './http/customerApi';
import * as scheduling from './http/schedulingApi';
import * as workflowApi from './http/workflowApi';
import { toBulkAgentCareReport } from './http/workflowMappers';
import type { BulkAgentCareReport, SetAgentCareInput } from '@crm/workflows/types';
import type {
  ApiResult,
  BulkOperation,
  CareLogView,
  CreateAppointmentInput,
  CreateCareLogInput,
  CreateCustomerInput,
  CriteriaPatch,
  CustomerDetail,
  PersonaValueInput,
  UpdateCustomerInput,
  UpdateStatusResult,
  AppointmentView,
} from './types';

export interface HttpCrmApiDependencies {
  /** Làm mới dữ liệu đang hiển thị sau khi ghi. */
  invalidate: (options: { shouldIncludeCatalogs?: boolean }) => Promise<void> | void;
  getPersonaFields: () => ReadonlyMap<string, PersonaFieldDefinition>;
}

export interface SaveProfileInput {
  version: number;
  profile?: Omit<UpdateCustomerInput, 'version'>;
  nationalId?: string;
  personaValues?: PersonaValueInput[];
}

export const createHttpCrmApi = ({ invalidate, getPersonaFields }: HttpCrmApiDependencies) => {
  /**
   * Bọc một thao tác ghi: kết quả `ApiResult`. LUÔN làm mới dữ liệu sau khi ghi (kể cả lỗi): 409 `VERSION_CONFLICT` cần version mới,
   * và thao tác nhiều bước (`saveCustomerProfile`) có thể đã ghi một phần trước khi lỗi. Làm mới KHÔNG reset form đang nhập
   * (form giữ state riêng, chỉ dữ liệu hiển thị/`version` được tải lại).
   */
  const write = async <T>(run: () => Promise<T>, options: { shouldIncludeCatalogs?: boolean } = {}): Promise<ApiResult<T>> => {
    const result = await toResult(run);
    await invalidate(options);
    return result;
  };

  const primaryOf = (members: { user: { id: string }; role: string }[]): string | null => members.find((member) => member.role === 'PRIMARY')?.user.id ?? null;

  return {
    // --- Khách ----------------------------------------------------------------------------------------------------
    createCustomer: (input: CreateCustomerInput) => write(() => customerApi.postCustomer(input)),
    updateCustomer: (customerId: string, input: UpdateCustomerInput) => write(() => customerApi.patchCustomer(customerId, input)),
    updateCustomerStatus: (customerId: string, body: { statusId: string; version: number; reason?: string }): Promise<ApiResult<UpdateStatusResult>> => write(() => customerApi.patchStatus(customerId, body)),
    updateCustomerCriteria: (customerId: string, body: { version: number; criteria: CriteriaPatch }) => write(() => customerApi.patchCriteria(customerId, body.version, body.criteria)),
    putNationalId: (customerId: string, nationalId: string) => write(() => customerApi.putNationalIdValue(customerId, nationalId)),
    deleteNationalId: (customerId: string) => write(() => customerApi.deleteNationalIdValue(customerId)),
    /** Lấy số đầy đủ: server kiểm phạm vi + ghi audit `PHONE_VIEWED` (không lưu số). Không làm mới danh sách. */
    createPhoneView: (customerId: string, purpose: 'VIEW' | 'CALL' | 'COPY' = 'VIEW') => toResult(() => customerApi.postPhoneView(customerId, purpose)),
    createNationalIdView: (customerId: string) => toResult(() => customerApi.postNationalIdView(customerId)),

    /**
     * Lưu hồ sơ + chân dung theo thứ tự hồ sơ -> chân dung -> CCCD (mỗi bước cần/đổi version riêng nên KHÔNG nguyên tử như mock).
     * Dừng ở bước lỗi đầu tiên và báo lỗi; các bước trước đó đã được lưu nên dữ liệu luôn được làm mới (xem `write`).
     */
    saveCustomerProfile: (customerId: string, input: SaveProfileInput) =>
      write(async () => {
        let version = input.version;
        if (input.profile) {
          const detail = await customerApi.patchCustomer(customerId, { ...input.profile, version });
          version = detail.version;
        }
        if (input.personaValues && input.personaValues.length > 0) {
          const result = await customerApi.patchPersona(customerId, version, input.personaValues, getPersonaFields());
          version = result.version;
        }
        if (input.nationalId?.trim()) await customerApi.putNationalIdValue(customerId, input.nationalId.trim());
        return { version };
      }),

    /** Xóa mềm một khách (nên chỉ gọi cho khách "Bỏ" mà `permissions.canDelete`). */
    deleteCustomer: (customerId: string, reason: string) => write(() => customerApi.deleteCustomerById(customerId, reason)),
    /** Khôi phục khách đã xóa mềm (chỉ Quản trị). */
    restoreCustomer: (customerId: string) => write(() => customerApi.postCustomerRestoration(customerId)),
    /** Xóa VĨNH VIỄN khách đã xóa mềm (chỉ Quản trị, không hoàn tác). */
    purgeDeletedCustomer: (customerId: string) => write(() => customerApi.deletePurgeCustomer(customerId)),

    // --- Nhóm chăm sóc ----------------------------------------------------------------------------------------------
    addCareTeamMembers: (customerId: string, body: { userIds: string[]; primaryUserId?: string }) => write(() => care.postCareTeamMembers(customerId, body)),
    removeCareTeamMember: (customerId: string, userId: string) => write(() => care.deleteCareTeamMember(customerId, userId)),

    // --- Nhật ký + ảnh ----------------------------------------------------------------------------------------------
    createCareLog: (customerId: string, input: CreateCareLogInput, primaryUserId: string | null = null): Promise<ApiResult<CareLogView>> => write(() => care.postCareLog(customerId, input, primaryUserId)),
    updateCareLog: (customerId: string, logId: string, body: Parameters<typeof care.patchCareLog>[2], primaryUserId: string | null = null) => write(() => care.patchCareLog(customerId, logId, body, primaryUserId)),
    deleteCareLog: (customerId: string, logId: string, reason?: string) => write(() => care.deleteCareLog(customerId, logId, reason)),
    /** Tải ảnh lên trước khi lưu ghi chú. Không làm mới danh sách (ảnh chưa gắn). */
    uploadCareLogAttachment: (customerId: string, file: File, signal?: AbortSignal) => toResult(() => care.uploadCareLogAttachment(customerId, file, signal)),
    deleteCareLogAttachment: (customerId: string, attachmentId: string) => toResult(() => care.deleteCareLogAttachment(customerId, attachmentId)),
    /** Gỡ ảnh khỏi nhật ký ĐÃ LƯU (backend kiểm quyền sửa nhật ký: tác giả/Quản trị/Quản lý trong phạm vi) và làm mới nhật ký + lịch sử. */
    removeSavedCareLogAttachment: (customerId: string, attachmentId: string) => write(() => care.deleteCareLogAttachment(customerId, attachmentId)),

    // --- Lịch hẹn ----------------------------------------------------------------------------------------------------
    createAppointment: (input: CreateAppointmentInput): Promise<ApiResult<AppointmentView>> => write(() => scheduling.postAppointment(input)),
    updateAppointment: (appointmentId: string, body: Parameters<typeof scheduling.patchAppointment>[1]): Promise<ApiResult<AppointmentView>> => write(() => scheduling.patchAppointment(appointmentId, body)),
    updateAppointmentStatus: (appointmentId: string, status: 'DONE' | 'CANCELED' | 'SCHEDULED', extras: { version?: number; outcome?: string; createCareLog?: boolean } = {}) =>
      write(() => scheduling.patchAppointmentStatus(appointmentId, { status, ...extras })),
    deleteAppointment: (appointmentId: string) => write(() => scheduling.deleteAppointment(appointmentId)),

    // --- Hàng loạt, thẻ ----------------------------------------------------------------------------------------------
    bulkOperation: (operation: BulkOperation): Promise<ApiResult<BulkResult>> => write(() => care.postBulkOperation(operation)),
    // --- Workflow chăm sóc (W9/W10) -------------------------------------------------------------------------------------
    uploadWorkflow: (file: File) => write(() => workflowApi.postWorkflow(file)),
    uploadWorkflowVersion: (workflowId: string, file: File) => write(() => workflowApi.postWorkflowVersion(workflowId, file)),
    publishWorkflow: (workflowId: string) => write(() => workflowApi.postWorkflowPublish(workflowId)),
    archiveWorkflow: (workflowId: string) => write(() => workflowApi.postWorkflowArchive(workflowId)),
    /** Bật/tắt theo dõi, chọn workflow, tự gửi trên MỘT khách (chỉ phụ trách chính). */
    setCustomerAgentCare: (customerId: string, input: SetAgentCareInput) => write(() => workflowApi.putAgentCare(customerId, input)),
    switchCustomerWorkflowVersion: (customerId: string, version?: number) => write(() => workflowApi.postSwitchWorkflowVersion(customerId, version)),
    /** Hàng loạt: từng khách không làm được vào `skipped` kèm mã lý do (không phải lỗi cả lô). */
    bulkAssignWorkflow: (customerIds: string[], workflowId: string): Promise<ApiResult<BulkAgentCareReport>> =>
      write(async () => toBulkAgentCareReport(await care.postBulkOperation({ type: 'ASSIGN_WORKFLOW', customerIds, workflowId }))),
    bulkSetAgentCare: (customerIds: string[], input: { enabled: boolean }): Promise<ApiResult<BulkAgentCareReport>> =>
      write(async () => toBulkAgentCareReport(await care.postBulkOperation({ type: 'SET_AGENT_CARE', customerIds, enabled: input.enabled }))),

    createTag: (body: { name: string; category: string }) => write(() => admin.createTag(body), { shouldIncludeCatalogs: true }),
    // Sửa/gộp/xóa thẻ đổi cả danh mục `tags` (bộ lọc, gắn hàng loạt, form chân dung) lẫn thẻ gắn trên khách -> làm mới cả danh mục và dữ liệu.
    updateTag: (id: string, body: admin.TagPatchBody) => write(() => admin.patchTag(id, body), { shouldIncludeCatalogs: true }),
    mergeTag: (id: string, mergeIntoId: string) => write(() => admin.mergeTag(id, mergeIntoId), { shouldIncludeCatalogs: true }),
    deleteTag: (id: string) => write(() => admin.deleteTag(id), { shouldIncludeCatalogs: true }),

    // --- Trường chân dung (Quản trị, FR-41) --------------------------------------------------------------------------
    // Đổi cấu hình trường đổi cả form chân dung/bộ lọc (danh mục `persona-fields`) lẫn độ đầy đủ của khách -> làm mới cả danh mục và dữ liệu.
    updatePersonaField: (id: string, body: admin.PersonaFieldPatchBody) => write(() => admin.patchPersonaField(id, body), { shouldIncludeCatalogs: true }),
    createPersonaField: (body: admin.PersonaFieldCreateBody) => write(() => admin.postPersonaField(body), { shouldIncludeCatalogs: true }),
    deletePersonaField: (id: string) => write(() => admin.deletePersonaField(id), { shouldIncludeCatalogs: true }),
    reorderPersonaFields: (items: admin.PersonaFieldOrderItem[]) => write(() => admin.putPersonaFieldOrder(items), { shouldIncludeCatalogs: true }),

    // --- Quản trị -----------------------------------------------------------------------------------------------------
    createProject: (body: admin.ProjectBody) => write(() => admin.postProject(body), { shouldIncludeCatalogs: true }),
    updateProject: (id: string, body: admin.ProjectBody) => write(() => admin.patchProject(id, body), { shouldIncludeCatalogs: true }),
    deleteProject: (id: string) => write(() => admin.deleteProject(id), { shouldIncludeCatalogs: true }),
    restoreProject: (id: string) => write(() => admin.postProjectRestoration(id), { shouldIncludeCatalogs: true }),
    createCatalogItem: (endpoint: admin.CatalogEndpoint, body: Record<string, unknown>) => write(() => admin.createCatalogItem(endpoint, body), { shouldIncludeCatalogs: true }),
    updateCatalogItem: (endpoint: admin.CatalogEndpoint, id: string, body: Record<string, unknown>) => write(() => admin.updateCatalogItem(endpoint, id, body), { shouldIncludeCatalogs: true }),
    deleteCatalogItem: (endpoint: admin.CatalogEndpoint, id: string) => write(() => admin.deleteCatalogItem(endpoint, id), { shouldIncludeCatalogs: true }),
    createUser: (body: Parameters<typeof admin.postUser>[0]) => write(() => admin.postUser(body), { shouldIncludeCatalogs: true }),
    updateUserStatus: (id: string, status: 'ACTIVE' | 'BLOCKED') => write(() => admin.patchUserStatus(id, status), { shouldIncludeCatalogs: true }),
    updateUserRoles: (id: string, roles: Parameters<typeof admin.patchUserRoles>[1]) => write(() => admin.patchUserRoles(id, roles), { shouldIncludeCatalogs: true }),
    updateUserTeams: (id: string, teamIds: string[]) => write(() => admin.patchUserTeams(id, teamIds), { shouldIncludeCatalogs: true }),
    addTeamMember: (teamId: string, userId: string) => write(() => admin.postTeamMember(teamId, userId), { shouldIncludeCatalogs: true }),
    removeTeamMember: (teamId: string, userId: string) => write(() => admin.deleteTeamMember(teamId, userId), { shouldIncludeCatalogs: true }),
    createTeam: (body: Parameters<typeof admin.postTeam>[0]) => write(() => admin.postTeam(body), { shouldIncludeCatalogs: true }),
    updateTeam: (id: string, body: Parameters<typeof admin.patchTeam>[1]) => write(() => admin.patchTeam(id, body), { shouldIncludeCatalogs: true }),
    deleteTeam: (id: string) => write(() => admin.deleteTeam(id), { shouldIncludeCatalogs: true }),
    updateSettings: (body: Parameters<typeof admin.patchCrmSettings>[0]) => write(() => admin.patchCrmSettings(body), { shouldIncludeCatalogs: true }),

    /** Chỉ để test/suy ra phụ trách chính từ nhóm chăm sóc trả về. */
    primaryOf,
  };
};

export type CrmApi = ReturnType<typeof createHttpCrmApi>;
export { toApiError };
export type { CustomerDetail };

import { describe, expect, it } from 'vitest';
import type { PersonaFieldDefinition } from '@crm/types/crm';
import { buildCareLogBody } from './careApi';
import { toArea, toPersonaField, toProject, toStatusTone } from './catalogMappers';
import { toAppointment, toCareLog, toDailyTask, toCustomerDetail, toCustomerPersona, toDeletedCustomer, toHistoryEntry, toPersonaValueBody } from './customerMappers';
import { buildCustomerListParams, buildCustomerFilterParams, normalizeSearchTerm } from './customerQuery';
import { cleanParams } from './crmHttp';
import { toProjectBody } from './projectBody';
import type { CareLogDto, CustomerDetailDto, PersonaFieldDto } from './dto';

const STATUS = { id: 's1', code: 'NOT_CONTACTED', label: 'Chưa tiếp cận', listGroup: 'NOT_CONTACTED' as const, color: 'gray' };

const detailDto = (overrides: Partial<CustomerDetailDto> = {}): CustomerDetailDto => ({
  id: 'c1',
  customerCode: 'KH-000001',
  fullName: 'Nguyễn Văn An',
  phoneMasked: '0912 ••• 678',
  status: STATUS,
  source: null,
  projects: [],
  area: null,
  tags: [],
  progress: 25,
  criteriaDone: { demand: true, motivation: false, finance: false, timing: false },
  primaryAssignee: { id: 'u1', displayName: 'Hạnh' },
  careTeamSize: 2,
  nextAppointmentAt: null,
  lastCareLogAt: null,
  lastUpdatedAt: '2026-10-24T01:00:00.000Z',
  personaCompleteness: 10,
  email: null,
  canViewPhone: true,
  criteria: {
    demand: { isDone: true, description: 'Cần 2PN', updatedAt: null, updatedBy: null },
    motivation: { isDone: false, description: '', updatedAt: null, updatedBy: null },
    finance: { isDone: false, description: '', updatedAt: null, updatedBy: null },
    timing: { isDone: false, description: '', updatedAt: null, updatedBy: null },
  },
  careTeam: [
    { user: { id: 'u1', displayName: 'Hạnh', role: 'STAFF', isLocked: false }, role: 'PRIMARY', addedAt: 't', addedBy: null },
    { user: { id: 'u2', displayName: 'Minh', role: 'MANAGER', isLocked: true }, role: 'MEMBER', addedAt: 't', addedBy: { id: 'u1', displayName: 'Hạnh' } },
  ],
  nationalIdMasked: '••••1234',
  hasNationalId: true,
  canRevealNationalId: false,
  dataConsent: { status: 'UNKNOWN', method: null, recordedBy: null, recordedAt: null, note: null },
  lastUpdatedBy: null,
  createdAt: '2026-10-20T01:00:00.000Z',
  createdBy: null,
  createdVia: 'WEB',
  nextActionSuggestions: [],
  permissions: { canEdit: true, canManageCareTeam: false, canSetInitialPrimary: false, canDelete: false },
  version: 3,
  ...overrides,
});

describe('toCustomerDetail', () => {
  it('map email null -> chuỗi rỗng, người hệ thống khi thiếu, quyền theo response + canRevealNationalId ở cấp trên', () => {
    const detail = toCustomerDetail(detailDto());
    expect(detail.email).toBe('');
    expect(detail.createdBy.displayName).toBe('Hệ thống');
    expect(detail.version).toBe(3);
    expect(detail.permissions).toMatchObject({ canEdit: true, canManageCareTeam: false, canSetInitialPrimary: false, canDelete: false, canRevealNationalId: false });
    expect(detail.permissions).not.toHaveProperty('canChangePrimary');
    expect(detail.permissions).not.toHaveProperty('canReviewJoinRequests');
    expect(detail.status.tone).toBe('gray');
  });

  it('customerCode và phoneMasked: giữ nguyên; khách chưa có SĐT -> phoneMasked null, vẫn có mã', () => {
    const detail = toCustomerDetail(detailDto());
    expect(detail).toMatchObject({ customerCode: 'KH-000001', phoneMasked: '0912 ••• 678' });
    const noPhone = toCustomerDetail(detailDto({ phoneMasked: null }));
    expect(noPhone.phoneMasked).toBeNull();
    expect(noPhone.customerCode).toBe('KH-000001');
    expect(toCustomerDetail(detailDto({ customerCode: null })).customerCode).toBeNull();
  });

  it('canSetInitialPrimary đi từ response (không còn suy ra từ vai trò người xem)', () => {
    expect(toCustomerDetail(detailDto({ permissions: { canEdit: true, canManageCareTeam: true, canSetInitialPrimary: true, canDelete: false } })).permissions.canSetInitialPrimary).toBe(true);
    expect(toCustomerDetail(detailDto()).permissions.canSetInitialPrimary).toBe(false);
  });

  it('FR-30/FR-31: `ownerManagers`, `creator` đi từ response; backend cũ thiếu thì rỗng/null; cờ quyền chủ khách không bị suy lại', () => {
    const detail = toCustomerDetail(
      detailDto({
        ownerManagers: [{ userId: 'mg1', fullName: 'Quản lý A', role: 'MANAGER' }],
        creator: { userId: 'cr1', fullName: 'Người tạo', role: 'STAFF' },
        canRevealNationalId: true,
        permissions: { canEdit: true, canManageCareTeam: true, canSetInitialPrimary: false, canDelete: true },
      }),
    );
    expect(detail.ownerManagers).toEqual([{ userId: 'mg1', fullName: 'Quản lý A', role: 'MANAGER' }]);
    expect(detail.creator).toEqual({ userId: 'cr1', fullName: 'Người tạo', role: 'STAFF' });
    expect(detail.permissions).toMatchObject({ canManageCareTeam: true, canDelete: true, canRevealNationalId: true });
    const legacy = toCustomerDetail(detailDto());
    expect(legacy.ownerManagers).toEqual([]);
    expect(legacy.creator).toBeNull();
  });

  it('FR-31 (T-59): người tạo trong careTeam thì backend trả `creator = null` nhưng `createdBy` có giá trị; mapper giữ cả hai (FE nhận người tạo bằng createdBy.id)', () => {
    const detail = toCustomerDetail(detailDto({ createdBy: { id: 'u2', displayName: 'Minh' }, creator: null }));
    expect(detail.createdBy).toEqual({ id: 'u2', displayName: 'Minh' });
    expect(detail.creator).toBeNull();
    expect(detail.careTeam.map((member) => member.user.id)).toContain(detail.createdBy.id);
  });

  it('chức danh thành viên lấy từ careTeam[].user.role; isLocked giữ nguyên', () => {
    const detail = toCustomerDetail(detailDto());
    expect(detail.careTeam[0].user).toMatchObject({ jobTitle: 'Nhân viên kinh doanh', isLocked: false });
    expect(detail.careTeam[1].user).toMatchObject({ jobTitle: 'Quản lý', isLocked: true });
  });

  it('user.role vắng (undefined) hoặc null -> chức danh rỗng, không ném lỗi', () => {
    const detail = toCustomerDetail(
      detailDto({
        careTeam: [
          { user: { id: 'u1', displayName: 'Hạnh' }, role: 'PRIMARY', addedAt: 't', addedBy: null },
          { user: { id: 'u2', displayName: 'Minh', role: null }, role: 'MEMBER', addedAt: 't', addedBy: null },
        ],
      }),
    );
    expect(detail.careTeam.map((member) => member.user.jobTitle)).toEqual(['', '']);
    expect(detail.careTeam[0].user).not.toHaveProperty('isLocked');
  });
});

describe('toDeletedCustomer', () => {
  const base = { ...detailDto(), deletedAt: '2026-10-28T03:00:00.000Z', deletedBy: { id: 'a', displayName: 'Admin' }, anonymizedAt: null, deleteReason: 'Khách trùng', purgeInProgress: false };

  it('giữ thông tin xóa và cờ purgeInProgress; khách ẩn danh hóa có lý do null', () => {
    const normal = toDeletedCustomer(base);
    expect(normal).toMatchObject({ id: 'c1', deletedBy: { id: 'a', displayName: 'Admin' }, deleteReason: 'Khách trùng', purgeInProgress: false });
    const anonymized = toDeletedCustomer({ ...base, deletedBy: null, anonymizedAt: '2026-10-29T00:00:00.000Z', deleteReason: null, purgeInProgress: true });
    expect(anonymized).toMatchObject({ deletedBy: null, deleteReason: null, purgeInProgress: true });
  });
});

describe('toCareLog / toAppointment / toHistoryEntry', () => {
  const careLogDto: CareLogDto = {
    id: 'l1',
    customerId: 'c1',
    author: { id: 'u1', displayName: 'Hạnh' },
    occurredAt: 't',
    content: 'Đã gọi',
    attachments: [{ id: 'a1', thumbUrl: 'https://s3/x', url: 'https://s3/x?sig', mimeType: 'image/png', size: 10 }],
    contactChannel: 'CALL',
    contactResult: null,
    nextAction: { suggestion: null, dueAt: '2026-10-30T02:00:00.000Z', appointmentId: null },
    source: 'MANUAL',
    editedAt: null,
    canEdit: true,
  };

  it('dấu "Chính" chỉ khi tác giả là phụ trách chính hiện tại; ảnh dùng signed URL; gợi ý rỗng -> chuỗi rỗng', () => {
    const log = toCareLog(careLogDto, 'u1');
    expect(log.isPrimaryAuthor).toBe(true);
    expect(toCareLog(careLogDto, 'u2').isPrimaryAuthor).toBe(false);
    expect(toCareLog(careLogDto, null).isPrimaryAuthor).toBe(false);
    expect(log.images[0].src).toBe('https://s3/x?sig');
    expect(log.attachmentIds).toEqual(['a1']);
    expect(log.nextAction).toMatchObject({ suggestion: '', dueAt: '2026-10-30T02:00:00.000Z' });
  });

  it('lịch hẹn giữ version + canDelete; loại ký cọc là DEPOSIT_CONTRACT', () => {
    const appointment = toAppointment({
      id: 'p1',
      customer: { id: 'c1', fullName: 'An', phoneMasked: '0912 ••• 678', status: STATUS },
      type: 'DEPOSIT_CONTRACT',
      title: '',
      startAt: 't',
      endAt: null,
      location: '',
      note: '',
      assignee: { id: 'u1', displayName: 'Hạnh' },
      remindBeforeMinutes: [60],
      status: 'SCHEDULED',
      completedAt: null,
      outcome: null,
      createdBy: { id: 'u1', displayName: 'Hạnh' },
      version: 4,
      canDelete: true,
    });
    expect(appointment).toMatchObject({ version: 4, canDelete: true, type: 'DEPOSIT_CONTRACT' });
    expect(appointment.customer.phoneMasked).toBe('0912 ••• 678');
  });

  it('aiSource của lịch do agent tạo đi nguyên qua mapper; thiếu (lịch nhân viên, backend cũ) thành null', () => {
    const dto = {
      id: 'p1',
      customer: { id: 'c1', fullName: 'An', phoneMasked: null, status: STATUS },
      type: 'SITE_VISIT' as const,
      title: '',
      startAt: 't',
      endAt: null,
      location: '',
      note: '',
      assignee: { id: 'u1', displayName: 'Hạnh' },
      remindBeforeMinutes: [],
      status: 'SCHEDULED' as const,
      completedAt: null,
      outcome: null,
      createdBy: { id: 'u1', displayName: 'Hạnh' },
      version: 0,
      canDelete: true,
    };
    const aiSource = { tokenName: 'Dify chăm sóc', workflowId: 'w1', version: 2, nodeCode: 'N07' };
    expect(toAppointment({ ...dto, aiSource }).aiSource).toEqual(aiSource);
    expect(toAppointment({ ...dto, aiSource: null }).aiSource).toBeNull();
    expect(toAppointment(dto).aiSource).toBeNull();
  });

  describe('FR-30/FR-32: nhiều người thực hiện + cờ canEdit do backend trả', () => {
    const base = {
      id: 'p1',
      customer: { id: 'c1', fullName: 'An', phoneMasked: '0912 ••• 678', status: STATUS },
      type: 'SITE_VISIT' as const,
      title: '',
      startAt: 't',
      endAt: null,
      location: '',
      note: '',
      assignee: { id: 'u1', displayName: 'Hạnh' },
      remindBeforeMinutes: [60],
      status: 'SCHEDULED' as const,
      completedAt: null,
      outcome: null,
      createdBy: { id: 'u1', displayName: 'Hạnh' },
      version: 1,
    };

    it('lịch hẹn giữ nguyên `assignees` đủ thứ tự và cờ canEdit/canDelete độc lập nhau', () => {
      const appointment = toAppointment({
        ...base,
        assignees: [{ id: 'u1', displayName: 'Hạnh' }, { id: 'u2', displayName: 'Bình' }],
        canEdit: false,
        canDelete: true,
      });
      expect(appointment.assignees.map((user) => user.id)).toEqual(['u1', 'u2']);
      expect(appointment.canEdit).toBe(false);
      expect(appointment.canDelete).toBe(true);
    });

    it('backend cũ (thiếu `assignees`/`canEdit`): suy `assignees` từ `assignee`, canEdit theo canDelete', () => {
      const appointment = toAppointment({ ...base, canDelete: false });
      expect(appointment.assignees.map((user) => user.id)).toEqual(['u1']);
      expect(appointment.canEdit).toBe(false);
    });

    it('việc hôm nay: `assignees` và cờ canEdit/canDelete giữ nguyên; việc không phải lịch hẹn không có cờ', () => {
      const task = {
        id: 't1',
        kind: 'APPOINTMENT' as const,
        dueAt: 't',
        group: 'TODAY' as const,
        customer: { id: 'c1', fullName: 'An', phoneMasked: null, status: STATUS, projects: [] },
        title: '',
        lastCareLog: null,
        suggestion: '',
        assignee: { id: 'u1', displayName: 'Hạnh' },
        assignees: [{ id: 'u1', displayName: 'Hạnh' }, { id: 'u2', displayName: 'Bình' }],
        isPrimary: false,
      };
      const withFlags = toDailyTask({ ...task, canEdit: false, canDelete: false });
      expect(withFlags.assignees).toHaveLength(2);
      expect(withFlags.canEdit).toBe(false);
      expect(withFlags.canDelete).toBe(false);
      const followUp = toDailyTask({ ...task, kind: 'FOLLOW_UP' as const, assignees: undefined });
      expect(followUp.assignees.map((user) => user.id)).toEqual(['u1']);
      expect('canEdit' in followUp).toBe(false);
    });
  });

  it('dự án của lịch (G7): response `label` thành tên hiển thị; null hoặc thiếu (lịch cũ) thành null', () => {
    const base = {
      id: 'p1',
      customer: { id: 'c1', fullName: 'An', phoneMasked: '0912 ••• 678', status: STATUS },
      type: 'SITE_VISIT' as const,
      title: '',
      startAt: 't',
      endAt: null,
      location: '',
      note: '',
      assignee: { id: 'u1', displayName: 'Hạnh' },
      remindBeforeMinutes: [60],
      status: 'SCHEDULED' as const,
      completedAt: null,
      outcome: null,
      createdBy: { id: 'u1', displayName: 'Hạnh' },
      version: 1,
      canDelete: true,
    };
    expect(toAppointment({ ...base, project: { id: 'pr1', label: "Q'Terra" } }).project).toEqual({ id: 'pr1', label: "Q'Terra" });
    expect(toAppointment({ ...base, project: null }).project).toBeNull();
    expect(toAppointment(base).project).toBeNull();
  });

  it('việc hôm nay (G7): `project` riêng của task giữ label; thiếu/null thành null; customer.projects giữ nguyên', () => {
    const dto = {
      id: 't1',
      kind: 'APPOINTMENT' as const,
      dueAt: 't',
      group: 'TODAY' as const,
      customer: { id: 'c1', fullName: 'An', phoneMasked: '0912 ••• 678', status: STATUS, projects: [{ id: 'pa', label: 'A' }] },
      title: '',
      lastCareLog: null,
      suggestion: '',
      assignee: null,
      isPrimary: true,
      editedAt: null,
      canEdit: false,
    };
    const withProject = toDailyTask({ ...dto, project: { id: 'pb', label: 'B' } } as never);
    expect(withProject.project).toEqual({ id: 'pb', label: 'B' });
    expect(withProject.customer.projects).toEqual([{ id: 'pa', label: 'A' }]);
    expect(toDailyTask({ ...dto, project: null } as never).project).toBeNull();
    expect(toDailyTask(dto as never).project).toBeNull();
  });

  it('lịch sử: before/after bất kỳ kiểu -> chuỗi hiển thị, không có "undefined"/"[object Object]"', () => {
    const entry = toHistoryEntry({
      id: 'h1',
      action: 'CUSTOMER_UPDATED',
      actor: null,
      actorRole: null,
      reason: null,
      source: 'WEB',
      createdAt: 't',
      changes: [
        { field: 'Dự án', from: ['A', 'B'], to: null },
        { field: 'Cần vay', from: true, to: false },
        { field: 'Giá', from: 5, to: undefined },
      ],
    });
    expect(entry.actor.displayName).toBe('Hệ thống');
    expect(entry.changes).toEqual([
      { field: 'Dự án', from: 'A, B', to: '' },
      { field: 'Cần vay', from: 'Có', to: 'Không' },
      { field: 'Giá', from: '5', to: '' },
    ]);
  });

  it('lịch sử: tên token AI được chuyển qua, thiếu thì bỏ trống', () => {
    const base = { id: 'h2', action: 'CARE_LOG_CREATED', actor: { id: 'u', displayName: 'Hạnh' }, actorRole: 'STAFF', reason: null, createdAt: 't', changes: [] };
    expect(toHistoryEntry({ ...base, source: 'AI', agentCredentialName: 'Dify chăm sóc' }).agentCredentialName).toBe('Dify chăm sóc');
    expect(toHistoryEntry({ ...base, source: 'AI', agentCredentialName: null }).agentCredentialName).toBeUndefined();
    expect(toHistoryEntry({ ...base, source: 'WEB' }).agentCredentialName).toBeUndefined();
  });
});

describe('danh mục', () => {
  it('màu lạ -> xám; dự án thiếu trường UI -> giá trị mặc định', () => {
    expect(toStatusTone('success')).toBe('success');
    expect(toStatusTone('magenta')).toBe('gray');
    expect(toStatusTone(null)).toBe('gray');
    const project = toProject({ id: 'p', name: "Q'Terra", code: 'QT', developer: null, location: null, area: null, propertyTypes: [], priceFrom: null, priceTo: null, status: 'SELLING', isActive: true, customerCount: 3, deletedAt: null });
    expect(project).toMatchObject({ fullName: "Q'Terra", developer: '', priceUnit: 'TOTAL', segment: '' });
  });

  it('khu vực: tên kèm khu vực cha để phân biệt, giữ tên gốc để sửa', () => {
    const area = toArea({ id: 'a', label: 'Quận 1', name: 'Quận 1', type: 'DISTRICT', parentId: 'p', path: [{ id: 'p', label: 'TP.HCM' }], adminCode: null, isLegacy: false, order: 1, isActive: true });
    expect(area).toMatchObject({ name: 'Quận 1 · TP.HCM', rawName: 'Quận 1', parentId: 'p' });
  });

  it('khu vực là tỉnh/thành (không có cha): chỉ hiện tên tỉnh, không có dấu " · "', () => {
    const area = toArea({ id: 'a', label: 'Hà Nội', name: 'Hà Nội', type: 'PROVINCE', parentId: null, path: [], adminCode: null, isLegacy: false, order: 1, isActive: true });
    expect(area).toMatchObject({ name: 'Hà Nội', rawName: 'Hà Nội', parentId: null });
  });

  it('projectBody: không gửi trường backend không nhận; POST không có isActive; chuỗi rỗng -> null', () => {
    const project = toProject({ id: 'p', name: 'A', code: 'A1', developer: '', location: '', area: null, propertyTypes: ['Căn hộ'], priceFrom: 1, priceTo: 2, status: 'UPCOMING', isActive: false, customerCount: 0, deletedAt: null });
    const create = toProjectBody(project, { isCreate: true });
    expect(create).not.toHaveProperty('isActive');
    expect(create).not.toHaveProperty('fullName');
    // FR-46: gửi MÃ loại hình (rỗng khi dự án chưa có mã), không còn gửi nhãn.
    expect(create).toMatchObject({ code: 'A1', developer: null, location: null, areaCode: null, propertyTypeCodes: [] });
    expect(create).not.toHaveProperty('propertyTypes');
    const update = toProjectBody(project);
    expect(update.isActive).toBe(false);
    // Q1: PATCH không gửi `code` (bất biến) và không gửi loại hình khi người dùng chưa đụng tới.
    expect(update).not.toHaveProperty('code');
    expect(update).not.toHaveProperty('propertyTypeCodes');
  });
});

describe('chân dung: đổi qua lại mã lựa chọn <-> nhãn', () => {
  const dto: PersonaFieldDto = {
    id: 'f1',
    key: 'property_type',
    label: 'Loại hình',
    helpText: null,
    placeholder: null,
    groupCode: 'REAL_ESTATE',
    type: 'MULTI_SELECT',
    options: [
      { value: 'APT', label: 'Căn hộ', isActive: true },
      { value: 'OLD', label: 'Loại cũ', isActive: false },
    ],
    order: 1,
    weight: 1,
    suggestPriority: 1,
    isFilterable: true,
    isOccasion: false,
    occasionLabel: null,
    linkedCriterion: 'demand',
    isSensitive: false,
    isSystem: true,
    isActive: true,
  };
  const field: PersonaFieldDefinition = toPersonaField(dto);

  it('lựa chọn đã tắt không hiện khi chọn mới nhưng vẫn đọc được giá trị cũ', () => {
    expect(field.options).toEqual(['Căn hộ']);
    const view = toCustomerPersona(
      { groups: [{ code: 'REAL_ESTATE', label: 'Nhu cầu BĐS', fields: [{ fieldKey: 'property_type', label: 'Loại hình', groupCode: 'REAL_ESTATE', type: 'MULTI_SELECT', value: { valueOptions: ['APT', 'OLD'] }, source: 'STAFF_OBSERVED', updatedAt: 't', updatedBy: { id: 'u1', displayName: 'Hạnh' } }] }], completeness: 50, missingSuggestions: [], version: 9 },
      new Map([['property_type', field]]),
    );
    expect(view.values[0].valueOptions).toEqual(['Căn hộ', 'Loại cũ']);
    expect(view.version).toBe(9);
  });

  it('gửi lên: nhãn -> mã', () => {
    expect(toPersonaValueBody({ valueOptions: ['Căn hộ'] }, field)).toEqual({ valueOptions: ['APT'] });
    expect(toPersonaValueBody({ valueText: 'x' }, undefined)).toEqual({ valueText: 'x' });
  });
});

describe('tham số danh sách khách (05 §2.3)', () => {
  it('q < 2 ký tự không gửi (backend 400); mảng nối phẩy; listGroup=ALL không gửi', () => {
    expect(normalizeSearchTerm(' a ')).toBeUndefined();
    expect(normalizeSearchTerm('  an ')).toBe('an');
    const params = buildCustomerListParams({ q: 'a', listGroup: 'ALL', statusIds: ['1', '2'], progress: [0, 25], page: 2, limit: 20, sort: '-progress', occupation: '  ' });
    expect(params).toMatchObject({ q: undefined, listGroup: undefined, statusCodes: ['1', '2'], progress: [0, 25], page: 2, limit: 20, sort: '-progress', occupation: undefined });
    expect(buildCustomerListParams({ listGroup: 'NET' }).listGroup).toBe('NET');
  });

  it('personaFilters (FR-49) gửi nguyên `fieldKey:value`, cả list lẫn list-counts; rỗng thì không gửi', () => {
    const personaFilters = ['property_type:APT', 'property_type:VILLA', 'loan_support:true'];
    expect(buildCustomerListParams({ personaFilters }).personaFilters).toEqual(personaFilters);
    expect(buildCustomerFilterParams({ personaFilters }).personaFilters).toEqual(personaFilters);
    expect(cleanParams(buildCustomerFilterParams({ personaFilters }))?.personaFilters).toBe('property_type:APT,property_type:VILLA,loan_support:true');
    expect(cleanParams(buildCustomerFilterParams({ personaFilters: [] }))).toBeUndefined();
  });

  it('list-counts: không có page/limit/sort/listGroup', () => {
    const params = buildCustomerFilterParams({ q: 'binh', listGroup: 'NET', page: 3, sort: 'fullName' });
    expect(Object.keys(params)).not.toEqual(expect.arrayContaining(['page', 'limit', 'sort', 'listGroup']));
  });
});

describe('body nhật ký (05 §2.6)', () => {
  it('bỏ trường rỗng (backend @OptionalNotNull + forbidNonWhitelisted), giữ lịch hẹn kèm theo', () => {
    expect(buildCareLogBody({ content: 'a', contactChannel: 'CALL', contactResultId: null, attachmentIds: [], nextAction: { suggestion: '  ', dueAt: null } })).toEqual({ content: 'a', contactChannel: 'CALL' });
    const full = buildCareLogBody({ content: 'a', contactChannel: 'ZALO', contactResultId: 'r1', attachmentIds: ['x'], nextAction: { suggestion: ' Gọi lại ', dueAt: '2026-10-30T02:00:00.000Z', appointment: { type: 'CALLBACK' } } });
    expect(full).toEqual({
      content: 'a',
      contactChannel: 'ZALO',
      contactResultCode: 'r1',
      attachmentIds: ['x'],
      nextAction: { suggestion: 'Gọi lại', dueAt: '2026-10-30T02:00:00.000Z', appointment: { type: 'CALLBACK' } },
    });
  });
});

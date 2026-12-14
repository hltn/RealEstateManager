import { Types } from 'mongoose';
import { CrmActor } from '../common/access/crm-actor';
import { toAgentCareResponse } from '../workflows/agent-care';
import { maskPhone } from '../common/utils/phone-normalizer.util';
import { canSetInitialPrimary } from '../care-teams/care-team.rules';
import { getDeleteDenial } from './access/customer-delete-policy';
import { hasOwnerRights } from './access/customer-owner-team';
import {
  CRITERIA_KEYS,
  PURCHASE_PURPOSES_FIELD_KEY,
} from './customer.constants';
import type { CustomerLean } from './customers.repository';
import type { OwnerRefs } from './customer-owner-team.service';
import type { RefIds, RefMaps } from './customer-refs.service';
import { toCatalogRef, toRef, toUserRef } from './customer-refs.service';
import {
  CareTeamMemberDto,
  CareTeamUserRefDto,
  CriteriaDoneDto,
  CriteriaResponseDto,
  CriterionResponseDto,
  CustomerDetailDto,
  CustomerListItemDto,
  DataConsentResponseDto,
  DeletedCustomerListItemDto,
  StatusRefDto,
} from './dtos/customer-response.dto';
import { maskNationalId } from './utils/customer-rules.util';

/** Field cần đọc để dựng list item (KHÔNG gồm nationalId, searchText). */
const LIST_FIELDS =
  'customerCode fullName phone statusId sourceId sourceCode interestedProjectIds areaId areaCode tagIds progress criteria.demand.isDone criteria.motivation.isDone criteria.finance.isDone criteria.timing.isDone careTeam.userId primaryAssigneeId nextAppointmentAt lastCareLogAt lastUpdatedAt personaCompleteness agentCare deletedAt deletedBy anonymizedAt purgingAt';

/**
 * Projection của danh sách khách. `persona` chứa trường nhạy cảm nên KHÔNG lấy cả mảng: `$elemMatch` chỉ đọc
 * đúng phần tử `purchase_purposes` (tối đa một phần tử mỗi khách, cùng document nên không thêm query).
 */
export const LIST_PROJECTION: Record<string, unknown> = {
  ...Object.fromEntries(LIST_FIELDS.split(' ').map((field) => [field, 1])),
  persona: { $elemMatch: { fieldKey: PURCHASE_PURPOSES_FIELD_KEY } },
};

const iso = (date: Date | null | undefined): string | null =>
  date ? new Date(date).toISOString() : null;

/** Gom id cần dịch nhãn của một lô khách (một lần `$in` mỗi loại). */
export const collectRefIds = (docs: CustomerLean[]): RefIds => ({
  statusIds: docs.map((doc) => doc.statusId),
  sourceIds: docs.map((doc) => doc.sourceId),
  areaIds: docs.map((doc) => doc.areaId),
  projectIds: docs.flatMap((doc) => doc.interestedProjectIds ?? []),
  tagIds: docs.flatMap((doc) => doc.tagIds ?? []),
  workflowIds: docs.map((doc) => doc.agentCare?.workflowId),
  userIds: docs.flatMap((doc) => [
    doc.primaryAssigneeId,
    doc.lastUpdatedBy,
    doc.createdBy,
    doc.deletedBy,
    ...(doc.careTeam ?? []).flatMap((member) => [
      member.userId,
      member.addedBy,
    ]),
    ...CRITERIA_KEYS.map((key) => doc.criteria?.[key]?.updatedBy),
    doc.dataConsent?.recordedBy,
  ]),
});

const emptyStatus = (id: Types.ObjectId): StatusRefDto => ({
  id: String(id),
  code: '',
  label: '',
  listGroup: undefined as never,
  color: null,
});

/**
 * SĐT đã che để hiển thị (VD `0912 ••• 678`); `null` khi khách không có SĐT (FR-01/04, kể cả thiếu field ở dữ liệu cũ)
 * hoặc đã ẩn danh (số đã xóa, không còn gì để che). Không bao giờ ném lỗi và không bao giờ lộ số đầy đủ. Dùng chung cho
 * danh sách khách, lịch hẹn và việc hôm nay để mọi nơi che đúng một kiểu.
 */
export const toPhoneMasked = (doc: {
  phone?: string | null;
  anonymizedAt?: Date | null;
}): string | null => {
  if (doc.anonymizedAt) return null;
  return doc.phone ? maskPhone(doc.phone) : null;
};

/**
 * Mã lựa chọn "Mục đích mua" của khách (VD `LIVING`), rỗng khi chưa có. Chỉ trích đúng giá trị của trường này, không
 * trả phần tử persona nào khác; khách ẩn danh trả rỗng. Trường bị tắt/xóa mềm vẫn giữ giá trị nên không kiểm tra cấu hình.
 */
export const toPurchasePurposes = (
  doc: Pick<CustomerLean, 'persona' | 'anonymizedAt'>,
): string[] => {
  if (doc.anonymizedAt) return [];
  const entry = (doc.persona ?? []).find(
    (item) => item.fieldKey === PURCHASE_PURPOSES_FIELD_KEY,
  );
  // Dữ liệu cũ có thể lưu `valueOptions` sai kiểu (chuỗi, object): coi như chưa chọn thay vì ném lỗi làm hỏng cả trang danh sách.
  const options: unknown = entry?.valueOptions;
  if (!Array.isArray(options)) return [];
  const picked = options.filter(
    (code): code is string => typeof code === 'string' && code !== '',
  );
  return [...new Set(picked)];
};

export const toListItem = (
  doc: CustomerLean,
  refs: RefMaps,
): CustomerListItemDto => ({
  id: String(doc._id),
  // Mã không phải PII và không đổi quyền xem: mọi vai trò thấy mã của khách họ được thấy. Chưa bù mã -> null.
  customerCode: typeof doc.customerCode === 'string' ? doc.customerCode : null,
  fullName: doc.fullName,
  phoneMasked: toPhoneMasked(doc),
  purchasePurposes: toPurchasePurposes(doc),
  status: refs.statuses.get(String(doc.statusId)) ?? emptyStatus(doc.statusId),
  // FR-40: `code` dịch từ id (đổi nhãn không đổi mã); danh mục bị xóa cứng thì rơi về mã đã lưu (nguồn, khu vực) hoặc rỗng, không lỗi.
  source: toCatalogRef(
    doc.sourceId,
    refs.sources,
    refs.codes.sources,
    doc.sourceCode,
  ),
  projects: (doc.interestedProjectIds ?? []).map(
    (id) => toCatalogRef(id, refs.projects, refs.codes.projects)!,
  ),
  area: toCatalogRef(doc.areaId, refs.areas, refs.codes.areas, doc.areaCode),
  tags: (doc.tagIds ?? []).flatMap((id) => {
    const ref = toRef(id, refs.tags);
    // Thẻ đã xóa mềm không có nhãn trong `refs.tags` => không hiện.
    return ref && refs.tags.has(ref.id) ? [ref] : [];
  }),
  progress: doc.progress ?? 0,
  criteriaDone: criteriaDone(doc),
  primaryAssignee: toUserRef(
    doc.primaryAssigneeId,
    refs.users,
    refs.userStates,
  ),
  careTeamSize: doc.careTeam?.length ?? 0,
  nextAppointmentAt: iso(doc.nextAppointmentAt),
  lastCareLogAt: iso(doc.lastCareLogAt),
  lastUpdatedAt: iso(doc.lastUpdatedAt)!,
  personaCompleteness: doc.personaCompleteness ?? 0,
  // Tên workflow đi cùng `agentCare` (quy tắc quyền ở `RefMaps.workflows`); thiếu tên (id đã mất, test dựng tay) = null.
  agentCare: toAgentCareResponse(doc.agentCare, refs.workflows),
});

export const toDeletedListItem = (
  doc: CustomerLean,
  refs: RefMaps,
  deleteReason: string | null,
): DeletedCustomerListItemDto => ({
  ...toListItem(doc, refs),
  deletedAt: iso(doc.deletedAt)!,
  deletedBy: toUserRef(doc.deletedBy, refs.users),
  anonymizedAt: iso(doc.anonymizedAt),
  deleteReason,
  purgeInProgress: doc.purgingAt != null,
});

const criteriaDone = (doc: CustomerLean): CriteriaDoneDto => ({
  demand: doc.criteria?.demand?.isDone === true,
  motivation: doc.criteria?.motivation?.isDone === true,
  finance: doc.criteria?.finance?.isDone === true,
  timing: doc.criteria?.timing?.isDone === true,
});

export const toCriteriaResponse = (
  doc: Pick<CustomerLean, 'criteria'>,
  users: Map<string, string>,
): CriteriaResponseDto => {
  const one = (key: (typeof CRITERIA_KEYS)[number]): CriterionResponseDto => {
    const criterion = doc.criteria?.[key];
    return {
      isDone: criterion?.isDone === true,
      description: criterion?.description ?? '',
      updatedAt: iso(criterion?.updatedAt),
      updatedBy: toUserRef(criterion?.updatedBy, users),
    };
  };
  return {
    demand: one('demand'),
    motivation: one('motivation'),
    finance: one('finance'),
    timing: one('timing'),
  };
};

export const toConsentResponse = (
  doc: Pick<CustomerLean, 'dataConsent'>,
  users: Map<string, string>,
): DataConsentResponseDto => ({
  status: doc.dataConsent?.status,
  method: doc.dataConsent?.method ?? null,
  recordedBy: toUserRef(doc.dataConsent?.recordedBy, users),
  recordedAt: iso(doc.dataConsent?.recordedAt),
  note: doc.dataConsent?.note ?? null,
});

/**
 * `user` của thành viên nhóm: id + tên + `isLocked` (FR-18) + role cao nhất (FE tra vai trò thành viên). Dùng chung cho
 * chi tiết khách và `care-team` để hai response thống nhất. Thiếu `userStates` hoặc thiếu id (user không còn trong DB)
 * thì `role = null`, không `isLocked`, không ném lỗi.
 */
export const toMemberUser = (
  userId: Types.ObjectId,
  maps: Pick<RefMaps, 'users' | 'userStates'>,
): CareTeamUserRefDto => ({
  ...toUserRef(userId, maps.users, maps.userStates)!,
  role: maps.userStates?.get(String(userId))?.role ?? null,
});

export const toDetail = (
  doc: CustomerLean,
  refs: RefMaps,
  actor: CrmActor,
  ownerTeam: OwnerRefs = { ownerManagers: [], creator: null, managerIds: [] },
): CustomerDetailDto => {
  // FR-31: MỘT nguồn luật quyền chủ khách (Admin, người tạo, Manager nhóm chủ) cho xem CMND và mời/gỡ; không công
  // thức thứ hai. `managerIds` do `buildOwnerRefs` nạp sẵn nên không truy vấn thêm.
  const hasOwnerAccess = hasOwnerRights(actor, doc, ownerTeam.managerIds);
  const listItem = toListItem(doc, refs);
  const careTeam: CareTeamMemberDto[] = (doc.careTeam ?? []).map((member) => ({
    user: toMemberUser(member.userId, refs),
    role: member.role,
    addedAt: iso(member.addedAt)!,
    addedBy: toUserRef(member.addedBy, refs.users),
  }));
  return {
    ...listItem,
    email: doc.email ?? null,
    canViewPhone: true,
    criteria: toCriteriaResponse(doc, refs.users),
    careTeam,
    nationalIdMasked: maskNationalId(doc.nationalIdLast4),
    hasNationalId: doc.hasNationalId === true,
    canRevealNationalId: hasOwnerAccess,
    dataConsent: toConsentResponse(doc, refs.users),
    lastUpdatedBy: toUserRef(doc.lastUpdatedBy, refs.users),
    createdAt: iso(doc.createdAt)!,
    createdBy: toUserRef(doc.createdBy, refs.users),
    createdVia: doc.createdVia,
    nextActionSuggestions: [],
    permissions: {
      canEdit: true,
      canManageCareTeam: hasOwnerAccess,
      // Khách cũ chưa có PRIMARY: Admin/Manager được đặt đúng một lần (FR-11) và phải có quyền chủ khách vì việc đặt
      // đi qua cổng mời (FR-31); đã có PRIMARY thì khóa.
      canSetInitialPrimary:
        hasOwnerAccess && canSetInitialPrimary(actor, doc.careTeam ?? []),
      // Cùng một nguồn luật với route xóa (`getDeleteDenial`): chỉ Admin hoặc người tạo, không điều kiện trạng thái.
      canDelete: getDeleteDenial(actor, doc) === null,
    },
    ownerManagers: ownerTeam.ownerManagers,
    creator: ownerTeam.creator,
    version: doc.__v ?? 0,
  };
};

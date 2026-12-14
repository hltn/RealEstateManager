import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  CareRole,
  ConsentMethod,
  ConsentStatus,
  CreatedVia,
} from '../customer.constants';
import { PersonaSource } from '../../persona/persona.constants';
import { CUSTOMER_CODE_INDEX } from '../customer-code.constants';

/** Một tiêu chí đánh giá (Nhu cầu / Động cơ / Tài chính / Thời gian). */
@Schema({ _id: false })
export class CustomerCriterion {
  @Prop({ default: false })
  isDone: boolean;

  @Prop({ type: String, default: '', maxlength: 1000 })
  description: string;

  @Prop({ type: Types.ObjectId, default: null })
  updatedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  updatedAt: Date | null;
}
const CustomerCriterionSchema = SchemaFactory.createForClass(CustomerCriterion);

@Schema({ _id: false })
export class CustomerCriteria {
  @Prop({ type: CustomerCriterionSchema, default: () => ({}) })
  demand: CustomerCriterion;

  @Prop({ type: CustomerCriterionSchema, default: () => ({}) })
  motivation: CustomerCriterion;

  @Prop({ type: CustomerCriterionSchema, default: () => ({}) })
  finance: CustomerCriterion;

  @Prop({ type: CustomerCriterionSchema, default: () => ({}) })
  timing: CustomerCriterion;
}
const CustomerCriteriaSchema = SchemaFactory.createForClass(CustomerCriteria);

/** Thành viên nhóm chăm sóc (nhúng). Bất biến "đúng 1 PRIMARY" do service giữ (M3 quản lý thêm/gỡ). */
@Schema({ _id: false })
export class CareTeamEntry {
  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(CareRole), required: true })
  role: CareRole;

  @Prop({ type: Types.ObjectId, default: null })
  addedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: () => new Date() })
  addedAt: Date;
}
const CareTeamEntrySchema = SchemaFactory.createForClass(CareTeamEntry);

@Schema({ _id: false })
export class DataConsent {
  @Prop({
    type: String,
    enum: Object.values(ConsentStatus),
    default: ConsentStatus.UNKNOWN,
  })
  status: ConsentStatus;

  @Prop({ type: String, enum: Object.values(ConsentMethod), default: null })
  method: ConsentMethod | null;

  @Prop({ type: Types.ObjectId, default: null })
  recordedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  recordedAt: Date | null;

  @Prop({ type: String, default: null, maxlength: 500 })
  note: string | null;
}
const DataConsentSchema = SchemaFactory.createForClass(DataConsent);

/** Bản mã CCCD (AES-256-GCM, aad = `${customerId}:nationalId`). */
@Schema({ _id: false })
export class NationalIdCipher {
  @Prop({ required: true })
  cipherText: string;

  @Prop({ required: true })
  iv: string;

  @Prop({ required: true })
  authTag: string;

  @Prop({ required: true })
  keyVersion: number;
}
const NationalIdCipherSchema = SchemaFactory.createForClass(NationalIdCipher);

/** Một giá trị chân dung của khách (tài liệu 04 mục 3.2.2); chỉ các `value*` hợp với kiểu trường mới có mặt. */
@Schema({ _id: false })
export class PersonaValueEmbedded {
  @Prop({ required: true })
  fieldKey: string;

  @Prop({ type: String })
  valueText?: string;

  @Prop({ type: Number })
  valueNumber?: number;

  @Prop({ type: Number })
  valueNumberTo?: number;

  @Prop({ type: String })
  valueDate?: string;

  @Prop({ type: [String], default: undefined })
  valueOptions?: string[];

  @Prop({ type: Boolean })
  valueBoolean?: boolean;

  @Prop({ type: String, enum: Object.values(PersonaSource), required: true })
  source: PersonaSource;

  @Prop({ type: Types.ObjectId, required: true })
  updatedBy: Types.ObjectId;

  @Prop({ type: Date, required: true })
  updatedAt: Date;
}
const PersonaValueSchema = SchemaFactory.createForClass(PersonaValueEmbedded);

@Schema({ _id: false })
export class CustomerOccasion {
  @Prop({ required: true })
  fieldKey: string;

  @Prop({ required: true })
  month: number;

  @Prop({ required: true })
  day: number;

  @Prop({ required: true })
  year: number;
}
const OccasionSchema = SchemaFactory.createForClass(CustomerOccasion);

/**
 * Cấu hình theo dõi bằng AI (workflow CSKH, tài liệu 03 mục 3.1). Mặc định tắt; chỉ người chăm chính đổi được (W5).
 * `autoSend` hiện chỉ lưu: chế độ hiệu lực luôn là NOTIFY cho tới khi có kênh gửi thật (`isAutoCareAvailable()`, W5).
 */
@Schema({ _id: false })
export class CustomerAgentCare {
  @Prop({ type: Boolean, default: false })
  enabled: boolean;

  @Prop({ type: Types.ObjectId, default: null })
  workflowId: Types.ObjectId | null;

  /** Số hiệu bản workflow khách đang chạy (gắn cố định, bản mới không tự áp). */
  @Prop({ type: Number, default: null })
  version: number | null;

  @Prop({ type: Boolean, default: false })
  autoSend: boolean;
}
const CustomerAgentCareSchema = SchemaFactory.createForClass(CustomerAgentCare);

/**
 * Khách hàng (`customers`, tài liệu 04 mục 3.2) — collection trung tâm của CRM.
 *
 * Giữ NGUYÊN tên collection và field `statusId`, `sourceId`, `areaId`, `interestedProjectIds`:
 * `CrmUsageService` đọc chúng để chặn xóa danh mục/dự án đang được dùng.
 *
 * - `customerCode`: mã khách tự sinh `KH-000001` (FR-07), bất biến, không tái sử dụng, không phải PII. Tùy chọn/null ở schema
 *   vì bản ghi cũ chưa có đến khi bước bù mã chạy; duy nhất nhờ index partial `CUSTOMER_CODE_INDEX` (cuối tệp).
 * - `phone`: E.164 hoặc `null` (FR-01: không bắt buộc), CÓ THỂ TRÙNG giữa các khách (FR-02: không còn unique). Index thường
 *   `phone_1` do migration `011` sở hữu, không khai báo ở đây. KHÔNG bao giờ trả ra API list/detail (chỉ `phoneMasked`).
 * - `nationalId`: `select: false`; chỉ đọc bằng `.select('+nationalId')` ở service xem CCCD.
 * - `searchText`: `select: false`, không bao giờ trả ra API.
 * - `__v`: dùng làm `version` cho khóa lạc quan (PATCH gửi kèm `version`, lệch => 409 VERSION_CONFLICT).
 * - Quyết định #2 (cũ: "không có mã khách hàng") được thay bằng FR-07: có `customerCode`, SĐT không còn là định danh duy nhất.
 * Các field `tagIds`, `lastCareLogAt`, `nextAppointmentAt`, `personaCompleteness` do M3–M5 ghi; M2 chỉ khai báo.
 */
@Schema({ timestamps: true, collection: 'customers' })
export class Customer {
  @Prop({ required: true, trim: true, maxlength: 150 })
  fullName: string;

  /** Chuỗi rỗng từ client được service chuẩn hóa thành `null`; bản ghi cũ luôn có chuỗi nên tương thích ngược. */
  @Prop({ type: String, default: null })
  phone: string | null;

  /** Mã khách `KH-000001` (FR-07): service tạo khách cấp từ counter, không nhận từ client; index khai báo cuối tệp. */
  @Prop({ type: String, default: null })
  customerCode?: string | null;

  @Prop({ type: String, default: null, lowercase: true, trim: true })
  email: string | null;

  @Prop({ type: Types.ObjectId, ref: 'CustomerStatus', required: true })
  statusId: Types.ObjectId;

  @Prop({ type: Date, required: true })
  statusChangedAt: Date;

  @Prop({ type: Types.ObjectId, default: null })
  sourceId: Types.ObjectId | null;

  @Prop({ type: [Types.ObjectId], default: [] })
  interestedProjectIds: Types.ObjectId[];

  @Prop({ type: Types.ObjectId, default: null })
  areaId: Types.ObjectId | null;

  /**
   * FR-40 (ghi kép): mã bất biến của danh mục, ghi CÙNG LÚC với id tương ứng ở mọi đường ghi. Tùy chọn ở schema vì
   * bản ghi cũ (và bản ghi do image v1.0.3 ghi) chưa có: migration `007` và lệnh bù điền, mapper dịch từ id khi thiếu.
   * Đổi nhãn danh mục không đổi `code`. Dự án dùng `codeNormalized` (chữ HOA).
   */
  @Prop({ type: String, required: false })
  statusCode?: string;

  @Prop({ type: String, default: null })
  sourceCode: string | null;

  @Prop({ type: String, default: null })
  areaCode: string | null;

  @Prop({ type: [String], default: [] })
  interestedProjectCodes: string[];

  /** M4 (thẻ). */
  @Prop({ type: [Types.ObjectId], default: [] })
  tagIds: Types.ObjectId[];

  @Prop({ type: NationalIdCipherSchema, default: null, select: false })
  nationalId: NationalIdCipher | null;

  @Prop({ type: String, default: null })
  nationalIdLast4: string | null;

  @Prop({ default: false })
  hasNationalId: boolean;

  @Prop({ type: CustomerCriteriaSchema, default: () => ({}) })
  criteria: CustomerCriteria;

  /** Server tính = số tiêu chí hoàn thành x 25; không nhận từ client. */
  @Prop({ default: 0 })
  progress: number;

  @Prop({ type: [CareTeamEntrySchema], default: [] })
  careTeam: CareTeamEntry[];

  /** Phi chuẩn hóa từ `careTeam` để lọc/sort nhanh. */
  @Prop({ type: Types.ObjectId, default: null })
  primaryAssigneeId: Types.ObjectId | null;

  /** Hợp `teamId` của thành viên `careTeam` (rỗng thì = nhóm của người tạo): cơ sở phạm vi Quản lý. */
  @Prop({ type: [Types.ObjectId], default: [] })
  teamIds: Types.ObjectId[];

  /**
   * Chân dung động (M4, attribute pattern): mỗi phần tử là giá trị của một trường `persona_fields` kèm nguồn,
   * người và ngày cập nhật (QT9). Giá trị của trường bị tắt/xóa mềm vẫn được giữ nguyên.
   */
  @Prop({ type: [PersonaValueSchema], default: [] })
  persona: PersonaValueEmbedded[];

  /** Token lọc suy ra từ `persona` (chỉ trường `isFilterable` đang hoạt động), vd `occupation=ke_toan`. */
  @Prop({ type: [String], default: [] })
  personaFilterKeys: string[];

  /** Dịp đặc biệt suy ra từ trường DATE `isOccasion` (sinh nhật, kỷ niệm) để scheduler M5 quét theo ngày. */
  @Prop({ type: [OccasionSchema], default: [] })
  occasions: CustomerOccasion[];

  @Prop({ default: 0 })
  personaCompleteness: number;

  /**
   * Phiên bản cấu hình trường mà `personaCompleteness`/`personaFilterKeys`/`occasions` được tính theo. Nhỏ hơn
   * phiên bản hiện hành = cần tính lại (job nền của `PersonaRecomputeService` xử lý, kể cả sau khi khởi động lại).
   */
  @Prop({ default: 0 })
  personaConfigVersion: number;

  @Prop({ type: DataConsentSchema, default: () => ({}) })
  dataConsent: DataConsent;

  @Prop({ type: Date, required: true })
  lastUpdatedAt: Date;

  @Prop({ type: Types.ObjectId, required: true })
  lastUpdatedBy: Types.ObjectId;

  /** M3. */
  @Prop({ type: Date, default: null })
  lastCareLogAt: Date | null;

  /** M5. */
  @Prop({ type: Date, default: null })
  nextAppointmentAt: Date | null;

  @Prop({ type: String, default: '', select: false })
  searchText: string;

  @Prop({
    type: String,
    enum: Object.values(CreatedVia),
    default: CreatedVia.WEB,
  })
  createdVia: CreatedVia;

  @Prop({ type: Types.ObjectId, default: null })
  createdBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  deletedAt: Date | null;

  @Prop({ type: Types.ObjectId, default: null })
  deletedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  anonymizedAt: Date | null;

  /**
   * v1.0.2 mục D: khách đang trong quá trình XÓA VĨNH VIỄN (khác null). Đặt nguyên tử bởi `CustomerPurgeService`
   * TRƯỚC khi xóa file MinIO; khôi phục/ẩn danh hóa bị chặn khi có giá trị này. Chỉ thoát bằng xóa vĩnh viễn xong (bản
   * ghi bị xóa). Giá trị là mốc "khóa chống xóa vĩnh viễn song song" (xem `PURGE_CLAIM_GUARD_MS`), không phải lease hết
   * hạn: có giá trị thì vẫn là "đang xóa dở". Field tùy chọn, bản ghi cũ không có thì coi như null (không cần migration);
   * không đánh index vì chỉ đọc/ghi theo `_id`.
   */
  @Prop({ type: Date, default: null })
  purgingAt: Date | null;

  /**
   * Theo dõi bằng workflow AI. Thêm sau nên khách cũ KHÔNG có trường này: đọc ra `undefined`, người đọc phải coi là
   * `{ enabled: false, workflowId: null, version: null, autoSend: false }` (`DEFAULT_AGENT_CARE`). Cố ý
   * `default: undefined` để không ghi thêm gì vào khách chưa bật, và lọc `agentCare.enabled = true` chỉ gặp khách đã bật.
   */
  @Prop({ type: CustomerAgentCareSchema, default: undefined })
  agentCare?: CustomerAgentCare;

  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

export type CustomerDocument = HydratedDocument<Customer>;

export const CustomerSchema = SchemaFactory.createForClass(Customer);

// FR-07: mã khách duy nhất. Dùng chung `CUSTOMER_CODE_INDEX` với migration 010 để khớp từng tùy chọn (tránh
// `IndexOptionsConflict`). Partial `$type: 'string'`: khách chưa có mã (trước khi bù mã) không bị chặn.
CustomerSchema.index(
  { ...CUSTOMER_CODE_INDEX.key },
  {
    name: CUSTOMER_CODE_INDEX.options.name,
    unique: CUSTOMER_CODE_INDEX.options.unique,
    partialFilterExpression: {
      ...CUSTOMER_CODE_INDEX.options.partialFilterExpression,
    },
  },
);
// FR-02: KHÔNG khai báo index theo `phone` ở schema (không còn unique). Index thường `phone_1` do migration 011 sở hữu
// (tránh autoIndex của backend mới đụng `phone_1` unique còn tồn tại trước khi 011 chạy).
// Danh sách mặc định (tab Tất cả) sắp theo ngày cập nhật — phạm vi Quản trị.
CustomerSchema.index({ deletedAt: 1, lastUpdatedAt: -1 });
// Danh sách theo tình trạng/nhóm danh sách.
CustomerSchema.index({ deletedAt: 1, statusId: 1, lastUpdatedAt: -1 });
// Phạm vi Nhân viên / Quản lý.
CustomerSchema.index({
  'careTeam.userId': 1,
  deletedAt: 1,
  lastUpdatedAt: -1,
});
CustomerSchema.index({ teamIds: 1, deletedAt: 1, lastUpdatedAt: -1 });
// FR-31: nhánh `createdBy` của `buildCustomerScope` (người tạo luôn thấy khách mình tạo). Index cộng thêm, không
// unique, tương thích ngược; Mongoose autoIndex tạo khi khởi động nên KHÔNG cần migration.
CustomerSchema.index({ createdBy: 1, deletedAt: 1, lastUpdatedAt: -1 });
CustomerSchema.index({ primaryAssigneeId: 1, statusId: 1 });
CustomerSchema.index({ sourceId: 1 });
CustomerSchema.index({ interestedProjectIds: 1 });
CustomerSchema.index({ areaId: 1 });
// FR-40: chỉ mục theo `code` (giữ nguyên chỉ mục theo id đến bản thu hẹp). Migration `007` (T-13) tạo cùng định nghĩa.
CustomerSchema.index({ statusCode: 1 });
CustomerSchema.index({ deletedAt: 1, statusCode: 1, lastUpdatedAt: -1 });
CustomerSchema.index({ primaryAssigneeId: 1, statusCode: 1 });
CustomerSchema.index({ sourceCode: 1 });
CustomerSchema.index({ areaCode: 1 });
CustomerSchema.index({ interestedProjectCodes: 1 });
// Lọc theo thẻ / chân dung (M4).
CustomerSchema.index({ tagIds: 1 });
CustomerSchema.index({ personaFilterKeys: 1 });
// Job tính lại chân dung tìm khách có dấu phiên bản cấu hình cũ (SF-1).
CustomerSchema.index({ personaConfigVersion: 1 });
// Quét sinh nhật/kỷ niệm hằng ngày (C13, scheduler M5).
CustomerSchema.index(
  { 'occasions.month': 1, 'occasions.day': 1 },
  { partialFilterExpression: { deletedAt: null } },
);
CustomerSchema.index({ progress: 1 });
// Lọc nhanh khách đang được AI theo dõi (tham số `agentCare=true`, W5). Partial nên khách chưa bật không tốn chỗ index.
CustomerSchema.index(
  { 'agentCare.enabled': 1, primaryAssigneeId: 1 },
  { partialFilterExpression: { 'agentCare.enabled': true } },
);
CustomerSchema.index({ nextAppointmentAt: 1 });
// Sort tên đúng thứ tự tiếng Việt (query sort tên phải truyền cùng collation).
CustomerSchema.index({ fullName: 1 }, { collation: { locale: 'vi' } });

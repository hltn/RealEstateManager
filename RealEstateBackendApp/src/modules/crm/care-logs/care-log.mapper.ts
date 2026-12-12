import { Types } from 'mongoose';
import { CrmActor } from '../common/access/crm-actor';
import { CatalogRefDto } from '../../../common/dto/ref.dto';
import { toUserRef } from '../customers/customer-refs.service';
import type { RefMaps } from '../customers/customer-refs.service';
import { canModifyCareLog } from './care-log.rules';
import { CareLogResponseDto } from './dtos/care-log.dto';
import { CareLog } from './schemas/care-log.schema';

export type CareLogLean = CareLog & { _id: Types.ObjectId };

/**
 * URL ký của một ảnh (đã ký trước, bất đồng bộ) để mapper giữ thuần đồng bộ. `thumbUrl` là `null` khi ảnh chưa có
 * `thumbKey` (ảnh cũ, job thumbnail chưa chạy hoặc `FAILED`): mapper rơi về `url`.
 */
export interface AttachmentUrl {
  url: string;
  thumbUrl: string | null;
}

/** URL ký theo `attachmentId`. */
export type AttachmentUrls = Map<string, AttachmentUrl>;

/** Mã + nhãn của kết quả liên hệ theo `id` (dịch lô qua `CustomerRefsService.resolveByIds`). */
export type ContactResultRefs = Map<string, { code: string; label: string }>;

/**
 * `contactResult` dạng `{ id, code, label }` (FR-40). `code` ưu tiên giá trị đã lưu (ghi kép); bản ghi cũ chưa có
 * `contactResultCode` thì dịch từ id; không dịch được (danh mục bị xóa cứng) thì `code`/`label` rỗng, không lỗi.
 */
const toContactResultRef = (
  log: CareLogLean,
  refs: ContactResultRefs,
): CatalogRefDto | null => {
  if (!log.contactResultId) return null;
  const id = String(log.contactResultId);
  const found = refs.get(id);
  return {
    id,
    code: log.contactResultCode ?? found?.code ?? '',
    label: found?.label ?? '',
  };
};

export const toCareLogResponse = (
  log: CareLogLean,
  actor: CrmActor,
  maps: Pick<RefMaps, 'users'> & { contactResults: ContactResultRefs },
  urls: AttachmentUrls,
): CareLogResponseDto => ({
  id: String(log._id),
  customerId: String(log.customerId),
  // Tên người viết: ưu tiên tên hiện tại, thiếu thì dùng bản chụp lúc ghi.
  author: toUserRef(log.authorId, maps.users) ?? {
    id: String(log.authorId),
    displayName: log.authorName,
  },
  occurredAt: log.occurredAt.toISOString(),
  content: log.content,
  attachments: (log.attachments ?? []).map((attachment) => {
    const signed = urls.get(String(attachment.attachmentId));
    const url = signed?.url ?? '';
    return {
      id: String(attachment.attachmentId),
      // Có thumbnail thì dùng URL ký của thumbnail; chưa có (hoặc FAILED) thì dùng luôn ảnh gốc (FR-26).
      thumbUrl: signed?.thumbUrl ?? url,
      url,
      mimeType: attachment.mimeType,
      size: attachment.size,
    };
  }),
  contactChannel: log.contactChannel,
  contactResult: toContactResultRef(log, maps.contactResults),
  nextAction: log.nextAction
    ? {
        suggestion: log.nextAction.suggestion ?? null,
        dueAt: log.nextAction.dueAt
          ? new Date(log.nextAction.dueAt).toISOString()
          : null,
        appointmentId: log.nextAction.appointmentId
          ? String(log.nextAction.appointmentId)
          : null,
      }
    : null,
  source: log.source,
  workflowRef: log.workflowRef
    ? {
        workflowId: String(log.workflowRef.workflowId),
        version: log.workflowRef.version,
        nodeCode: log.workflowRef.nodeCode,
      }
    : null,
  editedAt: log.editedAt ? log.editedAt.toISOString() : null,
  canEdit: canModifyCareLog(actor, log),
});

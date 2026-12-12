import { HttpStatus } from '@nestjs/common';
import { Types } from 'mongoose';
import { UserRole } from '../../../common/enums/user-role.enum';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { CrmActor } from '../common/access/crm-actor';
import { insufficientRole } from '../customers/customer.errors';
import {
  CareLogSource,
  MAX_ATTACHMENTS_PER_CARE_LOG,
  OCCURRED_AT_FUTURE_TOLERANCE_MS,
} from './care-log.constants';

export interface CareLogOwnership {
  authorId: Types.ObjectId;
  source: CareLogSource;
}

/**
 * Bản ghi chỉ của mình (FR-32): chỉ Quản trị hoặc chính tác giả nhật ký sửa/xóa (không giới hạn thời gian, PT-022).
 * Quản lý (kể cả nhóm chủ), người tạo khách, phụ trách chính và người được mời KHÔNG sửa/xóa nhật ký người khác.
 * Chỉ xét người gọi và tác giả nên chữ ký không nhận thêm quan hệ với khách.
 *
 * Ngoại lệ: nhật ký `AGENT_NOTICE` là dấu vết "agent đã làm gì ở nút nào" nên bất biến với MỌI người, kể cả Quản trị.
 * Tác giả của nó là chủ token (AI chạy với tư cách chủ token); nếu cho sửa thì nhật ký không còn phản ánh đúng việc AI đã làm.
 */
export const canModifyCareLog = (
  actor: CrmActor,
  log: CareLogOwnership,
): boolean =>
  log.source !== CareLogSource.AGENT_NOTICE &&
  (actor.role === UserRole.ADMIN || log.authorId.equals(actor.userId));

/** Như `canModifyCareLog` nhưng ném lỗi: không phải tác giả (và không phải Quản trị) => 403 `INSUFFICIENT_ROLE`. */
export const assertCanModifyCareLog = (
  actor: CrmActor,
  log: CareLogOwnership,
): void => {
  if (!canModifyCareLog(actor, log)) throw insufficientRole();
};

/** `occurredAt` không được ở tương lai (cho lệch đồng hồ thiết bị tối đa 5 phút). */
export const assertOccurredAtNotFuture = (
  occurredAt: Date,
  now: Date,
): void => {
  if (occurredAt.getTime() > now.getTime() + OCCURRED_AT_FUTURE_TOLERANCE_MS) {
    throw new BusinessException(
      ErrorCode.VALIDATION_FAILED,
      'Thời điểm chăm sóc không được ở tương lai',
      HttpStatus.BAD_REQUEST,
      { field: 'occurredAt' },
    );
  }
};

export const assertAttachmentCount = (count: number): void => {
  if (count > MAX_ATTACHMENTS_PER_CARE_LOG) {
    throw new BusinessException(
      ErrorCode.ATTACHMENT_LIMIT_EXCEEDED,
      `Mỗi ghi chú chỉ được đính kèm tối đa ${MAX_ATTACHMENTS_PER_CARE_LOG} ảnh`,
      HttpStatus.BAD_REQUEST,
      { max: MAX_ATTACHMENTS_PER_CARE_LOG },
    );
  }
};

/** Ý định của request với kết quả liên hệ: không đụng tới, bỏ chọn, hay gán mới (theo id và/hoặc code). */
export type ContactResultIntent =
  | { kind: 'unchanged' }
  | { kind: 'clear' }
  | {
      kind: 'assign';
      id: string | null;
      code: string | null;
      /** Field để báo lỗi: `contactResultCode` khi có gửi mã, ngược lại `contactResultId`. */
      field: 'contactResultId' | 'contactResultCode';
    };

const invalidFieldPair = (field: string): BusinessException =>
  new BusinessException(
    ErrorCode.VALIDATION_FAILED,
    'contactResultId và contactResultCode không cùng một bản ghi',
    HttpStatus.BAD_REQUEST,
    { field },
  );

/**
 * Đọc `contactResultId`/`contactResultCode` của request thành một ý định duy nhất (FR-40).
 * `undefined` = không gửi, `null` = bỏ chọn. Một bên bỏ chọn mà bên kia chọn giá trị: 400 VALIDATION_FAILED
 * (hai bên không cùng một bản ghi). Việc id và code có cùng bản ghi hay không do `CustomerRefsService` kiểm.
 */
export const readContactResultIntent = (
  id: string | null | undefined,
  code: string | null | undefined,
): ContactResultIntent => {
  if (id === undefined && code === undefined) return { kind: 'unchanged' };
  if (id && code === null) {
    throw invalidFieldPair('contactResultCode');
  }
  if (code && id === null) {
    throw invalidFieldPair('contactResultId');
  }
  if (!id && !code) return { kind: 'clear' };
  return {
    kind: 'assign',
    id: id ?? null,
    code: code ?? null,
    field: code ? 'contactResultCode' : 'contactResultId',
  };
};

/** So tập ảnh hiện có với tập ảnh mong muốn: ảnh cần gắn thêm và ảnh cần gỡ. */
export const diffAttachmentIds = (
  current: Types.ObjectId[],
  desired: Types.ObjectId[],
): { toAttach: Types.ObjectId[]; toDetach: Types.ObjectId[] } => {
  const has = (list: Types.ObjectId[], id: Types.ObjectId) =>
    list.some((item) => item.equals(id));
  const unique = [...new Map(desired.map((id) => [String(id), id])).values()];
  return {
    toAttach: unique.filter((id) => !has(current, id)),
    toDetach: current.filter((id) => !has(unique, id)),
  };
};

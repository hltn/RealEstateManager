import { HttpStatus } from '@nestjs/common';
import {
  ClassConstructor,
  instanceToPlain,
  plainToInstance,
} from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import {
  APPOINTMENT_TYPE_LABELS,
  AppointmentType,
} from '../appointments/appointment.constants';
import {
  assertEndAfterStart,
  assertProjectInputConsistent,
  assertStartNotInPast,
  invalidField,
} from '../appointments/appointment.rules';
import { CreateAppointmentDto } from '../appointments/dtos/appointment.dto';
import { CRITERIA_KEYS } from '../customers/customer.constants';
import {
  ChangeStatusDto,
  UpdateCriteriaDto,
} from '../customers/dtos/customer-request.dto';
import {
  AGENT_PROPOSAL_SUMMARY_MAX_LENGTH,
  AgentProposalKind,
} from './agent-proposal.constants';

/**
 * DTO của route người dùng mà mỗi loại đề xuất phải khớp: payload được validate bằng CHÍNH các class này nên đề xuất
 * không bao giờ nhận được thứ mà người dùng không gửi được qua route thật.
 */
const PAYLOAD_DTO: Record<AgentProposalKind, ClassConstructor<object>> = {
  [AgentProposalKind.CUSTOMER_STATUS]: ChangeStatusDto,
  [AgentProposalKind.CUSTOMER_CRITERIA]: UpdateCriteriaDto,
  [AgentProposalKind.APPOINTMENT]: CreateAppointmentDto,
};

const CRITERIA_LABELS: Record<(typeof CRITERIA_KEYS)[number], string> = {
  demand: 'nhu cầu',
  motivation: 'động lực mua',
  finance: 'tài chính',
  timing: 'thời điểm',
};

interface FieldIssue {
  field: string;
  messages: string[];
}

/** Làm phẳng cây lỗi của class-validator thành danh sách `{ field: 'payload.a.b', messages }`. */
const flattenIssues = (
  errors: ValidationError[],
  parent = 'payload',
): FieldIssue[] =>
  errors.flatMap((error) => {
    const field = `${parent}.${error.property}`;
    const own = error.constraints
      ? [{ field, messages: Object.values(error.constraints) }]
      : [];
    return [...own, ...flattenIssues(error.children ?? [], field)];
  });

const payloadInvalid = (issues: FieldIssue[]): BusinessException =>
  new BusinessException(
    ErrorCode.VALIDATION_FAILED,
    `payload không hợp lệ: ${issues[0].field}: ${issues[0].messages[0]}`,
    HttpStatus.BAD_REQUEST,
    { field: issues[0].field, errors: issues },
  );

/** Quy tắc nghiệp vụ của lịch hẹn ném `field` trần (`startAt`); đề xuất đặt thêm tiền tố `payload.` cho đồng nhất. */
const withPayloadPrefix = (run: () => void): void => {
  try {
    run();
  } catch (error) {
    if (error instanceof BusinessException) {
      const raw: unknown = error.details?.field;
      const field = typeof raw === 'string' ? raw : '';
      throw invalidField(
        error.message,
        field.startsWith('payload.') ? field : `payload.${field}`,
      );
    }
    throw error;
  }
};

/** 'HH:mm dd/MM/yyyy' theo giờ Việt Nam (UTC+7, không có giờ mùa hè) để mô tả không phụ thuộc múi giờ máy chủ. */
const formatVietnamTime = (value: Date): string => {
  const local = new Date(value.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())} ${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`;
};

export interface ValidatedProposalPayload {
  /** Payload đã lọc trường lạ, đã chuẩn hóa, KHÔNG có `customerId`. */
  payload: Record<string, unknown>;
}

/**
 * Validate `raw` bằng DTO của route người dùng (whitelist + cấm trường lạ, đúng cấu hình ValidationPipe toàn cục) rồi áp
 * các luật chéo trường mà route thật áp ở service. Lỗi là 400 `VALIDATION_FAILED` với `field = payload.<trường>`.
 * Phần cần đọc DB (tình trạng đích có tồn tại không, phiên bản khách) do `AgentProposalsService` làm.
 */
export const validateProposalPayload = async (
  kind: AgentProposalKind,
  customerId: string,
  raw: Record<string, unknown>,
  now: Date,
): Promise<ValidatedProposalPayload> => {
  if (
    kind === AgentProposalKind.APPOINTMENT &&
    raw.customerId !== undefined &&
    raw.customerId !== customerId
  ) {
    throw invalidField(
      'payload.customerId (nếu gửi) phải trùng customerId của đề xuất',
      'payload.customerId',
    );
  }
  // Lịch hẹn cần `customerId` để qua DTO thật; các loại khác không có trường này (cấm trường lạ).
  const input =
    kind === AgentProposalKind.APPOINTMENT ? { ...raw, customerId } : raw;
  const instance = plainToInstance(PAYLOAD_DTO[kind], input);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length > 0) throw payloadInvalid(flattenIssues(errors));

  // `JSON` bỏ khóa `undefined` và chuẩn hóa Date/class về dạng thuần để lưu Mongo.
  const payload = JSON.parse(
    JSON.stringify(instanceToPlain(instance)),
  ) as Record<string, unknown>;

  if (kind === AgentProposalKind.CUSTOMER_CRITERIA) {
    if (!CRITERIA_KEYS.some((key) => payload[key] !== undefined)) {
      throw invalidField(
        'payload cần ít nhất một tiêu chí (demand, motivation, finance, timing)',
        'payload',
      );
    }
  }
  if (kind === AgentProposalKind.APPOINTMENT) {
    const dto = instance as unknown as CreateAppointmentDto;
    withPayloadPrefix(() => {
      assertProjectInputConsistent(dto.projectId, dto.projectCode);
      assertStartNotInPast(new Date(dto.startAt), now);
      assertEndAfterStart(
        new Date(dto.startAt),
        dto.endAt ? new Date(dto.endAt) : null,
      );
    });
    delete payload.customerId;
  }
  return { payload };
};

/** Mô tả một dòng cho nhân viên đọc nhanh (không chứa SĐT/CCCD; có thể chứa nhãn tình trạng). */
export const summarizeProposal = (
  kind: AgentProposalKind,
  payload: Record<string, unknown>,
  context: { statusLabel?: string },
): string => {
  let summary: string;
  switch (kind) {
    case AgentProposalKind.CUSTOMER_STATUS:
      summary = `Đổi tình trạng khách sang "${context.statusLabel ?? String(payload.statusCode ?? payload.statusId)}"`;
      break;
    case AgentProposalKind.CUSTOMER_CRITERIA: {
      const names = CRITERIA_KEYS.filter(
        (key) => payload[key] !== undefined,
      ).map((key) => CRITERIA_LABELS[key]);
      summary = `Cập nhật tiêu chí: ${names.join(', ')}`;
      break;
    }
    case AgentProposalKind.APPOINTMENT: {
      const type =
        APPOINTMENT_TYPE_LABELS[payload.type as AppointmentType] ?? 'Lịch hẹn';
      summary = `Tạo lịch hẹn "${type}" lúc ${formatVietnamTime(new Date(String(payload.startAt)))}`;
      break;
    }
  }
  return summary.slice(0, AGENT_PROPOSAL_SUMMARY_MAX_LENGTH);
};

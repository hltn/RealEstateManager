import { BusinessException } from '../../../common/exceptions/business.exception';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { AgentProposalKind } from './agent-proposal.constants';
import {
  summarizeProposal,
  validateProposalPayload,
} from './agent-proposal-payload.util';

const NOW = new Date('2030-01-10T03:00:00.000Z');
const CUSTOMER_ID = '64b7f0f0f0f0f0f0f0f0f0f0';
const FUTURE = '2030-01-12T03:00:00.000Z';

const failure = async (
  promise: Promise<unknown>,
): Promise<BusinessException> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessException);
    return error as BusinessException;
  }
  throw new Error('Mong đợi ném BusinessException nhưng không ném');
};

describe('validateProposalPayload', () => {
  describe('CUSTOMER_STATUS (cùng DTO với PATCH /crm/customers/:id/status)', () => {
    it('nhận statusCode + version, bỏ khóa undefined', async () => {
      const { payload } = await validateProposalPayload(
        AgentProposalKind.CUSTOMER_STATUS,
        CUSTOMER_ID,
        { statusCode: 'NET', version: 3 },
        NOW,
      );
      expect(payload).toEqual({ statusCode: 'NET', version: 3 });
    });

    it('thiếu version -> 400 VALIDATION_FAILED, field có tiền tố payload.', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.CUSTOMER_STATUS,
          CUSTOMER_ID,
          { statusCode: 'NET' },
          NOW,
        ),
      );
      expect(error.getStatus()).toBe(400);
      expect(error.errorCode).toBe(ErrorCode.VALIDATION_FAILED);
      expect(error.details?.field).toBe('payload.version');
    });

    it('trường lạ bị cấm (không lọt thứ route người dùng không nhận)', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.CUSTOMER_STATUS,
          CUSTOMER_ID,
          { statusCode: 'NET', version: 0, fullName: 'Hack' },
          NOW,
        ),
      );
      expect(error.details?.field).toBe('payload.fullName');
    });
  });

  describe('CUSTOMER_CRITERIA (cùng DTO với PATCH /crm/customers/:id/criteria)', () => {
    it('nhận một tiêu chí', async () => {
      const { payload } = await validateProposalPayload(
        AgentProposalKind.CUSTOMER_CRITERIA,
        CUSTOMER_ID,
        { version: 0, demand: { isDone: true, description: 'Căn 2PN' } },
        NOW,
      );
      expect(payload).toEqual({
        version: 0,
        demand: { isDone: true, description: 'Căn 2PN' },
      });
    });

    it('không có tiêu chí nào -> 400 (đề xuất rỗng vô nghĩa)', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.CUSTOMER_CRITERIA,
          CUSTOMER_ID,
          { version: 0 },
          NOW,
        ),
      );
      expect(error.errorCode).toBe(ErrorCode.VALIDATION_FAILED);
      expect(error.details?.field).toBe('payload');
    });

    it('lỗi lồng nhau trả field đầy đủ (payload.demand.isDone)', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.CUSTOMER_CRITERIA,
          CUSTOMER_ID,
          { version: 0, demand: { isDone: 'có' } },
          NOW,
        ),
      );
      expect(error.details?.field).toBe('payload.demand.isDone');
    });
  });

  describe('APPOINTMENT (cùng DTO với POST /crm/appointments, customerId lấy từ đề xuất)', () => {
    it('hợp lệ: payload lưu KHÔNG có customerId', async () => {
      const { payload } = await validateProposalPayload(
        AgentProposalKind.APPOINTMENT,
        CUSTOMER_ID,
        { type: 'SITE_VISIT', startAt: FUTURE, title: 'Xem nhà mẫu' },
        NOW,
      );
      expect(payload).toMatchObject({
        type: 'SITE_VISIT',
        title: 'Xem nhà mẫu',
      });
      expect(payload).not.toHaveProperty('customerId');
    });

    it('customerId trong payload khác customerId của đề xuất -> 400', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.APPOINTMENT,
          CUSTOMER_ID,
          {
            type: 'SITE_VISIT',
            startAt: FUTURE,
            customerId: '64b7f0f0f0f0f0f0f0f0f0f1',
          },
          NOW,
        ),
      );
      expect(error.details?.field).toBe('payload.customerId');
    });

    it('customerId trùng thì chấp nhận', async () => {
      const { payload } = await validateProposalPayload(
        AgentProposalKind.APPOINTMENT,
        CUSTOMER_ID,
        { type: 'MEETING', startAt: FUTURE, customerId: CUSTOMER_ID },
        NOW,
      );
      expect(payload).not.toHaveProperty('customerId');
    });

    it('giờ bắt đầu trong quá khứ -> 400 với field payload.startAt', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.APPOINTMENT,
          CUSTOMER_ID,
          { type: 'SITE_VISIT', startAt: '2029-01-01T00:00:00.000Z' },
          NOW,
        ),
      );
      expect(error.getStatus()).toBe(400);
      expect(error.details?.field).toBe('payload.startAt');
    });

    it('giờ kết thúc không sau giờ bắt đầu -> 400 với field payload.endAt', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.APPOINTMENT,
          CUSTOMER_ID,
          { type: 'SITE_VISIT', startAt: FUTURE, endAt: FUTURE },
          NOW,
        ),
      );
      expect(error.details?.field).toBe('payload.endAt');
    });

    it('type lạ -> 400', async () => {
      const error = await failure(
        validateProposalPayload(
          AgentProposalKind.APPOINTMENT,
          CUSTOMER_ID,
          { type: 'PARTY', startAt: FUTURE },
          NOW,
        ),
      );
      expect(error.details?.field).toBe('payload.type');
    });
  });
});

describe('summarizeProposal', () => {
  it('đổi tình trạng: dùng nhãn tình trạng', () => {
    expect(
      summarizeProposal(
        AgentProposalKind.CUSTOMER_STATUS,
        { statusCode: 'NET' },
        { statusLabel: 'Khách net' },
      ),
    ).toBe('Đổi tình trạng khách sang "Khách net"');
  });

  it('cập nhật tiêu chí: liệt kê tên tiêu chí theo thứ tự cố định', () => {
    expect(
      summarizeProposal(
        AgentProposalKind.CUSTOMER_CRITERIA,
        { timing: { isDone: true }, demand: { isDone: false } },
        {},
      ),
    ).toBe('Cập nhật tiêu chí: nhu cầu, thời điểm');
  });

  it('lịch hẹn: giờ theo múi Việt Nam (UTC+7) và nhãn loại lịch', () => {
    expect(
      summarizeProposal(
        AgentProposalKind.APPOINTMENT,
        { type: 'SITE_VISIT', startAt: '2030-01-12T03:05:00.000Z' },
        {},
      ),
    ).toBe('Tạo lịch hẹn "Xem nhà mẫu" lúc 10:05 12/01/2030');
  });
});

import { describe, expect, it } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import type { AgentProposal } from '../types/agentProposal';
import { describeChange, describeDecisionError, describeFailure, formatVnTime } from './agentProposalText';

const httpError = (status: number, body: { errorCode?: string; message?: string | string[] }) =>
  new AxiosError('x', 'ERR', undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: body,
  });

const base = (patch: Partial<Pick<AgentProposal, 'kind' | 'payload' | 'summary'>>): Pick<AgentProposal, 'kind' | 'payload' | 'summary'> => ({
  kind: 'CUSTOMER_STATUS',
  payload: {},
  summary: 'tóm tắt',
  ...patch,
});

describe('formatVnTime', () => {
  it('đổi sang giờ Việt Nam bất kể múi giờ máy', () => {
    expect(formatVnTime('2026-12-03T08:30:00.000Z')).toBe('15:30 03/12/2026');
    expect(formatVnTime('2026-12-03T18:00:00.000Z')).toBe('01:00 04/12/2026');
  });
  it('giá trị không phải ngày được trả nguyên', () => {
    expect(formatVnTime('không phải ngày')).toBe('không phải ngày');
  });
});

describe('describeChange', () => {
  it('đổi tình trạng: chỉ có dòng chính của backend', () => {
    expect(describeChange(base({ summary: 'Đổi tình trạng khách sang "Đang chăm"' }))).toEqual({
      headline: 'Đổi tình trạng khách sang "Đang chăm"',
      details: [],
    });
  });

  it('tiêu chí: liệt kê từng tiêu chí được gửi, bỏ qua tiêu chí không gửi', () => {
    const result = describeChange(
      base({
        kind: 'CUSTOMER_CRITERIA',
        payload: { demand: { isDone: true, description: 'Căn 2PN' }, finance: { isDone: false } },
      }),
    );
    expect(result.details).toEqual(['Nhu cầu: đã đủ, "Căn 2PN"', 'Tài chính: chưa đủ']);
  });

  it('lịch hẹn: nêu loại, giờ theo giờ Việt Nam, địa điểm và ghi chú', () => {
    const result = describeChange(
      base({
        kind: 'APPOINTMENT',
        payload: { type: 'SITE_VISIT', startAt: '2026-12-03T08:30:00.000Z', location: 'Dự án A', note: 'Mang CCCD' },
      }),
    );
    expect(result.details).toEqual(['Loại: Xem nhà mẫu / dự án', 'Giờ: 15:30 03/12/2026', 'Địa điểm: Dự án A', 'Ghi chú: Mang CCCD']);
  });
});

describe('describeFailure', () => {
  it('mã đã biết thành câu dễ hiểu', () => {
    expect(describeFailure('VERSION_CONFLICT', null)).toContain('Khách đã được sửa');
  });
  it('mã lạ rơi về lời backend, rồi về mã', () => {
    expect(describeFailure('LAT_VAT', 'Lịch đã quá giờ')).toBe('Lịch đã quá giờ');
    expect(describeFailure('LAT_VAT', null)).toBe('Mã lỗi: LAT_VAT');
  });
});

describe('describeDecisionError', () => {
  it('không phản hồi (mất mạng) -> nhắc kiểm tra kết nối, nêu đúng thao tác', () => {
    expect(describeDecisionError(new Error('Network Error'), 'confirm')).toContain('xác nhận');
    expect(describeDecisionError(new Error('Network Error'), 'reject')).toContain('từ chối');
  });

  it.each([
    [409, 'AGENT_PROPOSAL_NOT_PENDING', 'đã được xử lý trước đó'],
    [409, 'AGENT_PROPOSAL_EXPIRED', 'đã hết hạn'],
    [409, 'VERSION_CONFLICT', 'không áp dụng được'],
    [404, 'RESOURCE_NOT_FOUND', 'không còn tồn tại'],
    [403, 'FORBIDDEN', 'không có quyền'],
    [401, 'UNAUTHORIZED', 'hết hạn'],
    [429, 'THROTTLED', 'quá nhanh'],
  ])('%i %s -> câu tiếng Việt rõ ràng', (status, errorCode, expected) => {
    expect(describeDecisionError(httpError(status, { errorCode, message: 'x' }), 'confirm')).toContain(expected);
  });

  it('lỗi nghiệp vụ gốc lúc xác nhận giữ lời backend; lúc từ chối thì dùng câu chung', () => {
    const error = httpError(400, { errorCode: 'APPOINTMENT_IN_PAST', message: 'Lịch hẹn đã quá giờ' });
    expect(describeDecisionError(error, 'confirm')).toBe('Không áp dụng được đề xuất: Lịch hẹn đã quá giờ');
    expect(describeDecisionError(error, 'reject')).toContain('Không thể từ chối');
  });
});

import { describe, expect, it } from 'vitest';
import { resolveNotificationPath } from './notifications';
import { formatWorkflowNoticeHeadline, formatWorkflowNoticeTimingLabel, formatWorkflowNoticeWhen, getWorkflowNoticeTiming } from './workflowNotice';

// 09:00 giờ Việt Nam ngày 12/12/2026 = 02:00 UTC.
const SCHEDULED_AT = '2026-12-12T02:00:00.000Z';
const NOTICE = { customerName: 'Phan Thu Hà', nodeCode: 'N11', version: 2, scheduledAt: SCHEDULED_AT, text: 'Nội dung nhắn' };

describe('thông báo WORKFLOW_NOTICE: định dạng giờ nhắn khách', () => {
  it('giờ Việt Nam, ngày/tháng không năm', () => {
    expect(formatWorkflowNoticeWhen(SCHEDULED_AT)).toBe('09:00 ngày 12/12');
    expect(formatWorkflowNoticeHeadline(NOTICE)).toBe('Lúc 09:00 ngày 12/12 nhắn khách Phan Thu Hà');
  });

  it('chưa tới giờ nhắn -> hẹn giờ "Sẽ nhắc lúc..."; đã tới hoặc qua giờ -> "Đến giờ nhắn"', () => {
    const before = new Date('2026-12-11T10:00:00.000Z');
    const exactly = new Date(SCHEDULED_AT);
    const after = new Date('2026-12-12T05:00:00.000Z');
    expect(getWorkflowNoticeTiming(NOTICE, before)).toBe('FUTURE');
    expect(formatWorkflowNoticeTimingLabel(NOTICE, before)).toBe('Sẽ nhắc lúc 09:00 ngày 12/12');
    expect(getWorkflowNoticeTiming(NOTICE, exactly)).toBe('DUE');
    expect(getWorkflowNoticeTiming(NOTICE, after)).toBe('DUE');
    expect(formatWorkflowNoticeTimingLabel(NOTICE, after)).toBe('Đến giờ nhắn');
  });
});

describe('thông báo WORKFLOW_NOTICE nhắn ngay (backend bỏ trống scheduledAt)', () => {
  const NOW = { customerName: 'Phan Thu Hà', nodeCode: 'N11', version: 2, text: 'Nội dung nhắn' };
  it('không in "Lúc  ngày ": dòng chính bỏ phần giờ, nhãn thời gian là "Đến giờ nhắn"', () => {
    expect(formatWorkflowNoticeWhen(undefined)).toBe('');
    expect(formatWorkflowNoticeHeadline(NOW)).toBe('Nhắn khách Phan Thu Hà');
    expect(getWorkflowNoticeTiming(NOW)).toBe('DUE');
    expect(formatWorkflowNoticeTimingLabel(NOW)).toBe('Đến giờ nhắn');
  });
});

describe('thông báo WORKFLOW_NOTICE: link tới nút', () => {
  const base = { type: 'WORKFLOW_NOTICE', deepLink: '/crm/customers/CUST-020', customerId: 'CUST-020', workflowNotice: { nodeCode: 'N11', version: 2 } };
  it('mở thẳng nút của khách kèm phiên bản', () => {
    expect(resolveNotificationPath(base)).toBe('/crm/customers/CUST-020/workflow?node=N11&version=2');
  });
  it('thông báo cũ thiếu cấu trúc workflow vẫn về hồ sơ khách', () => {
    expect(resolveNotificationPath({ ...base, workflowNotice: undefined })).toBe('/crm/customers/CUST-020');
  });
});

import { describe, expect, it } from 'vitest';
import { resolveNotificationPath } from './notifications';
import { formatWorkflowNoticeHeadline, formatWorkflowNoticeTimingLabel, formatWorkflowNoticeWhen, getWorkflowNoticeTiming } from './workflowNotice';

// 09:00 giờ Việt Nam ngày 12/12/2026 = 02:00 UTC.
const SCHEDULED_AT = '2026-12-12T02:00:00.000Z';
const NOTICE = { customerName: 'Phan Thu Hà', nodeCode: 'N11', version: 2, scheduledAt: SCHEDULED_AT, text: 'Nội dung nhắn' };
// Backend bỏ trống scheduledAt khi agent báo nhắn ngay.
const IMMEDIATE = { customerName: 'Phan Thu Hà', nodeCode: 'N11', version: 2, text: 'Nội dung nhắn' };

describe('thông báo WORKFLOW_NOTICE: định dạng giờ nhắn khách', () => {
  it('giờ Việt Nam, ngày/tháng không năm', () => {
    expect(formatWorkflowNoticeWhen(SCHEDULED_AT)).toBe('09:00 ngày 12/12');
    expect(formatWorkflowNoticeHeadline(NOTICE)).toBe('Lúc 09:00 ngày 12/12 nhắn khách Phan Thu Hà');
  });

  it('chưa tới giờ nhắn -> "Sẽ nhắc lúc..."; đã tới hoặc qua giờ -> "Đến giờ nhắn"', () => {
    const before = new Date('2026-12-11T10:00:00.000Z');
    const after = new Date('2026-12-12T05:00:00.000Z');
    expect(getWorkflowNoticeTiming(NOTICE, before)).toBe('FUTURE');
    expect(formatWorkflowNoticeTimingLabel(NOTICE, before)).toBe('Sẽ nhắc lúc 09:00 ngày 12/12');
    expect(getWorkflowNoticeTiming(NOTICE, new Date(SCHEDULED_AT))).toBe('DUE');
    expect(getWorkflowNoticeTiming(NOTICE, after)).toBe('DUE');
    expect(formatWorkflowNoticeTimingLabel(NOTICE, after)).toBe('Đến giờ nhắn');
  });

  it('backend không có scheduledAt (nhắn ngay): coi là đến giờ, tiêu đề không in "Lúc  ngày "', () => {
    expect(formatWorkflowNoticeWhen(undefined)).toBe('');
    expect(getWorkflowNoticeTiming(IMMEDIATE)).toBe('DUE');
    expect(formatWorkflowNoticeTimingLabel(IMMEDIATE)).toBe('Đến giờ nhắn');
    expect(formatWorkflowNoticeHeadline(IMMEDIATE)).toBe('Nhắn khách Phan Thu Hà');
  });
});

describe('thông báo WORKFLOW_NOTICE: link tới nút', () => {
  const base = { type: 'WORKFLOW_NOTICE', deepLink: '/crm/customers/c1/workflow?node=N11&version=2', customerId: 'c1', workflowNotice: { nodeCode: 'N11', version: 2 } };
  it('mở thẳng nút của khách kèm phiên bản (tham số version của backend)', () => {
    expect(resolveNotificationPath(base)).toBe('/crm/customers/c1/workflow?node=N11&version=2');
  });
  it('thiếu cấu trúc workflowNotice vẫn giữ deepLink màn workflow của backend', () => {
    expect(resolveNotificationPath({ ...base, workflowNotice: undefined })).toBe('/crm/customers/c1/workflow?node=N11&version=2');
  });
  it('deepLink về hồ sơ khách (dữ liệu cũ) vẫn về hồ sơ khách', () => {
    expect(resolveNotificationPath({ ...base, deepLink: '/crm/customers/c1', workflowNotice: undefined })).toBe('/crm/customers/c1');
  });
});

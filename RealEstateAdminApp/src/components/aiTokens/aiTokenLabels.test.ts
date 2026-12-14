import { describe, expect, it } from 'vitest';
import { AGENT_SCOPES, MAX_AGENT_TOKENS_PER_OWNER } from '../../types/agentCredential';
import { SCOPE_INFO, deriveTokenStatus, expiryToIso } from './aiTokenLabels';

describe('aiTokenLabels', () => {
  it('mọi scope backend đều có nhãn; chỉ READ chọn sẵn, WRITE_APPOINTMENT mặc định không chọn', () => {
    expect(AGENT_SCOPES).toEqual(['READ', 'WRITE_CARE_LOG', 'PROPOSE', 'WRITE_APPOINTMENT']);
    for (const scope of AGENT_SCOPES) expect(SCOPE_INFO[scope].label).not.toBe('');
    expect(AGENT_SCOPES.filter((scope) => SCOPE_INFO[scope].isDefault)).toEqual(['READ']);
    expect(MAX_AGENT_TOKENS_PER_OWNER).toBe(10);
  });

  it('hết hạn thắng trạng thái bật; tắt vẫn là tắt; chưa tới hạn thì theo trạng thái', () => {
    const now = new Date('2026-12-09T00:00:00.000Z');
    expect(deriveTokenStatus({ status: 'ACTIVE', expiresAt: '2026-12-08T00:00:00.000Z' }, now)).toBe('EXPIRED');
    expect(deriveTokenStatus({ status: 'DISABLED', expiresAt: null }, now)).toBe('DISABLED');
    expect(deriveTokenStatus({ status: 'ACTIVE', expiresAt: '2026-12-10T00:00:00.000Z' }, now)).toBe('ACTIVE');
    expect(deriveTokenStatus({ status: 'ACTIVE', expiresAt: null }, now)).toBe('ACTIVE');
  });

  it('hạn dùng chọn theo ngày đặt cuối ngày theo giờ máy; bỏ trống là không hết hạn', () => {
    expect(expiryToIso('')).toBeUndefined();
    expect(new Date(expiryToIso('2030-05-01') as string).getHours()).toBe(23);
  });
});

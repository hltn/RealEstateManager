import { describe, expect, it } from 'vitest';
import { fitToBudget, sanitize } from '../src/sanitize.js';

const json = (value: unknown) => JSON.stringify(sanitize(value));

describe('sanitize: khóa bị cấm', () => {
  it('xóa mọi khóa bí mật ở mọi mức lồng nhau, kể cả trong mảng', () => {
    const input = {
      data: [
        {
          id: '1',
          fullName: 'Nguyễn Văn A',
          password: 'p',
          passwordHash: 'h',
          tokenHash: 'h',
          tokenPrefix: 'rem_ab12',
          accessToken: 'jwt',
          refreshToken: 'r',
          nationalId: '012345678901',
          national_id_encrypted: 'cipher',
          nested: { deep: [{ clientSecret: 's', apiKey: 'k', keep: 'ok' }] },
        },
      ],
    };
    const out = json(input);
    for (const secret of [
      '"p"',
      '"h"',
      'rem_ab12',
      '"jwt"',
      '"r"',
      '012345678901',
      'cipher',
      '"s"',
      '"k"',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('Nguyễn Văn A');
    expect(out).toContain('"keep":"ok"');
  });

  it('chuẩn hóa tên khóa (hoa/thường, gạch dưới, gạch nối)', () => {
    const out = json({ 'National-ID': 'x', NATIONAL_ID: 'x', Password: 'x' });
    expect(out).toBe('{}');
  });
});

describe('sanitize: số điện thoại', () => {
  it('bỏ trường phone chứa số đầy đủ, giữ phoneMasked đã che', () => {
    const out = sanitize({
      phone: '0912345678',
      phoneNumber: '+84912345678',
      phoneMasked: '0912 ••• 678',
      canViewPhone: true,
    });
    expect(out).toEqual({ phoneMasked: '0912 ••• 678', canViewPhone: true });
  });

  it('bỏ số đầy đủ dạng số hoặc lồng trong object/mảng dưới khóa phone', () => {
    const out = json({
      customer: {
        phone: 912345678,
        phones: [
          { value: '0912 345 678', label: 'chính' },
          { value: '09** *** 678' },
        ],
        contacts: [{ mobile: '0987654321' }],
      },
    });
    expect(out).not.toContain('912345678');
    expect(out).not.toContain('0912');
    expect(out).not.toContain('0987654321');
    expect(out).toContain('09** *** 678');
    expect(out).toContain('chính');
  });

  it('không nhầm các số ngắn (đuôi SĐT, mã) với số đầy đủ', () => {
    expect(sanitize({ phoneLast4: '5678', phone: '' })).toEqual({
      phoneLast4: '5678',
      phone: '',
    });
  });

  it('không làm hỏng văn bản thường chứa chữ số', () => {
    expect(sanitize({ content: 'Hẹn lúc 15h, căn 1204' })).toEqual({
      content: 'Hẹn lúc 15h, căn 1204',
    });
  });
});

describe('sanitize: bí mật nằm trong giá trị chuỗi', () => {
  it('che token Agent và JWT lẫn trong văn bản', () => {
    const token = `rem_${'A1b2'.repeat(10)}`;
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk';
    const out = json({ note: `dùng ${token} và ${jwt} nhé` });
    expect(out).not.toContain(token);
    expect(out).not.toContain(jwt);
    expect(out).toContain('[redacted]');
  });
});

describe('fitToBudget', () => {
  it('giữ nguyên khi nhỏ hơn trần', () => {
    expect(fitToBudget({ data: [1, 2] }, 1000)).toBe('{"data":[1,2]}');
  });

  it('cắt bớt data và đánh dấu meta khi vượt trần, kết quả vẫn là JSON hợp lệ', () => {
    const data = Array.from({ length: 100 }, (_, i) => ({
      i,
      pad: 'x'.repeat(50),
    }));
    const text = fitToBudget({ data, meta: { total: 100 } }, 2000);
    const parsed = JSON.parse(text) as {
      data: unknown[];
      meta: { total: number; truncatedByMcp: { originalItems: number } };
    };
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(parsed.data.length).toBeLessThan(100);
    expect(parsed.meta.total).toBe(100);
    expect(parsed.meta.truncatedByMcp.originalItems).toBe(100);
  });

  it('kết quả không có data thì trả bản xem trước kèm cờ truncatedByMcp', () => {
    const parsed = JSON.parse(
      fitToBudget({ blob: 'x'.repeat(5000) }, 1000),
    ) as {
      truncatedByMcp: boolean;
    };
    expect(parsed.truncatedByMcp).toBe(true);
  });
});

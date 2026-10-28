import { describe, expect, it } from 'vitest';
import { formatLongDateVi, formatVnDate, formatVnDateTime, toVnDateKey, toVnTime, vnDateTimeToIso } from './dateTime';
import { formatMoneyVnd } from './customerRules';
import { formatNumberVi } from './numberFormat';
import { generateUuid } from './uuid';

// Các hàm thay thế Intl/toLocaleString (để chạy giống hệt trên Hermes) phải cho KẾT QUẢ GIỐNG Intl của Node đầy đủ ICU.
// Test dùng Intl làm "chuẩn tham chiếu" nên chỉ nằm ở file test, không phải mã chạy của package.

const PARTS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const referenceParts = (date: Date) => Object.fromEntries(PARTS.formatToParts(date).map((part) => [part.type, part.value]));

/** Dãy giả ngẫu nhiên cố định (LCG) để test lặp lại được. */
const makeRandom = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

describe('dateTime không dùng Intl: khớp Intl.DateTimeFormat(Asia/Ho_Chi_Minh)', () => {
  const START = Date.UTC(1999, 0, 1);
  const END = Date.UTC(2041, 0, 1);

  it('2.000 thời điểm ngẫu nhiên 1999-2041', () => {
    const random = makeRandom(20261029);
    for (let index = 0; index < 2000; index += 1) {
      const date = new Date(START + Math.floor(random() * (END - START)));
      const ref = referenceParts(date);
      expect(toVnDateKey(date)).toBe(`${ref.year}-${ref.month}-${ref.day}`);
      expect(toVnTime(date)).toBe(`${ref.hour}:${ref.minute}`);
      expect(formatVnDate(date)).toBe(`${ref.day}/${ref.month}/${ref.year}`);
      expect(formatVnDateTime(date)).toBe(`${ref.day}/${ref.month}/${ref.year} ${ref.hour}:${ref.minute}`);
    }
  });

  it('ranh giới ngày (16:59:59.999Z và 17:00:00Z), năm nhuận, giao thừa', () => {
    const cases: [string, string, string][] = [
      ['2026-10-21T16:59:59.999Z', '2026-10-21', '23:59'],
      ['2026-10-21T17:00:00.000Z', '2026-10-22', '00:00'],
      ['2024-02-28T17:00:00.000Z', '2024-02-29', '00:00'],
      ['2026-12-31T17:00:00.000Z', '2027-01-01', '00:00'],
      ['2026-10-21T00:00:00.000Z', '2026-10-21', '07:00'],
    ];
    for (const [iso, key, time] of cases) {
      expect([toVnDateKey(iso), toVnTime(iso)]).toEqual([key, time]);
      const ref = referenceParts(new Date(iso));
      expect([`${ref.year}-${ref.month}-${ref.day}`, `${ref.hour}:${ref.minute}`]).toEqual([key, time]);
    }
  });

  it('thời điểm không hợp lệ -> chuỗi rỗng (như trước)', () => {
    expect(toVnDateKey('không phải ngày')).toBe('');
    expect(toVnTime(new Date(Number.NaN))).toBe('');
    expect(formatVnDate('x')).toBe('');
  });

  it('vòng tròn: vnDateTimeToIso -> toVnDateKey/toVnTime trả lại đúng ngày giờ gốc', () => {
    expect(toVnDateKey(vnDateTimeToIso('2026-10-21', '09:30'))).toBe('2026-10-21');
    expect(toVnTime(vnDateTimeToIso('2026-10-21', '09:30'))).toBe('09:30');
  });
});

describe('formatLongDateVi khớp toLocaleDateString("vi-VN") cho mọi ngày 2025-2028', () => {
  it('từng ngày', () => {
    for (let time = Date.UTC(2025, 0, 1); time < Date.UTC(2029, 0, 1); time += 24 * 3600 * 1000) {
      const key = new Date(time).toISOString().slice(0, 10);
      const reference = new Date(`${key}T12:00:00+07:00`).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      expect(formatLongDateVi(key)).toBe(reference.charAt(0).toUpperCase() + reference.slice(1));
    }
  });

  it('sai định dạng -> chuỗi rỗng', () => {
    expect(formatLongDateVi('21/10/2026')).toBe('');
    expect(formatLongDateVi('')).toBe('');
  });

  it('khóa ngày sai lịch (tháng 00/13, ngày 00/32, 31/02, 29/02 năm không nhuận) -> chuỗi rỗng, KHÔNG lăn sang tháng khác', () => {
    for (const key of ['2026-13-01', '2026-00-10', '2026-10-00', '2026-10-32', '2026-02-31', '2025-02-29', '2026-04-31']) {
      expect(formatLongDateVi(key), key).toBe('');
    }
    expect(formatLongDateVi('2024-02-29')).toBe('Thứ Năm, 29 tháng 2, 2024');
    expect(formatLongDateVi('2026-12-31')).toBe('Thứ Năm, 31 tháng 12, 2026');
  });
});

describe('formatNumberVi / formatMoneyVnd khớp toLocaleString("vi-VN")', () => {
  it('số thập phân tối đa 2 chữ số (kiểu "tỷ")', () => {
    const samples = [0.5, 1, 1.5, 2.345, 1.005, 999.994, 999.995, 1234.5, 1234567.891, 0.004, 0.005, 12.1, 100, 2.5];
    for (const value of samples) {
      expect(formatNumberVi(value, 2)).toBe(value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }));
    }
  });

  it('số nguyên có ngăn nghìn', () => {
    for (const value of [0, 7, 999, 1000, 12345, 800, 1_234_567, 98_765_432_101]) {
      expect(formatNumberVi(value, 0)).toBe(value.toLocaleString('vi-VN'));
    }
  });

  it('âm, NaN, Infinity', () => {
    expect(formatNumberVi(-1234.5, 2)).toBe((-1234.5).toLocaleString('vi-VN', { maximumFractionDigits: 2 }));
    expect(formatNumberVi(Number.NaN)).toBe('');
    expect(formatNumberVi(Number.POSITIVE_INFINITY)).toBe('');
  });

  it('số âm rất nhỏ làm tròn về 0 và -0 vẫn mang dấu "-0" như Intl', () => {
    for (const value of [-0.001, -0.004, -1e-7, -0]) {
      for (const digits of [0, 2]) {
        expect(formatNumberVi(value, digits), `${value} / ${digits}`).toBe(value.toLocaleString('vi-VN', { maximumFractionDigits: digits }));
      }
    }
    expect(formatNumberVi(-0.001, 2)).toBe('-0');
  });

  it('số rất lớn (≥ 2^53, kể cả ≥ 1e20 và ≥ 1e21 dạng mũ) ra đủ chữ số như Intl, không "NaN"', () => {
    const samples = [2 ** 53, 2 ** 53 + 2, 1e20, 1.5e20, 123456789012345680000, 1e21, 1.2345678901234567e25, 9.99e30, -1e20, -1.2345678901234567e25];
    for (const value of samples) {
      for (const digits of [0, 2]) {
        const result = formatNumberVi(value, digits);
        expect(result, `${value} / ${digits}`).not.toContain('NaN');
        expect(result, `${value} / ${digits}`).toBe(value.toLocaleString('vi-VN', { maximumFractionDigits: digits }));
      }
    }
  });

  it('formatMoneyVnd: tỷ/triệu như trước', () => {
    expect(formatMoneyVnd(2_500_000_000)).toBe('2,5 tỷ');
    expect(formatMoneyVnd(1_050_000_000)).toBe('1,05 tỷ');
    expect(formatMoneyVnd(12_000_000_000)).toBe('12 tỷ');
    expect(formatMoneyVnd(800_000_000)).toBe('800 triệu');
    expect(formatMoneyVnd(1_500_000)).toBe('2 triệu');
    expect(formatMoneyVnd(0)).toBe('');
    expect(formatMoneyVnd(Number.NaN)).toBe('');
  });
});

describe('generateUuid', () => {
  it('trả chuỗi khác nhau mỗi lần gọi', () => {
    const values = new Set(Array.from({ length: 50 }, () => generateUuid()));
    expect(values.size).toBe(50);
  });
});

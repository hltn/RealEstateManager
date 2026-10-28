/**
 * Định dạng số kiểu Việt Nam (ngăn nghìn "." và thập phân ",") KHÔNG dùng `Intl`/`toLocaleString`:
 * kết quả của chúng phụ thuộc ICU của hệ điều hành và Hermes không bảo đảm; hàm này chạy giống hệt ở mọi nền tảng.
 */

/**
 * Làm tròn nửa-lên theo BIỂU DIỄN THẬP PHÂN NGẮN NHẤT của số (1.005 -> 1.01), đúng như `Intl.NumberFormat` (ICU) làm,
 * khác `toFixed` (làm tròn theo giá trị nhị phân: 1.005 -> "1.00"). Dịch dấu thập phân bằng chuỗi số mũ để tránh sai số nhân/chia.
 */
const roundHalfUp = (positive: number, digits: number): number => {
  const text = String(positive);
  if (text.includes('e')) return positive; // số quá nhỏ/quá lớn: bỏ qua làm tròn thập phân (không gặp với tiền VNĐ)
  return Number(`${Math.round(Number(`${text}e${digits}`))}e-${digits}`);
};

/**
 * Chữ số nguyên của số ≥ 2^53 (không còn phần thập phân): lấy chữ số ngắn nhất của số rồi chèn số 0 khi dạng mũ, giống ICU
 * (`1.2345e25` -> "12345000000000000000000000"). Tránh `toFixed` (từ 1e21 trả về dạng mũ) và `BigInt(x)` (in giá trị nhị phân chính xác).
 */
const toPlainInteger = (value: number): string => {
  const text = String(value);
  const match = /^(\d)(?:\.(\d+))?e\+(\d+)$/.exec(text);
  if (!match) return text;
  const digits = `${match[1]}${match[2] ?? ''}`;
  return digits + '0'.repeat(Number(match[3]) - digits.length + 1);
};

/** 1234567.891 -> "1.234.567,89" (tối đa `maxFractionDigits` chữ số thập phân, bỏ số 0 thừa ở cuối). Không hữu hạn -> ''. */
export const formatNumberVi = (value: number, maxFractionDigits = 0): string => {
  if (!Number.isFinite(value)) return '';
  // Giống Intl: số âm làm tròn về 0 vẫn mang dấu ("-0"), và -0 cũng là "-0".
  const isNegative = value < 0 || Object.is(value, -0);
  const abs = Math.abs(value);
  // Từ 2^53 mọi số double đều là số nguyên: bỏ qua làm tròn thập phân (nhân 10^d có thể tràn thành dạng mũ -> NaN).
  const [integerPart, fractionPart = ''] = abs >= Number.MAX_SAFE_INTEGER ? [toPlainInteger(abs)] : roundHalfUp(abs, maxFractionDigits).toFixed(maxFractionDigits).split('.');
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fraction = fractionPart.replace(/0+$/, '');
  const text = fraction ? `${grouped},${fraction}` : grouped;
  return isNegative ? `-${text}` : text;
};

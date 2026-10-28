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

/** 1234567.891 -> "1.234.567,89" (tối đa `maxFractionDigits` chữ số thập phân, bỏ số 0 thừa ở cuối). Không hữu hạn -> ''. */
export const formatNumberVi = (value: number, maxFractionDigits = 0): string => {
  if (!Number.isFinite(value)) return '';
  const isNegative = value < 0;
  const rounded = roundHalfUp(Math.abs(value), maxFractionDigits);
  const [integerPart, fractionPart = ''] = rounded.toFixed(maxFractionDigits).split('.');
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fraction = fractionPart.replace(/0+$/, '');
  const text = fraction ? `${grouped},${fraction}` : grouped;
  return isNegative && text !== '0' ? `-${text}` : text;
};

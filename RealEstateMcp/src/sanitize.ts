/**
 * Bộ lọc đầu ra: MỌI kết quả tool (kể cả lỗi) đi qua đây trước khi rời hệ thống, để dữ liệu nhạy cảm không vào
 * ngữ cảnh của LLM bên ngoài. Hàm thuần, không I/O, là hàng rào thứ hai sau backend (backend vốn đã che SĐT và
 * không trả trường `select: false`, bộ lọc này chặn trường hợp backend lỡ đổi).
 */

/**
 * DANH SÁCH CẤM (một nơi duy nhất). So khớp trên tên khóa đã chuẩn hóa (chữ thường, bỏ mọi ký tự không phải chữ/số),
 * nên `national_id`, `nationalId`, `National-ID` đều trúng. Khóa trúng thì bị XÓA khỏi kết quả, không che một phần.
 * Chỉ THÊM mẫu mới, đừng bớt.
 */
export const DENIED_KEY_PATTERNS: readonly RegExp[] = [
  /password/, // password, passwordHash, wpApplicationPassword...
  /secret/, // clientSecret, cookieSecret...
  /apikey|privatekey/, // khóa API/khóa riêng (WordPress, AI, Google)
  /^token$|tokenhash|tokenprefix|accesstoken|refreshtoken|idtoken/, // credential, JWT, refresh token
  /^authorization$|^cookie$|^setcookie$/,
  /nationalid|^cccd|^cmnd/, // CCCD/CMND (plan mục 4: không đưa national-id ra MCP)
  /encrypted|ciphertext|piikey/, // dữ liệu mã hóa phía backend (SĐT/CCCD dạng cipher)
  /searchtext/, // văn bản tìm kiếm chuẩn hóa chứa SĐT/CCCD
];

/** Khóa nào được coi là trường số điện thoại: tên chứa "phone" hoặc các tên gọi phổ biến khác. */
const PHONE_KEY = /phone|^mobile$|^tel$|^sdt$/;
/** Số có ít nhất ngần này chữ số mới tính là số điện thoại (loại `phoneLast4`, mã vùng...). */
const MIN_PHONE_DIGITS = 7;
/** Backend che SĐT bằng `•` (ví dụ `0912 ••• 678`); `*` cho các kiểu che khác. Có ký tự che = đã an toàn. */
const MASK_CHARS = /[•*]/;

/** Token Agent (`rem_...`) và JWT (`xxx.yyy.zzz` bắt đầu bằng eyJ) nằm lẫn trong chuỗi bất kỳ. */
const SECRET_VALUE =
  /rem_[A-Za-z0-9_-]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g;
const REDACTED = '[redacted]';
const MAX_DEPTH = 40;

const normalizeKey = (key: string): string =>
  key.toLowerCase().replace(/[^a-z0-9]/g, '');

const isDeniedKey = (normalized: string): boolean =>
  DENIED_KEY_PATTERNS.some((pattern) => pattern.test(normalized));

const digitCount = (value: string): number => value.replace(/\D/g, '').length;

/** Chuỗi/số trông như số điện thoại đầy đủ: đủ chữ số và không có ký tự che. */
const isFullPhone = (value: unknown): boolean => {
  if (typeof value === 'number')
    return digitCount(String(value)) >= MIN_PHONE_DIGITS;
  if (typeof value !== 'string') return false;
  return digitCount(value) >= MIN_PHONE_DIGITS && !MASK_CHARS.test(value);
};

/**
 * Lọc đệ quy. `inPhone` bật khi đang ở bên trong một khóa kiểu `phone*` (ví dụ `phones: [{ value: '0912...' }]`):
 * trong đó mọi chuỗi giống số đầy đủ đều bị bỏ, bất kể tên khóa con.
 */
export const sanitize = (
  value: unknown,
  inPhone = false,
  depth = 0,
): unknown => {
  if (depth > MAX_DEPTH) return undefined;
  if (typeof value === 'string') {
    if (inPhone && isFullPhone(value)) return undefined;
    return value.replace(SECRET_VALUE, REDACTED);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitize(item, inPhone, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      const normalized = normalizeKey(key);
      if (isDeniedKey(normalized)) continue;
      const isPhoneKey = PHONE_KEY.test(normalized);
      if (isPhoneKey && isFullPhone(child)) continue;
      const cleaned = sanitize(child, inPhone || isPhoneKey, depth + 1);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  return value;
};

/** Trần kích thước kết quả (ký tự JSON): ~15k token, đủ rộng cho một trang 50 bản ghi thông thường. */
export const MAX_RESULT_CHARS = 60_000;

/**
 * Giữ kết quả trong ngân sách. Kết quả dạng `{ data: [...], meta }` thì bỏ dần nửa cuối của `data` và gắn
 * `meta.truncatedByMcp` để AI biết cần gọi lại với trang nhỏ hơn; các dạng khác cắt chuỗi JSON kèm ghi chú.
 * Không bao giờ cắt giữa chừng một JSON rồi trả như thể còn hợp lệ.
 */
export const fitToBudget = (
  value: unknown,
  maxChars = MAX_RESULT_CHARS,
): string => {
  const full = JSON.stringify(value);
  if (full.length <= maxChars) return full;

  if (
    value !== null &&
    typeof value === 'object' &&
    Array.isArray((value as { data?: unknown }).data)
  ) {
    const original = value as {
      data: unknown[];
      meta?: Record<string, unknown>;
    };
    let kept = original.data.length;
    while (kept > 1) {
      kept = Math.ceil(kept / 2);
      const candidate = {
        ...original,
        data: original.data.slice(0, kept),
        meta: {
          ...original.meta,
          truncatedByMcp: {
            keptItems: kept,
            originalItems: original.data.length,
            hint: 'Kết quả quá lớn, đã cắt bớt. Gọi lại với limit nhỏ hơn hoặc lọc hẹp hơn.',
          },
        },
      };
      const text = JSON.stringify(candidate);
      if (text.length <= maxChars) return text;
    }
  }
  return JSON.stringify({
    truncatedByMcp: true,
    hint: 'Kết quả quá lớn, chỉ giữ phần đầu. Hãy lọc hẹp hơn.',
    preview: full.slice(0, maxChars - 200),
  });
};

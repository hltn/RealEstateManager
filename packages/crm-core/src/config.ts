/**
 * Điểm cấu hình duy nhất của `@stnd/crm-core` (tiêm phụ thuộc).
 * - Web: `crm/bootstrap.ts` gọi `configureCrmCore({ httpClient: apiAxios, useAuthUser, randomUuid })`.
 * - Mobile: axios riêng (Bearer + refresh), store đăng nhập của app, `expo-crypto.randomUUID`.
 * Fail-fast: dùng API/hook của package khi CHƯA cấu hình sẽ ném lỗi rõ ràng ngay lần gọi đầu tiên
 * (thay vì lỗi mơ hồ "cannot read property of undefined" ở sâu bên trong).
 */
import type { AxiosInstance } from 'axios';

/** Phần thông tin người dùng đăng nhập mà `crm-core` cần (ẩn nút theo quyền, lọc theo nhóm). */
export interface CrmCoreAuthUser {
  readonly _id: string;
  readonly displayName: string;
  readonly role?: string;
  readonly teamId?: string | null;
  readonly managedTeamIds?: readonly string[];
}

export interface CrmCoreConfig {
  /** Client HTTP đã gắn Bearer/refresh/`X-Request-ID` (web: `apiAxios`). */
  httpClient: AxiosInstance;
  /** Hook đọc người dùng hiện tại (web: `() => useAuthStore((s) => s.user)`). Được gọi như một hook React. */
  useAuthUser: () => CrmCoreAuthUser | null | undefined;
  /** Sinh UUID (mobile: `expo-crypto.randomUUID`, vì Hermes không có `crypto.randomUUID`). */
  randomUuid?: () => string;
}

let current: Readonly<CrmCoreConfig> | null = null;

/** Cấu hình `crm-core`. Gọi lại sẽ ghi đè (vd đổi client khi đăng xuất). Ném `TypeError` nếu thiếu/sai phụ thuộc bắt buộc. */
export const configureCrmCore = (next: CrmCoreConfig): void => {
  if (!next || typeof next.httpClient?.request !== 'function') {
    throw new TypeError('configureCrmCore: thiếu httpClient (cần một AxiosInstance có phương thức request).');
  }
  if (typeof next.useAuthUser !== 'function') {
    throw new TypeError('configureCrmCore: thiếu useAuthUser (cần một hook trả về người dùng hiện tại).');
  }
  if (next.randomUuid !== undefined && typeof next.randomUuid !== 'function') {
    throw new TypeError('configureCrmCore: randomUuid phải là hàm trả về chuỗi UUID.');
  }
  current = Object.freeze({ ...next });
};

/** Lấy cấu hình; ném lỗi rõ ràng nếu chưa gọi `configureCrmCore`. */
export const getCrmCoreConfig = (): Readonly<CrmCoreConfig> => {
  if (!current) {
    throw new Error('@stnd/crm-core chưa được cấu hình: gọi configureCrmCore({ httpClient, useAuthUser }) một lần ở bước khởi động app (web: crm/bootstrap.ts) trước khi dùng API/hook.');
  }
  return current;
};

/** Client HTTP đã tiêm (fail-fast nếu chưa cấu hình). */
export const getHttpClient = (): AxiosInstance => getCrmCoreConfig().httpClient;

/** Hook đọc người dùng hiện tại qua phụ thuộc đã tiêm. */
export const useCrmAuthUser = (): CrmCoreAuthUser | null | undefined => getCrmCoreConfig().useAuthUser();

/** `randomUuid` đã tiêm (nếu có). Không ném lỗi: chỉ là phụ thuộc tùy chọn. */
export const getInjectedRandomUuid = (): (() => string) | undefined => current?.randomUuid;

/** Chỉ dùng cho test: xóa cấu hình để kiểm tra hành vi fail-fast. */
export const resetCrmCoreConfig = (): void => {
  current = null;
};

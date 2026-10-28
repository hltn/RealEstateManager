import { configureCrmCore } from '@stnd/crm-core/config';
import { generateUuid } from '@stnd/crm-core/lib/uuid';
import apiAxios from '../../api/axios';
import { useAuthStore } from '../../stores/auth.store';

/**
 * Nối module CRM với hạ tầng của web: một điểm cấu hình duy nhất cho @stnd/crm-core (tiêm phụ thuộc).
 * - httpClient: `apiAxios` dùng chung (Bearer + refresh 401 + X-Request-ID).
 * - useAuthUser: người dùng đăng nhập thật từ auth store (ẩn nút theo quyền).
 * - randomUuid: crypto.randomUUID khi có, dự phòng khi trang chạy ở ngữ cảnh không an toàn.
 * Import file này MỘT lần ở main.tsx và src/test/setup.ts (vitest); thiếu thì crm-core ném lỗi fail-fast khi gọi API.
 */
configureCrmCore({
  httpClient: apiAxios,
  useAuthUser: () => useAuthStore((state) => state.user),
  randomUuid: generateUuid,
});

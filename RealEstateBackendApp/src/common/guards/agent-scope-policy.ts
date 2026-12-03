import { AgentScope } from '../../modules/agent-credentials/agent-credential.constants';

/**
 * Chính sách scope của JWT đổi từ Agent credential (`rem_...`) — NƠI DUY NHẤT quyết định agent được gọi gì.
 * Backend tự chặn, không dựa vào MCP server: ai có token cũng tự đổi JWT và gọi thẳng REST được.
 *
 * Luật:
 * - GET: cần scope `READ`.
 * - Mọi method khác: chỉ route được liệt kê trong `AGENT_WRITE_ROUTES` cho một scope mà token có.
 * - Mặc định từ chối (kể cả `POST /auth/logout`, `phone-views`, PUT/PATCH/DELETE). Thêm quyền ghi = thêm một dòng bảng.
 */

/** Tiền tố toàn cục do `setGlobalPrefix` — xử lý tường minh, không đoán. */
const API_PREFIX = '/api/v1';

/** `:id` trong mẫu route chỉ khớp một ObjectId (24 hex); mọi segment khác khớp nguyên văn, phân biệt hoa/thường. */
const OBJECT_ID_PARAM = ':id';
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

interface AgentRoute {
  readonly method: string;
  /** Đường dẫn SAU tiền tố `/api/v1`, vd `/crm/customers/:id/care-logs`. */
  readonly path: string;
}

/**
 * scope -> route ghi được phép. `Record<AgentScope, ...>` buộc mỗi scope mới phải khai báo (có thể rỗng) khi thêm vào enum.
 */
export const AGENT_WRITE_ROUTES: Readonly<
  Record<AgentScope, readonly AgentRoute[]>
> = {
  [AgentScope.READ]: [],
  [AgentScope.WRITE_CARE_LOG]: [
    { method: 'POST', path: '/crm/customers/:id/care-logs' },
  ],
  // `PROPOSE` chỉ TẠO nhắc việc (Giai đoạn 1) hoặc TẠO đề xuất chờ nhân viên xác nhận (Giai đoạn 3): AI không ghi nhật ký
  // và không tự sửa khách/lịch hẹn. Route xác nhận/từ chối đề xuất (`/crm/agent-proposals/:id/confirm|reject`) CỐ Ý
  // không nằm ở scope nào: chỉ người dùng thật được quyết định. Scope này KHÔNG kèm quyền GET: muốn đọc phải có thêm `READ`.
  [AgentScope.PROPOSE]: [
    { method: 'POST', path: '/crm/reminders' },
    { method: 'POST', path: '/crm/agent-proposals' },
  ],
};

/** Khớp từng segment; số segment phải bằng nhau nên `//`, `/` cuối, `..` hay thêm segment đều không khớp. */
const matchesPattern = (pattern: string, path: string): boolean => {
  const patternSegments = pattern.split('/');
  const pathSegments = path.split('/');
  if (patternSegments.length !== pathSegments.length) return false;
  return patternSegments.every((expected, index) =>
    expected === OBJECT_ID_PARAM
      ? OBJECT_ID.test(pathSegments[index])
      : expected === pathSegments[index],
  );
};

/**
 * Bỏ query/fragment rồi bỏ tiền tố `/api/v1`. Trả `null` nếu URL không bắt đầu đúng bằng `/api/v1/`
 * (khi đó không thể là route ghi hợp lệ trong bảng nên bị từ chối).
 */
const routePathOf = (rawUrl: string): string | null => {
  const [path] = rawUrl.split(/[?#]/, 1);
  return path.startsWith(`${API_PREFIX}/`)
    ? path.slice(API_PREFIX.length)
    : null;
};

/**
 * Agent có scopes `scopes` được gọi `method rawUrl` không?
 * `scopes` rỗng/thiếu (JWT cấp trước khi có claim) = không scope nào = từ chối mọi thứ.
 */
export const isAgentRequestAllowed = (
  scopes: unknown,
  method: string,
  rawUrl: string,
): boolean => {
  // Chỉ nhận mảng thật: chuỗi `'READ'` cũng có `.includes('READ')` nên không được coi là danh sách scope.
  const claimed: unknown[] = Array.isArray(scopes) ? scopes : [];
  const granted = Object.values(AgentScope).filter((scope) =>
    claimed.includes(scope),
  );
  const verb = method.toUpperCase();

  if (verb === 'GET') return granted.includes(AgentScope.READ);

  const path = routePathOf(rawUrl);
  if (path === null) return false;
  return granted.some((scope) =>
    AGENT_WRITE_ROUTES[scope].some(
      (route) => route.method === verb && matchesPattern(route.path, path),
    ),
  );
};

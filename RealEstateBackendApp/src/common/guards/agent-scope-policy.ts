import { AgentScope } from '../../modules/agent-credentials/agent-credential.constants';

/**
 * Chính sách scope của JWT đổi từ Agent token (`rem_...`) — NƠI DUY NHẤT quyết định agent được gọi gì.
 * Backend tự chặn, không dựa vào MCP server: ai có token cũng tự đổi JWT và gọi thẳng REST được.
 *
 * Từ khi token thuộc về tài khoản (kế hoạch 02), JWT agent mang role của CHỦ (có thể là Admin) nên quyền thật của nó
 * rộng hơn nhiều so với "chỉ đọc CRM". Vì vậy chính sách là danh sách cho phép, không còn "mọi GET":
 * 1. Đường dẫn nằm trong `AGENT_DENIED_PREFIXES` thì từ chối bất kể method/scope (lưới an toàn: quản lý token, đăng nhập,
 *    người dùng, nhóm, audit, cấu hình). Thêm route cho phép sau này cũng không vô tình mở lại các vùng này.
 * 2. GET: cần scope `READ` VÀ route nằm trong `AGENT_READ_ROUTES` (đúng bề mặt tool của MCP).
 * 3. Method khác: chỉ route trong `AGENT_WRITE_ROUTES` cho một scope mà token có.
 * Mặc định từ chối. Thêm quyền = thêm một dòng bảng + một ca trong spec.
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
 * Vùng agent KHÔNG BAO GIỜ vào được (khớp theo segment, nên `/users` không khớp `/users-x`). Gồm: quản lý token
 * của chính mình/người khác (AI không được tự cấp token), xác thực, người dùng, nhóm, audit toàn CRM và các cấu hình.
 */
export const AGENT_DENIED_PREFIXES: readonly string[] = [
  '/me',
  '/auth',
  '/users',
  '/teams',
  '/agent-credentials',
  '/settings',
  '/crm/settings',
  '/crm/audit-logs',
  // Workflow chăm sóc khách: chỉ chủ tài khoản quản lý bằng giao diện, AI không tự tạo hay công bố workflow.
  '/crm/workflows',
  '/notifications',
  '/push-subscriptions',
  '/notification-preferences',
  '/external-logs',
  '/google-drive',
  '/knowledge-articles',
  '/news-manager',
  '/news-sources',
];

/** GET mà agent được gọi (bề mặt đọc của MCP: RealEstateMcp/src/tools.ts). Cần thêm scope `READ`. */
export const AGENT_READ_ROUTES: readonly string[] = [
  '/crm/customers',
  '/crm/customers/list-counts',
  '/crm/customers/:id',
  '/crm/customers/:id/persona',
  '/crm/customers/:id/care-logs',
  '/crm/customers/:id/histories',
  '/crm/customers/:id/care-team',
  // Workflow của khách: AI cần đọc để biết các bước tiếp theo và chế độ hiệu lực (W5).
  '/crm/customers/:id/workflow',
  '/crm/customer-assignees',
  '/crm/appointments',
  '/crm/appointments/:id',
  '/crm/daily-tasks',
  '/crm/daily-tasks/summary',
  '/crm/projects',
  '/crm/projects/:id',
  '/crm/areas',
  '/crm/lead-sources',
  '/crm/customer-statuses',
  '/crm/contact-results',
  '/crm/tags',
];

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
  // Giai đoạn 1 chăm sóc khách bằng AI: AI chỉ NHẮC nhân viên, nên `PROPOSE` chỉ tạo được nhắc việc (không ghi nhật ký,
  // không sửa khách). Scope này KHÔNG kèm quyền GET: muốn đọc phải có thêm `READ`.
  // W7: thêm ghi bước chăm theo workflow (nhắc nhân viên nhắn khách); route tự kiểm khách đang theo dõi + token là chủ workflow.
  [AgentScope.PROPOSE]: [
    { method: 'POST', path: '/crm/reminders' },
    { method: 'POST', path: '/crm/customers/:id/workflow/steps' },
  ],
  // W7b: ghi dữ liệu CRM thật (lịch hẹn) nên là scope riêng; route tự kiểm khách đang theo dõi, nút MEETING và chủ workflow.
  [AgentScope.WRITE_APPOINTMENT]: [
    { method: 'POST', path: '/crm/customers/:id/workflow/appointments' },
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

const isDeniedPath = (path: string): boolean =>
  AGENT_DENIED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );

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

  const path = routePathOf(rawUrl);
  if (path === null || isDeniedPath(path)) return false;

  if (verb === 'GET') {
    return (
      granted.includes(AgentScope.READ) &&
      AGENT_READ_ROUTES.some((route) => matchesPattern(route, path))
    );
  }
  return granted.some((scope) =>
    AGENT_WRITE_ROUTES[scope].some(
      (route) => route.method === verb && matchesPattern(route.path, path),
    ),
  );
};

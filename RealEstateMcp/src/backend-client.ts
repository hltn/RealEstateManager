import { BackendError, McpToolError } from './errors.js';

export interface BackendClientOptions {
  /** Token Agent `rem_...` của harness. Chỉ giữ trong bộ nhớ, không bao giờ vào log hay thông báo lỗi. */
  agentToken: string;
  /** Gốc API gồm tiền tố version, ví dụ `http://localhost:3100/api/v1`. */
  baseUrl: string;
  timeoutMs?: number;
  /** Số lần thử tối đa cho GET và POST có Idempotency-Key (mặc định 3). */
  maxAttempts?: number;
  baseDelayMs?: number;
  /** Các hàm dưới đây để test thay thế, mặc định dùng thật. */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

interface Session {
  accessToken: string;
  /** Mốc (ms) coi JWT hết hạn, đã trừ biên an toàn. */
  validUntil: number;
  scopes: string[];
}

/** Làm mới JWT sớm hơn hạn thật chừng này để request đang bay không rơi đúng lúc hết hạn. */
const REFRESH_MARGIN_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 200;
const MAX_ERROR_MESSAGE_CHARS = 500;

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

interface ErrorBody {
  statusCode?: number;
  message?: string | string[];
  errorCode?: string;
  details?: unknown;
}

/** Retry (GET, hoặc POST kèm Idempotency-Key) khi lỗi tạm thời: rớt mạng/timeout (đã chuyển thành `null` status), 5xx, 429. Các 4xx còn lại là lỗi thật. */
const isTransient = (status: number | null): boolean =>
  status === null || status >= 500 || status === 429;

/**
 * Client REST tới backend cho MỘT Agent token. Việc của nó: đổi token lấy JWT ngắn hạn (cache đến gần hết hạn),
 * gọi GET/POST có timeout + retry có backoff, và chuyển lỗi backend thành `BackendError` giữ nguyên mã gốc.
 */
export class BackendClient {
  private session: Session | null = null;
  private exchanging: Promise<Session> | null = null;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly options: BackendClientOptions) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
  }

  /** Scope mà backend cấp cho token này (kích hoạt đổi token nếu chưa có phiên). */
  async getScopes(): Promise<readonly string[]> {
    return (await this.ensureSession()).scopes;
  }

  /** GET `path` (sau tiền tố API) với query đã làm phẳng; trả JSON thân response. */
  async get(path: string, query: URLSearchParams): Promise<unknown> {
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    return this.request('GET', `${path}${suffix}`, {});
  }

  /**
   * POST JSON tới `path`, luôn kèm `X-Idempotency-Key`. Retry (rớt mạng/timeout, 5xx, 429, 401 đổi token) dùng LẠI
   * đúng khóa đó nên backend gộp các lần gửi thành một bản ghi; replay của backend được trả như kết quả thành công.
   */
  async post(
    path: string,
    body: unknown,
    idempotencyKey: string,
  ): Promise<unknown> {
    return this.request(
      'POST',
      path,
      {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      },
      JSON.stringify(body),
    );
  }

  /**
   * Vòng gọi chung cho GET/POST có JWT: 401 đổi token lại đúng một lần; lỗi tạm thời được retry có backoff.
   * POST chỉ tới được đây khi đã có Idempotency-Key trong `headers` (xem `post`), nên retry không nhân đôi bản ghi.
   */
  private async request(
    method: 'GET' | 'POST',
    pathAndQuery: string,
    headers: Record<string, string>,
    body?: string,
  ): Promise<unknown> {
    const url = `${this.options.baseUrl}${pathAndQuery}`;
    let didReauth = false;

    for (let attempt = 1; ; attempt++) {
      const session = await this.ensureSession();
      const result = await this.send(
        url,
        method,
        { ...headers, Authorization: `Bearer ${session.accessToken}` },
        body,
      );

      if (result.status === 401 && !didReauth) {
        // JWT có thể bị thu hồi/hết hạn sớm: bỏ cache, đổi lại token đúng một lần rồi thử tiếp.
        // Nếu credential đã bị thu hồi thì lần đổi này tự ném 401 và dừng ở đó.
        didReauth = true;
        this.session = null;
        attempt--;
        continue;
      }
      if (result.ok) return result.json;
      if (attempt < this.maxAttempts && isTransient(result.status)) {
        await this.sleep(this.backoffMs(attempt));
        continue;
      }
      throw this.toError(result);
    }
  }

  /** Full jitter: ngủ ngẫu nhiên trong [0, base * 2^(lần thử-1)] để nhiều client không dồn nhịp vào backend đang yếu. */
  private backoffMs(attempt: number): number {
    return Math.floor(this.random() * this.baseDelayMs * 2 ** (attempt - 1));
  }

  private async ensureSession(): Promise<Session> {
    if (this.session && this.now() < this.session.validUntil) {
      return this.session;
    }
    // Gom các lời gọi đồng thời vào một lần đổi token (backend throttle 20 lần/phút/IP).
    this.exchanging ??= this.exchange().finally(() => {
      this.exchanging = null;
    });
    this.session = await this.exchanging;
    return this.session;
  }

  /** POST exchange KHÔNG retry: thất bại ở đây (token sai/bị thu hồi/429) phải hiện ngay cho harness. */
  private async exchange(): Promise<Session> {
    const result = await this.send(
      `${this.options.baseUrl}/auth/agent-tokens/exchange`,
      'POST',
      { 'Content-Type': 'application/json' },
      JSON.stringify({ token: this.options.agentToken }),
    );
    if (!result.ok) throw this.toError(result);
    const body = result.json as {
      accessToken?: unknown;
      expiresIn?: unknown;
      scopes?: unknown;
    };
    if (
      typeof body?.accessToken !== 'string' ||
      typeof body.expiresIn !== 'number' ||
      !Array.isArray(body.scopes)
    ) {
      throw new McpToolError(
        'MCP_RESPONSE_INVALID',
        'Backend trả về dữ liệu đổi token sai định dạng',
      );
    }
    return {
      accessToken: body.accessToken,
      validUntil: this.now() + body.expiresIn * 1000 - REFRESH_MARGIN_MS,
      scopes: body.scopes.filter((s): s is string => typeof s === 'string'),
    };
  }

  /**
   * Một lần gọi HTTP. Rớt mạng/timeout trả `status: null` (để vòng retry xử lý như lỗi tạm thời), không ném:
   * thông điệp của `fetch` có thể kèm URL hoặc chi tiết nội bộ nên không chuyển nguyên văn.
   */
  private async send(
    url: string,
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    body?: string,
  ): Promise<{
    ok: boolean;
    status: number | null;
    json: unknown;
    networkCode?: string;
  }> {
    try {
      const response = await this.fetchImpl(url, {
        method,
        headers: {
          Accept: 'application/json',
          // Backend tự ghi đè nguồn từ JWT, nhưng gửi để log phía backend cũng thấy đúng nguồn.
          'X-Client-Type': 'ai',
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const text = await response.text();
      let json: unknown = null;
      try {
        json = text ? (JSON.parse(text) as unknown) : null;
      } catch {
        // Thân không phải JSON (ví dụ trang lỗi của proxy): giữ null, mã HTTP đủ để phân loại.
      }
      return { ok: response.ok, status: response.status, json };
    } catch (error) {
      const networkCode =
        (error as { name?: string }).name === 'TimeoutError'
          ? 'TIMEOUT'
          : codeOf((error as { cause?: { code?: unknown } }).cause?.code);
      return { ok: false, status: null, json: null, networkCode };
    }
  }

  private toError(result: {
    status: number | null;
    json: unknown;
    networkCode?: string;
  }): Error {
    if (result.status === null) {
      return new McpToolError(
        'MCP_BACKEND_UNREACHABLE',
        `Không gọi được backend (${result.networkCode ?? 'NETWORK_ERROR'})`,
      );
    }
    const body = (result.json ?? {}) as ErrorBody;
    const message = Array.isArray(body.message)
      ? body.message.join('; ')
      : (body.message ?? `Backend trả HTTP ${result.status}`);
    return new BackendError(
      result.status,
      body.errorCode,
      String(message).slice(0, MAX_ERROR_MESSAGE_CHARS),
      body.details,
    );
  }
}

/** Chỉ nhận mã lỗi dạng chuỗi ngắn (ECONNREFUSED...), còn lại dùng mã chung: không bao giờ chuyển tiếp thông điệp của fetch. */
function codeOf(code: unknown): string {
  return typeof code === 'string' && /^[A-Z_]{3,40}$/.test(code)
    ? code
    : 'NETWORK_ERROR';
}

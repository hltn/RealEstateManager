import { describe, expect, it, vi } from 'vitest';
import { BackendClient } from '../src/backend-client.js';
import { BackendError, McpToolError } from '../src/errors.js';

const AGENT_TOKEN = 'rem_SECRET-TOKEN-should-never-leak-0123456789';
const BASE = 'http://backend.test/api/v1';

type Step = Response | Error;
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const exchangeOk = (accessToken = 'jwt-1', expiresIn = 600) =>
  reply(201, { accessToken, expiresIn, scopes: ['READ'] });

/** Client với fetch giả theo kịch bản; trả kèm danh sách lời gọi để assert. */
const setup = (steps: Step[], opts: { now?: () => number } = {}) => {
  const calls: {
    url: string;
    method: string;
    auth?: string;
    body?: string;
    headers: Record<string, string>;
  }[] = [];
  const queue = [...steps];
  const fetchImpl = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url:
        typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
      method: init?.method ?? 'GET',
      auth: (init?.headers as Record<string, string>)?.Authorization,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body as string | undefined,
    });
    const next = queue.shift();
    if (!next) throw new Error('hết kịch bản fetch');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }) as unknown as typeof fetch;
  const sleep = vi.fn((_ms: number) => Promise.resolve());
  const client = new BackendClient({
    agentToken: AGENT_TOKEN,
    baseUrl: BASE,
    fetchImpl,
    sleep,
    random: () => 1,
    ...opts,
  });
  return { client, calls, sleep };
};

const networkError = () =>
  Object.assign(new TypeError('fetch failed'), {
    cause: { code: 'ECONNREFUSED' },
  });
const none = new URLSearchParams();

describe('đổi token và cache JWT', () => {
  it('đổi token một lần, gửi X-Client-Type và Bearer JWT, dùng lại JWT cho lời gọi sau', async () => {
    const { client, calls } = setup([
      exchangeOk(),
      reply(200, { data: 1 }),
      reply(200, { data: 2 }),
    ]);
    expect(await client.get('/crm/tags', none)).toEqual({ data: 1 });
    await client.get('/crm/tags', none);
    expect(
      calls.filter((c) => c.url.endsWith('/agent-tokens/exchange')),
    ).toHaveLength(1);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ token: AGENT_TOKEN });
    expect(calls[1]?.auth).toBe('Bearer jwt-1');
  });

  it('làm mới JWT khi còn dưới 30 giây là hết hạn', async () => {
    let now = 0;
    const { client, calls } = setup(
      [
        exchangeOk('jwt-1', 100),
        reply(200, {}),
        exchangeOk('jwt-2', 100),
        reply(200, {}),
      ],
      { now: () => now },
    );
    await client.get('/x', none);
    now = 69_000; // hạn 100s, trừ biên 30s = 70s: chưa tới
    await client.get('/x', none);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('làm mới khi tới ngưỡng', async () => {
    let now = 0;
    const { client, calls } = setup(
      [
        exchangeOk('jwt-1', 100),
        reply(200, {}),
        exchangeOk('jwt-2', 100),
        reply(200, {}),
      ],
      { now: () => now },
    );
    await client.get('/x', none);
    now = 71_000;
    await client.get('/x', none);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    expect(calls[3]?.auth).toBe('Bearer jwt-2');
  });

  it('gom các lời gọi đồng thời vào một lần đổi token', async () => {
    const { client, calls } = setup([
      exchangeOk(),
      reply(200, {}),
      reply(200, {}),
    ]);
    await Promise.all([client.get('/a', none), client.get('/b', none)]);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});

describe('401: đổi lại token đúng một lần rồi thôi', () => {
  it('401 rồi đổi lại thành công thì gọi lại và trả kết quả', async () => {
    const { client, calls } = setup([
      exchangeOk('jwt-1'),
      reply(401, { statusCode: 401, message: 'Unauthorized' }),
      exchangeOk('jwt-2'),
      reply(200, { data: 'ok' }),
    ]);
    expect(await client.get('/crm/tags', none)).toEqual({ data: 'ok' });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    expect(calls[3]?.auth).toBe('Bearer jwt-2');
  });

  it('vẫn 401 sau khi đổi lại thì báo lỗi, không đổi lần thứ ba', async () => {
    const { client, calls } = setup([
      exchangeOk('jwt-1'),
      reply(401, {
        statusCode: 401,
        message: 'Unauthorized',
        errorCode: 'UNAUTHORIZED',
      }),
      exchangeOk('jwt-2'),
      reply(401, {
        statusCode: 401,
        message: 'Unauthorized',
        errorCode: 'UNAUTHORIZED',
      }),
    ]);
    await expect(client.get('/crm/tags', none)).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'UNAUTHORIZED',
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    expect(calls).toHaveLength(4);
  });

  it('credential bị thu hồi (đổi token trả 401) thì báo lỗi ngay, không retry', async () => {
    const { client, calls } = setup([
      reply(401, {
        statusCode: 401,
        message: 'Invalid agent token',
        errorCode: 'UNAUTHORIZED',
      }),
    ]);
    await expect(client.get('/crm/tags', none)).rejects.toMatchObject({
      statusCode: 401,
      message: 'Invalid agent token',
    });
    expect(calls).toHaveLength(1);
  });
});

describe('retry chỉ cho GET, chỉ với lỗi tạm thời', () => {
  it('5xx rồi thành công: thử lại có ngủ backoff tăng dần', async () => {
    const { client, calls, sleep } = setup([
      exchangeOk(),
      reply(503, { statusCode: 503, message: 'x' }),
      reply(502, { statusCode: 502, message: 'x' }),
      reply(200, { data: 'ok' }),
    ]);
    expect(await client.get('/crm/tags', none)).toEqual({ data: 'ok' });
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(3);
    // random=1: ngủ = base * 2^(n-1) = 200ms rồi 400ms.
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([200, 400]);
  });

  it('rớt mạng được retry, tối đa 3 lần rồi báo MCP_BACKEND_UNREACHABLE', async () => {
    const { client, calls } = setup([
      exchangeOk(),
      networkError(),
      networkError(),
      networkError(),
    ]);
    const error = await client.get('/crm/tags', none).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpToolError);
    expect(error).toMatchObject({ errorCode: 'MCP_BACKEND_UNREACHABLE' });
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(3);
  });

  it('429 được retry', async () => {
    const { client, calls } = setup([
      exchangeOk(),
      reply(429, { statusCode: 429, message: 'slow' }),
      reply(200, { data: 1 }),
    ]);
    await client.get('/crm/tags', none);
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
  });

  it.each([400, 403, 404, 409])(
    '%i KHÔNG được retry và giữ nguyên mã lỗi',
    async (status) => {
      const { client, calls, sleep } = setup([
        exchangeOk(),
        reply(status, {
          statusCode: status,
          message: 'Lỗi gốc',
          errorCode: 'SOME_CODE',
          details: { a: 1 },
        }),
      ]);
      const error = await client
        .get('/crm/tags', none)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendError);
      expect(error).toMatchObject({
        statusCode: status,
        errorCode: 'SOME_CODE',
        message: 'Lỗi gốc',
        details: { a: 1 },
      });
      expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it('đổi token (POST) không bao giờ retry kể cả khi 5xx hay rớt mạng', async () => {
    const a = setup([reply(500, { statusCode: 500, message: 'x' })]);
    await expect(a.client.get('/x', none)).rejects.toBeInstanceOf(BackendError);
    expect(a.calls).toHaveLength(1);

    const b = setup([networkError()]);
    await expect(b.client.get('/x', none)).rejects.toBeInstanceOf(McpToolError);
    expect(b.calls).toHaveLength(1);
  });
});

describe('token không lọt vào lỗi', () => {
  it('thông điệp lỗi mạng/HTTP không chứa token hay JWT', async () => {
    const cases: Step[][] = [
      [
        exchangeOk('jwt-SECRET'),
        networkError(),
        networkError(),
        networkError(),
      ],
      [
        exchangeOk('jwt-SECRET'),
        reply(500, { statusCode: 500, message: 'Hệ thống lỗi' }),
        reply(500, {}),
        reply(500, {}),
      ],
      [reply(401, { statusCode: 401, message: 'Invalid agent token' })],
    ];
    for (const steps of cases) {
      const { client } = setup(steps);
      const error = (await client
        .get('/crm/tags', none)
        .catch((e: unknown) => e)) as Error;
      const dump = JSON.stringify({
        message: error.message,
        name: error.name,
        error,
      });
      expect(dump).not.toContain(AGENT_TOKEN);
      expect(dump).not.toContain('jwt-SECRET');
      expect(error.stack ?? '').not.toContain(AGENT_TOKEN);
    }
  });

  it('query được nối vào URL, thân lỗi không phải JSON vẫn phân loại theo mã HTTP', async () => {
    const { client, calls } = setup([
      exchangeOk(),
      new Response('<html>bad gateway</html>', { status: 502 }),
      new Response('<html>bad gateway</html>', { status: 502 }),
      new Response('<html>bad gateway</html>', { status: 502 }),
    ]);
    await expect(
      client.get('/crm/tags', new URLSearchParams({ q: 'abc' })),
    ).rejects.toMatchObject({
      statusCode: 502,
    });
    expect(calls[1]?.url).toBe(`${BASE}/crm/tags?q=abc`);
  });
});

describe('POST có Idempotency-Key (tool ghi)', () => {
  const KEY = 'key-abc-12345678';
  const BODY = { content: 'Gọi tư vấn', contactChannel: 'CALL' };
  const posts = <T extends { method: string; url: string }>(calls: T[]) =>
    calls.filter(
      (c) => c.method === 'POST' && !c.url.endsWith('/agent-tokens/exchange'),
    );
  const created = () => reply(201, { data: { id: 'log1' } });

  it('gửi JSON, Bearer JWT, X-Idempotency-Key và X-Client-Type: ai; trả thân response', async () => {
    const { client, calls } = setup([exchangeOk(), created()]);
    const result = await client.post('/crm/customers/c1/care-logs', BODY, KEY);
    expect(result).toEqual({ data: { id: 'log1' } });
    const call = posts(calls)[0] as (typeof calls)[number];
    expect(call.url).toBe(`${BASE}/crm/customers/c1/care-logs`);
    expect(JSON.parse(call.body ?? '{}')).toEqual(BODY);
    expect(call.headers['X-Idempotency-Key']).toBe(KEY);
    expect(call.headers['Content-Type']).toBe('application/json');
    expect(call.headers['X-Client-Type']).toBe('ai');
    expect(call.auth).toBe('Bearer jwt-1');
  });

  it.each([
    ['5xx', () => reply(503, { statusCode: 503, message: 'x' })],
    ['429', () => reply(429, { statusCode: 429, message: 'slow' })],
    ['rớt mạng', () => networkError()],
  ])(
    'retry khi %s: cùng body, CÙNG khóa ở mọi lần thử, rồi trả kết quả',
    async (_label, fail) => {
      const { client, calls, sleep } = setup([
        exchangeOk(),
        fail(),
        fail(),
        created(),
      ]);
      await client.post('/crm/customers/c1/care-logs', BODY, KEY);
      const sent = posts(calls);
      expect(sent).toHaveLength(3);
      expect(sent.map((c) => c.headers['X-Idempotency-Key'])).toEqual([
        KEY,
        KEY,
        KEY,
      ]);
      expect(new Set(sent.map((c) => c.body)).size).toBe(1);
      expect(sleep).toHaveBeenCalledTimes(2);
    },
  );

  it('hết lượt retry thì báo lỗi, đúng 3 lần gửi', async () => {
    const { client, calls } = setup([
      exchangeOk(),
      networkError(),
      networkError(),
      networkError(),
    ]);
    await expect(
      client.post('/crm/customers/c1/care-logs', BODY, KEY),
    ).rejects.toMatchObject({ errorCode: 'MCP_BACKEND_UNREACHABLE' });
    expect(posts(calls)).toHaveLength(3);
  });

  it.each([400, 401, 403, 404, 409, 422])(
    '%i KHÔNG được retry, giữ nguyên ErrorCode của backend',
    async (status) => {
      // 401: đổi token lại đúng một lần (không tính là retry của lệnh ghi), lần hai vẫn 401 thì dừng.
      const err = () =>
        reply(status, {
          statusCode: status,
          message: 'Lỗi gốc',
          errorCode: 'SOME_CODE',
        });
      const { client, calls, sleep } = setup(
        status === 401
          ? [exchangeOk(), err(), exchangeOk('jwt-2'), err()]
          : [exchangeOk(), err()],
      );
      const error = await client
        .post('/crm/customers/c1/care-logs', BODY, KEY)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendError);
      expect(error).toMatchObject({
        statusCode: status,
        errorCode: 'SOME_CODE',
        message: 'Lỗi gốc',
      });
      expect(posts(calls)).toHaveLength(status === 401 ? 2 : 1);
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it('401 rồi đổi token thành công: gửi lại với CÙNG khóa và JWT mới', async () => {
    const { client, calls } = setup([
      exchangeOk('jwt-1'),
      reply(401, { statusCode: 401, message: 'Unauthorized' }),
      exchangeOk('jwt-2'),
      created(),
    ]);
    await client.post('/crm/customers/c1/care-logs', BODY, KEY);
    const sent = posts(calls);
    expect(sent.map((c) => c.headers['X-Idempotency-Key'])).toEqual([KEY, KEY]);
    expect(sent[1]?.auth).toBe('Bearer jwt-2');
  });

  it('response replay của backend (cùng khóa gửi lại) được trả như thành công', async () => {
    const replayed = { data: { id: 'log1' } };
    const { client } = setup([
      exchangeOk(),
      reply(201, replayed),
      reply(201, replayed),
    ]);
    const first = await client.post('/crm/customers/c1/care-logs', BODY, KEY);
    const second = await client.post('/crm/customers/c1/care-logs', BODY, KEY);
    expect(second).toEqual(first);
  });

  it('thông điệp lỗi của POST không chứa token hay JWT', async () => {
    const { client } = setup([
      exchangeOk('jwt-SECRET'),
      networkError(),
      networkError(),
      networkError(),
    ]);
    const error = (await client
      .post('/crm/customers/c1/care-logs', BODY, KEY)
      .catch((e: unknown) => e)) as Error;
    const dump = JSON.stringify({ message: error.message, error });
    expect(dump).not.toContain(AGENT_TOKEN);
    expect(dump).not.toContain('jwt-SECRET');
  });
});

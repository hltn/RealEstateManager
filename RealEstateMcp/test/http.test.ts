import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BackendClient } from '../src/backend-client.js';
import { createClientPool, createHttpServer } from '../src/http-app.js';

const get = vi.fn(() => Promise.resolve({ data: [], meta: { total: 0 } }));
const made: string[] = [];
const fakeClient = (token: string) => {
  made.push(token);
  return {
    getScopes: () => Promise.resolve(['READ']),
    get,
  } as unknown as BackendClient;
};

const server = createHttpServer(createClientPool(fakeClient));
let url = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
afterAll(() => {
  server.close();
});

const rpc = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });

describe('Streamable HTTP', () => {
  it('thiếu Authorization Bearer rem_ thì 401, không dựng client nào', async () => {
    expect(
      (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).status,
    ).toBe(401);
    expect(
      (
        await rpc(
          { jsonrpc: '2.0', id: 1, method: 'tools/list' },
          { Authorization: 'Bearer abc' },
        )
      ).status,
    ).toBe(401);
    expect(made).toHaveLength(0);
  });

  it('GET /mcp bị từ chối 405', async () => {
    expect((await fetch(url)).status).toBe(405);
  });

  it('gọi tool bằng token của chính request, và tái dùng client cho cùng token', async () => {
    const call = (token: string) =>
      rpc(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_tags', arguments: {} },
        },
        { Authorization: `Bearer ${token}` },
      );
    const first = await call('rem_tokenA-0123456789');
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('total\\":0');
    await call('rem_tokenA-0123456789');
    await call('rem_tokenB-0123456789');
    // Hai token khác nhau thì hai client riêng (không dùng chung token toàn cục); cùng token thì dùng lại.
    expect(made).toEqual(['rem_tokenA-0123456789', 'rem_tokenB-0123456789']);
  });
});

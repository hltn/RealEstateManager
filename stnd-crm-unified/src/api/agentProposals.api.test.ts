import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import apiAxios from './axios';
import { confirmAgentProposal, fetchAgentProposals, fetchPendingProposalCount, rejectAgentProposal } from './agentProposals.api';

/**
 * Adapter giả ghi lại request đã qua toàn bộ transform/interceptor của axios (đúng thứ adapter thật nhận được),
 * nên kiểm được `data` và header cuối cùng mà không cần mạng. Adapter xhr thật còn tự bỏ Content-Type khi `data`
 * là undefined; phần đó chỉ chứng minh được trên trình duyệt thật (spec e2e agent-proposals).
 */
let sent: InternalAxiosRequestConfig[] = [];
let originalAdapter: typeof apiAxios.defaults.adapter;

const proposal = { id: 'p1', status: 'CONFIRMED' };
const respond = (config: InternalAxiosRequestConfig, body: unknown): Promise<AxiosResponse> =>
  Promise.resolve({ data: body, status: 200, statusText: 'OK', headers: {}, config });

beforeEach(() => {
  sent = [];
  originalAdapter = apiAxios.defaults.adapter;
  const adapter: AxiosAdapter = (config) => {
    sent.push(config);
    const isList = config.method === 'get';
    return respond(config, isList ? { data: [], meta: { total: 7, page: 1, limit: 1, totalPages: 7 } } : { data: proposal });
  };
  apiAxios.defaults.adapter = adapter;
});

afterEach(() => {
  apiAxios.defaults.adapter = originalAdapter;
});

describe('agentProposals.api', () => {
  it('confirm: POST đúng URL, KHÔNG có thân và KHÔNG Content-Type JSON (thân rỗng + JSON làm Fastify trả 400)', async () => {
    const result = await confirmAgentProposal('p1');

    expect(result).toEqual(proposal);
    const [request] = sent;
    expect(request.method).toBe('post');
    expect(request.url).toBe('/crm/agent-proposals/p1/confirm');
    expect(request.data).toBeUndefined();
    expect(String(request.headers.get('Content-Type') ?? '')).not.toContain('application/json');
    expect(request.headers.get('X-Client-Type')).toBe('web');
  });

  it('confirm: mã hóa id trong URL', async () => {
    await confirmAgentProposal('a/b');
    expect(sent[0].url).toBe('/crm/agent-proposals/a%2Fb/confirm');
  });

  it('reject: gửi {reason} dạng JSON khi có lý do, {} khi không có', async () => {
    await rejectAgentProposal('p1', 'Khách đã đổi ý');
    await rejectAgentProposal('p1');

    expect(sent[0].url).toBe('/crm/agent-proposals/p1/reject');
    expect(JSON.parse(sent[0].data as string)).toEqual({ reason: 'Khách đã đổi ý' });
    expect(String(sent[0].headers.get('Content-Type'))).toContain('application/json');
    expect(JSON.parse(sent[1].data as string)).toEqual({});
    expect(sent[0].headers.get('X-Client-Type')).toBe('web');
  });

  it('danh sách: chuyển bộ lọc và phân trang thành query', async () => {
    const result = await fetchAgentProposals({ status: 'PENDING', kind: 'APPOINTMENT', customerId: 'c1', page: 2, limit: 20 });

    expect(result.meta.total).toBe(7);
    expect(sent[0].url).toBe('/crm/agent-proposals');
    expect(sent[0].params).toEqual({ status: 'PENDING', kind: 'APPOINTMENT', customerId: 'c1', page: 2, limit: 20 });
  });

  it('đếm đang chờ: hỏi trang 1 cỡ 1 và trả meta.total', async () => {
    await expect(fetchPendingProposalCount('c1')).resolves.toBe(7);
    expect(sent[0].params).toEqual({ status: 'PENDING', customerId: 'c1', page: 1, limit: 1 });
  });
});

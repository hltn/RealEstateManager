/**
 * Đề xuất của AI (AgentProposal): AI chỉ ĐỀ XUẤT, nhân viên xác nhận trên màn "Đề xuất của AI" thì backend mới thực thi.
 * Kiểm trên giao diện thật + backend thật: đề xuất do token AI (scope PROPOSE) tạo qua REST, nhân viên thấy ở menu (huy hiệu),
 * ở thẻ báo trên chi tiết khách và ở màn danh sách; xác nhận thì khách THẬT SỰ đổi trong Mongo; từ chối thì khách không đổi;
 * khách bị sửa giữa chừng thì xác nhận báo lỗi, đề xuất chuyển FAILED; nhân viên ngoài phạm vi không thấy đề xuất.
 * Nút Xác nhận phải gửi POST KHÔNG body và KHÔNG Content-Type JSON (Fastify trả 400 nếu có JSON rỗng): chỉ trình duyệt thật
 * mới chứng minh được, nên spec bắt đúng request mà Chromium gửi đi.
 */
import { test, expect } from '../fixtures';
import { URLS } from '../env';
import type { Api } from '../lib/api';
import type { Backstage } from '../lib/backstage';
import { openCustomerDetail, toast } from '../lib/ui';

type Seed = { teams: { team1: unknown } };

/** Tạo credential AI (MANAGER nhóm 1, scope READ+PROPOSE) rồi đổi lấy JWT ngắn hạn, đúng như Dify sẽ làm. */
async function agentJwt(api: Api, seed: Seed, stamp: string): Promise<string> {
  const created = await api.call('admin', 'POST', '/agent-credentials', {
    name: `Dify đề xuất ${stamp}`,
    serviceUserDisplayName: `Trợ lý AI đề xuất ${stamp}`,
    role: 'MANAGER',
    teamIds: [String(seed.teams.team1)],
    scopes: ['READ', 'PROPOSE'],
  });
  expect(created.status).toBe(201);
  const rawToken = String((created.data as { token?: string }).token);
  const res = await fetch(`${URLS.api}/auth/agent-tokens/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: rawToken }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { accessToken?: string; data?: { accessToken?: string } };
  const jwt = body.accessToken ?? body.data?.accessToken;
  expect(jwt).toBeTruthy();
  return String(jwt);
}

async function customerVersionAndStatus(api: Api, customerId: string): Promise<{ version: number; statusCode: string }> {
  const res = await api.call('admin', 'GET', `/crm/customers/${customerId}`);
  const data = res.data as { version: number; status: { code: string } };
  return { version: data.version, statusCode: data.status.code };
}

async function proposalById(backstage: Backstage, id: string) {
  const { lib } = await import('../lib/infra');
  const { ObjectId } = lib('mongodb');
  return backstage.findOne('agent_proposals', { _id: new ObjectId(id) });
}

test.describe('agent-proposals', () => {
  test('AP-01 AI đề xuất đổi tình trạng và tiêu chí: nhân viên thấy huy hiệu, thẻ báo, xác nhận thì khách đổi thật (POST không body)', async ({ loginAs, api, backstage, seed }) => {
    const stamp = Date.now().toString(36);
    const jwt = await agentJwt(api, seed, stamp);
    const customer = await api.createCustomer({ role: 'staff1', label: 'AP01' });
    const before = await customerVersionAndStatus(api, customer.id);
    expect(before.statusCode).not.toBe('NET');

    const reasonStatus = `Khách nhắn Zalo muốn được tư vấn tiếp ${stamp}`;
    const statusRes = await api.callWithToken(jwt, 'POST', '/crm/agent-proposals', {
      kind: 'CUSTOMER_STATUS',
      customerId: customer.id,
      payload: { statusCode: 'NET', version: before.version },
      reason: reasonStatus,
    }, { 'x-idempotency-key': `ap01-status-${stamp}` });
    expect(statusRes.status).toBe(201);
    const statusProposalId = String((statusRes.data as { id: string }).id);
    const criteriaRes = await api.callWithToken(jwt, 'POST', '/crm/agent-proposals', {
      kind: 'CUSTOMER_CRITERIA',
      customerId: customer.id,
      payload: { version: before.version, demand: { isDone: true, description: 'Căn 2 phòng ngủ dưới 3 tỷ' } },
      reason: `Khách nói rõ nhu cầu ${stamp}`,
    }, { 'x-idempotency-key': `ap01-criteria-${stamp}` });
    expect(criteriaRes.status).toBe(201);

    // Đề xuất chỉ nằm chờ: khách chưa đổi.
    expect((await customerVersionAndStatus(api, customer.id)).statusCode).toBe(before.statusCode);

    const staff = await loginAs('staff1');
    const confirmRequests: Array<{ method: string; url: string; postData: string | null; headers: Record<string, string> }> = [];
    staff.on('request', async (request) => {
      if (request.method() === 'POST' && /\/crm\/agent-proposals\/[^/]+\/confirm$/.test(request.url())) {
        confirmRequests.push({ method: request.method(), url: request.url(), postData: request.postData(), headers: await request.allHeaders() });
      }
    });

    // Thẻ báo ở chi tiết khách, rồi bấm sang màn đã lọc theo khách.
    await openCustomerDetail(staff, customer.id, customer.fullName);
    await expect(staff.getByText('Có 2 đề xuất của AI đang chờ cho khách này.')).toBeVisible();
    await staff.getByRole('link', { name: 'Xem và xử lý' }).click();
    await expect(staff).toHaveURL(new RegExp(`/agent-proposals\\?customerId=${customer.id}`));
    await expect(staff.getByRole('heading', { name: 'Đề xuất của AI' })).toBeVisible();

    // Huy hiệu ở menu hiện (số chính xác phụ thuộc đề xuất của spec khác nên chỉ kiểm có hiện).
    await expect(staff.getByTestId('pending-proposals-badge')).toBeVisible();

    const statusRow = staff.getByRole('row').filter({ hasText: 'Đổi tình trạng' }).filter({ hasText: customer.fullName });
    const criteriaRow = staff.getByRole('row').filter({ hasText: 'Cập nhật tiêu chí' }).filter({ hasText: customer.fullName });
    await expect(statusRow).toBeVisible();
    await expect(statusRow).toContainText(reasonStatus);
    await expect(statusRow).toContainText(`Trợ lý AI đề xuất ${stamp}`);
    await expect(criteriaRow).toContainText('Nhu cầu: đã đủ');
    await expect(criteriaRow).toContainText('Căn 2 phòng ngủ dưới 3 tỷ');

    await statusRow.getByRole('button', { name: /^Xác nhận đề xuất/ }).click();
    await expect(toast(staff, 'Đã xác nhận đề xuất')).toBeVisible();
    // Làm mới sau khi xử lý: dòng đã xác nhận rời khỏi danh sách "Chờ xử lý"; dòng còn lại vẫn chờ.
    await expect(statusRow).toHaveCount(0);
    await expect(criteriaRow).toBeVisible();

    // Request thật của Chromium: POST, không body, không Content-Type JSON.
    expect(confirmRequests).toHaveLength(1);
    expect(confirmRequests[0].postData).toBeNull();
    expect(confirmRequests[0].headers['content-type']).toBeUndefined();

    // Tác dụng phụ thật: khách đổi tình trạng, đề xuất CONFIRMED do staff1 xử lý.
    const after = await customerVersionAndStatus(api, customer.id);
    expect(after.statusCode).toBe('NET');
    expect(after.version).toBeGreaterThan(before.version);
    const stored = await proposalById(backstage, statusProposalId);
    expect(stored).toMatchObject({ status: 'CONFIRMED' });
    expect(String(stored!.decidedById)).toBe(String(seed.users.staff1.id));
  });

  test('AP-02 từ chối kèm lý do: đề xuất REJECTED, khách không đổi; từ chối không lý do cũng được', async ({ loginAs, api, backstage, seed }) => {
    const stamp = Date.now().toString(36);
    const jwt = await agentJwt(api, seed, stamp);
    const customer = await api.createCustomer({ role: 'staff1', label: 'AP02' });
    const before = await customerVersionAndStatus(api, customer.id);

    const propose = async (code: string, key: string) => {
      const res = await api.callWithToken(jwt, 'POST', '/crm/agent-proposals', {
        kind: 'CUSTOMER_STATUS',
        customerId: customer.id,
        payload: { statusCode: code, version: before.version },
        reason: `Lý do AI ${code} ${stamp}`,
      }, { 'x-idempotency-key': key });
      expect(res.status).toBe(201);
      return String((res.data as { id: string }).id);
    };
    const firstId = await propose('NET', `ap02-a-${stamp}`);
    const secondId = await propose('INTERESTED', `ap02-b-${stamp}`);

    const staff = await loginAs('staff1');
    await staff.goto(`/agent-proposals?customerId=${customer.id}`);
    await expect(staff.getByRole('heading', { name: 'Đề xuất của AI' })).toBeVisible();
    const firstRow = staff.getByRole('row').filter({ hasText: `Lý do AI NET ${stamp}` });
    const secondRow = staff.getByRole('row').filter({ hasText: `Lý do AI INTERESTED ${stamp}` });
    await expect(firstRow).toBeVisible();
    await expect(secondRow).toBeVisible();

    // Từ chối có lý do.
    await firstRow.getByRole('button', { name: /^Từ chối đề xuất/ }).click();
    await staff.getByLabel('Lý do (không bắt buộc)').fill('Khách chưa nói như vậy khi gặp trực tiếp');
    await staff.getByRole('button', { name: 'Từ chối đề xuất', exact: true }).click();
    await expect(toast(staff, 'Đã từ chối đề xuất')).toBeVisible();
    await expect(firstRow).toHaveCount(0);

    // Từ chối không lý do.
    await secondRow.getByRole('button', { name: /^Từ chối đề xuất/ }).click();
    await staff.getByRole('button', { name: 'Từ chối đề xuất', exact: true }).click();
    await expect(secondRow).toHaveCount(0);

    const first = await proposalById(backstage, firstId);
    expect(first).toMatchObject({ status: 'REJECTED', decisionReason: 'Khách chưa nói như vậy khi gặp trực tiếp' });
    expect(String(first!.decidedById)).toBe(String(seed.users.staff1.id));
    const second = await proposalById(backstage, secondId);
    expect(second).toMatchObject({ status: 'REJECTED' });

    // Khách nguyên vẹn.
    expect(await customerVersionAndStatus(api, customer.id)).toEqual(before);

    // Lọc "Đã từ chối" thấy cả hai dòng cùng lý do đã ghi.
    await staff.getByLabel('Lọc theo trạng thái').selectOption({ label: 'Đã từ chối' });
    await expect(staff.getByRole('row').filter({ hasText: 'Lý do từ chối: Khách chưa nói như vậy khi gặp trực tiếp' })).toBeVisible();
    await expect(secondRow).toBeVisible();
  });

  test('AP-03 khách bị sửa sau khi AI đề xuất: xác nhận báo lỗi tiếng Việt, đề xuất FAILED, khách không bị đổi theo đề xuất', async ({ loginAs, api, backstage, seed }) => {
    const stamp = Date.now().toString(36);
    const jwt = await agentJwt(api, seed, stamp);
    const customer = await api.createCustomer({ role: 'staff1', label: 'AP03' });
    const before = await customerVersionAndStatus(api, customer.id);
    const res = await api.callWithToken(jwt, 'POST', '/crm/agent-proposals', {
      kind: 'CUSTOMER_STATUS',
      customerId: customer.id,
      payload: { statusCode: 'NET', version: before.version },
      reason: `Đề xuất sẽ lỗi thời ${stamp}`,
    }, { 'x-idempotency-key': `ap03-${stamp}` });
    expect(res.status).toBe(201);
    const proposalId = String((res.data as { id: string }).id);

    // Người khác sửa khách (version tăng) trước khi nhân viên xác nhận.
    const edit = await api.call('admin', 'PATCH', `/crm/customers/${customer.id}`, { version: before.version, fullName: `${customer.fullName} đã sửa` });
    expect(edit.status).toBe(200);

    const staff = await loginAs('staff1');
    await staff.goto(`/agent-proposals?customerId=${customer.id}`);
    const row = staff.getByRole('row').filter({ hasText: `Đề xuất sẽ lỗi thời ${stamp}` });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /^Xác nhận đề xuất/ }).click();
    await expect(toast(staff, 'không áp dụng được')).toBeVisible();

    // Backend: FAILED với mã VERSION_CONFLICT, khách vẫn tình trạng cũ.
    const stored = await proposalById(backstage, proposalId);
    expect(stored).toMatchObject({ status: 'FAILED', failureCode: 'VERSION_CONFLICT' });
    expect((await customerVersionAndStatus(api, customer.id)).statusCode).toBe(before.statusCode);

    // Giao diện: dòng rời danh sách chờ, lọc "Không áp dụng được" thấy lý do dễ hiểu.
    await expect(row).toHaveCount(0);
    await staff.getByLabel('Lọc theo trạng thái').selectOption({ label: 'Không áp dụng được' });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Khách đã được sửa sau khi AI đề xuất');
  });

  test('AP-04 nhân viên ngoài phạm vi nhóm không thấy đề xuất của khách người khác', async ({ loginAs, api, seed }) => {
    const stamp = Date.now().toString(36);
    const jwt = await agentJwt(api, seed, stamp);
    const customer = await api.createCustomer({ role: 'staff1', label: 'AP04' });
    const { version } = await customerVersionAndStatus(api, customer.id);
    const res = await api.callWithToken(jwt, 'POST', '/crm/agent-proposals', {
      kind: 'CUSTOMER_STATUS',
      customerId: customer.id,
      payload: { statusCode: 'NET', version },
      reason: `Chỉ nhóm 1 được thấy ${stamp}`,
    }, { 'x-idempotency-key': `ap04-${stamp}` });
    expect(res.status).toBe(201);

    // Lọc theo đúng khách này: người ngoài nhóm phải nhận danh sách rỗng (backend lọc theo phạm vi), người trong nhóm thấy dòng.
    const outsider = await loginAs('staff2');
    await outsider.goto(`/agent-proposals?customerId=${customer.id}`);
    await expect(outsider.getByRole('heading', { name: 'Đề xuất của AI' })).toBeVisible();
    await expect(outsider.getByText('Không có đề xuất nào đang chờ bạn xử lý.')).toBeVisible();
    await expect(outsider.getByText(customer.fullName)).toHaveCount(0);

    const insider = await loginAs('staff1');
    await insider.goto(`/agent-proposals?customerId=${customer.id}`);
    await expect(insider.getByText(customer.fullName)).toBeVisible();
  });
});

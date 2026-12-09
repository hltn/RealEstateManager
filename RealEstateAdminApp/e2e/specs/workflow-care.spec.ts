/**
 * CHĂM SÓC KHÁCH THEO WORKFLOW (W9 + W10): chủ workflow tải mẫu Simona và công bố, bật theo dõi cho khách do mình chăm chính,
 * người không phải chăm chính bị khóa (cả ở giao diện lẫn API), gán workflow hàng loạt, lọc "Đang watch", và một bước do agent
 * ghi qua route agent thật hiện thành nhật ký AGENT_NOTICE (kèm liên kết sang đúng nút trên sơ đồ) + thông báo WORKFLOW_NOTICE.
 *
 * Chạy TUẦN TỰ: các bước dựa vào workflow đã công bố ở bước 1 (workflow là của riêng staff1). Backend thật, không mock.
 * Ảnh từng bước lưu ở D:/Jobs/workflow-ui-shots/admin-workflow-NN-*.png.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { URLS } from '../env';
import { uid } from '../lib/api';

const SHOTS_DIR = 'D:/Jobs/workflow-ui-shots';
mkdirSync(SHOTS_DIR, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS_DIR}/admin-workflow-${name}.png`, fullPage: true });

/** File mẫu Simona của chính backend (cùng file nút "Tải file mẫu" của Admin). */
const SIMONA_JSON = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/modules/crm/workflows/__fixtures__/care-workflow-simona.json');
const SIMONA_NAME = 'Chăm sóc nhà đầu tư Simona Heights Quy Nhơn';

test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

test.describe('workflow-care (chăm sóc khách theo workflow)', () => {
  // Dữ liệu dùng chung giữa các bước (chạy tuần tự).
  const shared: { workflowId: string; owned: { id: string; fullName: string }; foreign: { id: string; fullName: string }; stamp: string } = {
    workflowId: '',
    owned: { id: '', fullName: '' },
    foreign: { id: '', fullName: '' },
    stamp: uid(),
  };

  test('WF-01 chủ workflow tải file Simona lên, thấy sơ đồ có mã N01.., công bố: backend có bản v1 đã công bố', async ({ loginAs, backstage, seed }) => {
    const page = await loginAs('staff1');
    await page.goto('/account/workflows');
    await expect(page.getByRole('heading', { name: 'Cài đặt workflow' })).toBeVisible();
    await shot(page, '01-settings-empty');

    await page.getByTestId('wf-file-input').setInputFiles(SIMONA_JSON);
    await expect(page.getByTestId('wf-preview')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: `Xem trước: ${SIMONA_NAME}` })).toBeVisible();
    await expect(page.getByText('Bản nháp, chưa công bố')).toBeVisible();
    // Sơ đồ nạp lười (React Flow): nút đầu và nút kế phải hiện với mã N01/N02.
    await expect(page.getByTestId('wf-node-N01')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wf-node-N02')).toBeVisible();
    await expect(page.getByTestId('wf-node-N01')).toContainText('N01');
    await shot(page, '02-preview-tree-n-codes');

    await page.getByTestId('wf-preview').getByRole('button', { name: 'Công bố', exact: true }).click();
    await shot(page, '03-publish-confirm');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Công bố', exact: true }).click();
    await expect(page.getByText('Đã công bố, bất biến').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, '04-published');

    const rows = await backstage.find('care_workflows', { name: SIMONA_NAME });
    const mine = rows.find((row) => String(row.ownerId) === seed.users.staff1.id);
    expect(mine).toBeTruthy();
    shared.workflowId = String(mine!._id);
    expect(mine!.currentVersion ?? mine!.publishedVersion).toBeGreaterThanOrEqual(1);
    const versions = await backstage.find('care_workflow_versions', { workflowId: mine!._id });
    expect(versions.some((version) => version.status === 'PUBLISHED')).toBe(true);
  });

  test('WF-02 khách do staff1 chăm chính: chọn workflow ("Gán và bật theo dõi") rồi tắt/bật lại; sơ đồ khách hiện nút hiện tại N01 và nút kế N02', async ({ loginAs, api, backstage }) => {
    const customer = await api.createCustomer({ label: `Khách-WF-${shared.stamp}` });
    shared.owned = { id: customer.id, fullName: customer.fullName };
    const page = await loginAs('staff1');
    await page.goto(`/crm/customers/${customer.id}`);
    const card = page.getByRole('region', { name: 'Chăm sóc theo workflow' });
    await expect(card).toBeVisible();
    await expect(card.getByText('Chưa chọn workflow')).toBeVisible();
    await shot(page, '05-customer-card-no-workflow');

    await card.getByRole('button', { name: 'Chọn workflow' }).click();
    await expect(page.getByRole('dialog').getByText(SIMONA_NAME)).toBeVisible();
    await shot(page, '06-picker');
    await page.getByRole('dialog').getByRole('button', { name: 'Gán và bật theo dõi' }).click();
    await expect(card.getByText(SIMONA_NAME)).toBeVisible();
    await expect(card.getByRole('switch', { name: 'Theo dõi bằng workflow' })).toBeChecked();
    await shot(page, '07-customer-card-watching');

    const doc = await backstage.findOne('customers', { fullName: customer.fullName });
    expect(doc!.agentCare).toMatchObject({ enabled: true });
    expect(String(doc!.agentCare.workflowId)).toBe(shared.workflowId);
    expect(await backstage.count('customer_workflow_progress', { customerId: doc!._id, endedAt: null })).toBe(1);

    // Tắt (phải xác nhận) rồi bật lại: tiến độ cũ đóng, tiến độ mới bắt đầu từ nút đầu.
    await card.getByRole('switch', { name: 'Theo dõi bằng workflow' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Tắt theo dõi' }).click();
    await expect(card.getByText('Đang tắt')).toBeVisible();
    await shot(page, '08-customer-card-off');
    await expect.poll(async () => (await backstage.findOne('customers', { _id: doc!._id }))!.agentCare.enabled).toBe(false);
    await card.getByRole('switch', { name: 'Theo dõi bằng workflow' }).click();
    await expect(card.getByRole('switch', { name: 'Theo dõi bằng workflow' })).toBeChecked();
    await expect.poll(async () => (await backstage.findOne('customers', { _id: doc!._id }))!.agentCare.enabled).toBe(true);
    expect(await backstage.count('customer_workflow_progress', { customerId: doc!._id, endedAt: null })).toBe(1);

    await card.getByRole('link', { name: 'Mở sơ đồ' }).click();
    await expect(page).toHaveURL(new RegExp(`/crm/customers/${customer.id}/workflow`));
    await expect(page.getByRole('heading', { name: `Workflow chăm sóc của ${customer.fullName}` })).toBeVisible();
    await expect(page.getByText('Đang chạy', { exact: true })).toBeVisible();
    await expect(page.getByTestId('wf-node-N01')).toHaveAttribute('data-status', 'CURRENT', { timeout: 30_000 });
    await expect(page.getByTestId('wf-node-N02')).toHaveAttribute('data-status', 'NEXT');
    await shot(page, '09-customer-workflow-tree');
  });

  test('WF-03 người không phải chăm chính: giao diện khóa (không có công tắc, có ghi chú) và API trả 403 AGENT_CARE_NOT_PRIMARY', async ({ loginAs, api, backstage, seed }) => {
    // Khách do admin tạo (admin là chăm chính), thêm staff1 làm thành viên: staff1 thấy khách nhưng không phải chăm chính.
    const customer = await api.createCustomer({ role: 'admin', label: `Khách-WF-${shared.stamp}-NP` });
    shared.foreign = { id: customer.id, fullName: customer.fullName };
    const add = await api.call('admin', 'POST', `/crm/customers/${customer.id}/care-team/members`, { userIds: [seed.users.staff1.id] });
    expect(add.status).toBeLessThan(300);

    const page = await loginAs('staff1');
    await page.goto(`/crm/customers/${customer.id}`);
    const card = page.getByRole('region', { name: 'Chăm sóc theo workflow' });
    await expect(card).toBeVisible();
    await expect(card.getByTestId('wf-readonly-note')).toBeVisible();
    await expect(card.getByRole('switch', { name: 'Theo dõi bằng workflow' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: /workflow$/ })).toHaveCount(0);
    await shot(page, '10-non-primary-locked');

    const denied = await api.call('staff1', 'PUT', `/crm/customers/${customer.id}/agent-care`, { enabled: true, workflowId: shared.workflowId });
    expect(denied.status).toBe(403);
    expect(JSON.stringify(denied.data)).toContain('AGENT_CARE_NOT_PRIMARY');
    const doc = await backstage.findOne('customers', { fullName: customer.fullName });
    expect(doc!.agentCare?.enabled ?? false).toBe(false);
  });

  test('WF-04 danh sách: gán workflow hàng loạt (khách của người khác bị bỏ qua có lý do) và lọc "Đang watch"', async ({ loginAs, api, backstage }) => {
    const b = await api.createCustomer({ label: `Khách-WF-${shared.stamp}-B` });
    const c = await api.createCustomer({ label: `Khách-WF-${shared.stamp}-C` });
    const page = await loginAs('staff1');
    await page.goto('/crm/customers');
    await page.getByPlaceholder('Tìm tên, SĐT, mã KH-…').fill(`WF-${shared.stamp}`);
    // Khách đã gán ở WF-02 (A), khách mới B, C và khách của admin (không phải chăm chính) cùng khớp từ khóa.
    // Ô tìm có độ trễ nên đợi danh sách thu về đúng 4 khách (A, B, C, khách của admin) rồi mới chọn.
    await expect(page.getByRole('checkbox', { name: /^Chọn Khách-WF-/ })).toHaveCount(4);
    await shot(page, '11-list-before-bulk');

    for (const name of [b.fullName, c.fullName, shared.foreign.fullName]) await page.getByRole('checkbox', { name: `Chọn ${name}` }).check();
    await page.getByLabel('Hành động hàng loạt').selectOption('ASSIGN_WORKFLOW');
    await page.getByRole('button', { name: 'Áp dụng', exact: true }).click();
    await expect(page.getByRole('dialog').getByText(SIMONA_NAME)).toBeVisible();
    await shot(page, '12-bulk-picker');
    await page.getByRole('dialog').getByRole('button', { name: 'Gán cho 3 khách' }).click();

    const report = page.getByRole('dialog', { name: 'Kết quả gán workflow' });
    await expect(report).toBeVisible();
    await expect(report.getByRole('region', { name: 'Khách bị bỏ qua' }).getByText(shared.foreign.fullName)).toBeVisible();
    await expect(report.getByRole('region', { name: 'Khách đã áp dụng' }).getByText(b.fullName)).toBeVisible();
    await expect(report.getByRole('region', { name: 'Khách đã áp dụng' }).getByText(c.fullName)).toBeVisible();
    await shot(page, '13-bulk-report');
    await report.getByRole('button', { name: 'Đã hiểu' }).click();

    for (const customer of [b, c]) {
      const doc = await backstage.findOne('customers', { fullName: customer.fullName });
      expect(doc!.agentCare).toMatchObject({ enabled: true });
      expect(String(doc!.agentCare.workflowId)).toBe(shared.workflowId);
    }
    const skipped = await backstage.findOne('customers', { fullName: shared.foreign.fullName });
    expect(skipped!.agentCare?.enabled ?? false).toBe(false);

    // Lọc "Đang watch": hiện A, B, C (và nhãn watch), không còn khách của admin.
    await page.getByRole('button', { name: /Bộ lọc nâng cao/ }).click();
    await page.getByRole('group', { name: 'Theo dõi bằng workflow' }).getByRole('button', { name: 'Đang watch' }).click();
    await page.getByRole('contentinfo').getByRole('button', { name: 'Áp dụng' }).click();
    await expect(page.getByRole('checkbox', { name: `Chọn ${b.fullName}` })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: `Chọn ${shared.owned.fullName}` })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: `Chọn ${shared.foreign.fullName}` })).toHaveCount(0);
    await expect(page.getByTestId('watch-badge').first()).toBeVisible();
    await shot(page, '14-list-filter-watching');
  });

  test('WF-05 agent ghi bước qua route thật: nhật ký AGENT_NOTICE kèm liên kết "Xem nút N02 trên sơ đồ ...", thông báo WORKFLOW_NOTICE, bước sai nút bị từ chối', async ({ loginAs, api, backstage }) => {
    test.setTimeout(180_000);
    // Token AI của staff1 (chủ workflow) có PROPOSE; đổi lấy JWT ngắn hạn ở endpoint công khai thật như MCP.
    const created = await api.call('staff1', 'POST', '/me/agent-tokens', { name: `E2E Workflow ${shared.stamp}`, scopes: ['READ', 'PROPOSE'] });
    expect(created.status).toBeLessThan(300);
    const exchange = await fetch(`${URLS.api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: created.data.token }) });
    expect(exchange.status).toBe(201);
    const exchanged = (await exchange.json()) as { data?: { accessToken?: string }; accessToken?: string };
    const agentJwt = exchanged.data?.accessToken ?? exchanged.accessToken ?? '';
    expect(agentJwt).not.toBe('');

    const stepUrl = `${URLS.api}/crm/customers/${shared.owned.id}/workflow/steps`;
    const post = async (body: unknown) => {
      const res = await fetch(stepUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${agentJwt}` }, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    // Nút không nằm trong nextNodes bị từ chối, không ghi gì.
    const bad = await post({ nodeCode: 'N10', kind: 'CARE_MESSAGE', delivery: 'NOTIFY_STAFF', text: 'sai nút' });
    expect(bad.status).toBeGreaterThanOrEqual(400);

    const text = `Chào anh, em gửi bảng dòng tiền Simona ${shared.stamp}`;
    const ok = await post({ nodeCode: 'N02', kind: 'CARE_MESSAGE', delivery: 'NOTIFY_STAFF', text });
    expect(ok.status).toBe(201);
    const customerDoc = await backstage.findOne('customers', { fullName: shared.owned.fullName });
    const logs = await backstage.find('care_logs', { customerId: customerDoc!._id, source: 'AGENT_NOTICE' });
    expect(logs).toHaveLength(1);

    const page = await loginAs('staff1');
    await page.goto(`/crm/customers/${shared.owned.id}`);
    const link = page.getByRole('link', { name: new RegExp(`^Xem nút N02 trên sơ đồ`) });
    await expect(link).toBeVisible();
    await expect(page.getByText(text).first()).toBeVisible();
    await expect(link).toHaveAttribute('href', /\/workflow\?node=N02&version=1$/);
    await shot(page, '15-timeline-agent-notice');

    // Thông báo WORKFLOW_NOTICE trong chuông / màn Thông báo.
    await page.goto('/notifications');
    const item = page.getByTestId('workflow-notice-item').filter({ hasText: text }).first();
    await expect(async () => {
      await page.reload();
      await expect(item).toBeVisible({ timeout: 5_000 });
    }).toPass({ intervals: [3_000], timeout: 90_000 });
    await shot(page, '16-notifications-workflow-notice');

    // Liên kết ở nhật ký dẫn đúng sang sơ đồ, đã chọn sẵn nút N02.
    await page.goto(`/crm/customers/${shared.owned.id}`);
    await link.click();
    await expect(page).toHaveURL(/\/workflow\?node=N02&version=1$/);
    await expect(page.getByTestId('wf-node-N02')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('wf-node-detail')).toBeVisible();
    await shot(page, '17-workflow-node-from-link');

    // Tiến độ: nút hiện tại đã sang N02.
    const progress = await backstage.findOne('customer_workflow_progress', { customerId: customerDoc!._id, endedAt: null });
    expect(progress!.currentNode).toBe('N02');
  });

  test('WF-06 cài đặt thông báo liệt kê hai loại mới của agent', async ({ loginAs }) => {
    const page = await loginAs('staff1');
    await page.goto('/notification-settings');
    await expect(page.getByText('Agent nhắc nhắn khách')).toBeVisible();
    await expect(page.getByText('Agent tạo lịch hẹn')).toBeVisible();
    await shot(page, '18-notification-settings');
  });
});

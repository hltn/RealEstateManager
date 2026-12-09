/**
 * Token AI THUỘC TÀI KHOẢN (kế hoạch docs/09 .../02_Ke_Hoach_Token_Theo_Tai_Khoan.md, nhóm B): mỗi tài khoản có vai trò CRM tự tạo,
 * sửa, tắt/bật, xoay vòng, xóa token của mình ở `/account/ai-tokens`; Admin xem hộ token của tài khoản khác ở `/users/:id/ai-tokens`.
 * Thay cho bản "Tài khoản AI" cũ (tài khoản dịch vụ) đã bị gỡ.
 *
 * Kiểm cả hai phía: giao diện thật và tác dụng phụ ở backend/Mongo (chủ token, scope, băm, xóa mềm, audit không chứa token,
 * token cũ chết sau xoay vòng, người ngoài 403/404). Ảnh chụp từng bước lưu ở D:/Jobs/workflow-ui-shots/.
 */
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { ACCOUNTS, TEST_PASSWORD, URLS } from '../env';
import { toast } from '../lib/ui';

const SHOTS_DIR = 'D:/Jobs/workflow-ui-shots';
mkdirSync(SHOTS_DIR, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS_DIR}/admin-ai-tokens-${name}.png`, fullPage: true });

type ApiResult = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Gọi API thật bằng access token của một tài khoản seed. */
async function call(accessToken: string, method: string, path: string, body?: unknown): Promise<ApiResult> {
  const res = await fetch(`${URLS.api}${path}`, {
    method,
    // Fastify từ chối content-type JSON kèm body rỗng (400), nên chỉ đặt khi có body.
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `Bearer ${accessToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Đổi token AI lấy JWT ngắn hạn ở endpoint công khai thật; trả mã HTTP (201 = token còn dùng được). */
async function exchange(token: string): Promise<number> {
  const res = await fetch(`${URLS.api}/auth/agent-tokens/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  return res.status;
}

const stamp = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

test.describe('agent-credentials (token AI theo tài khoản)', () => {
  test('AT-01 Staff đăng nhập bằng form, tạo token (hiện một lần), sao chép, tắt/bật, sửa, xoay vòng, xóa: backend khớp từng bước', async ({ page, backstage, seed }) => {
    const name = `Dify E2E ${stamp()}`;
    const renamed = `${name} v2`;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URLS.admin });

    // Đăng nhập thật bằng form (không dùng loginAs) rồi vào Token AI từ menu người dùng.
    await page.goto('/login');
    await page.getByLabel('Email').fill(ACCOUNTS.staff1.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(TEST_PASSWORD);
    await page.getByTestId('login-submit').click();
    await expect(page.getByRole('heading', { name: 'Việc hôm nay' })).toBeVisible();

    await page.getByTestId('user-menu-toggle').click();
    await page.getByTestId('user-menu-ai-tokens').click();
    await expect(page).toHaveURL(/\/account\/ai-tokens$/);
    await expect(page.getByRole('heading', { name: 'Token AI', exact: true })).toBeVisible();
    await expect(page.getByText(/giao ∩ scope/)).toBeVisible();
    // Skeleton đã thay bằng nội dung thật: không còn hàng giả.
    await expect(page.locator('tr[aria-hidden="true"]')).toHaveCount(0);
    await shot(page, '01-staff-list-empty');

    // Tạo: WRITE_APPOINTMENT KHÔNG chọn sẵn; chọn thêm rồi tạo.
    await page.getByRole('button', { name: 'Tạo token' }).click();
    await page.getByLabel('Tên token').fill(name);
    await expect(page.getByRole('checkbox', { name: /Đọc/ })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Tạo lịch hẹn/ })).not.toBeChecked();
    await page.getByRole('checkbox', { name: /Tạo lịch hẹn/ }).check();
    await shot(page, '02-staff-create-form');
    await page.getByRole('button', { name: 'Tạo và nhận token' }).click();

    const tokenInput = page.getByRole('textbox', { name: 'Token', exact: true });
    await expect(tokenInput).toBeVisible();
    await expect(page.getByText(/Token chỉ hiện đúng một lần/)).toBeVisible();
    const token1 = await tokenInput.inputValue();
    expect(token1).toMatch(/^rem_/);
    await shot(page, '03-staff-token-shown-once');

    // Esc không đóng được khi chưa sao chép (tránh mất token do lỡ tay).
    await page.keyboard.press('Escape');
    await expect(tokenInput).toBeVisible();
    await page.getByRole('button', { name: 'Sao chép token' }).click();
    await expect(page.getByRole('button', { name: 'Đã sao chép' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token1);

    // Backend: chủ là staff1, scope đúng, chỉ lưu băm, audit không chứa token, token đổi được JWT.
    const created = await backstage.findOne('agent_credentials', { name });
    expect(created).toBeTruthy();
    expect(String(created!.ownerId)).toBe(seed.users.staff1.id);
    expect(created!.scopes).toEqual(['READ', 'WRITE_APPOINTMENT']);
    expect(created!.status).toBe('ACTIVE');
    expect(created!.tokenPrefix).toBe(token1.slice(0, 8));
    expect(JSON.stringify(created)).not.toContain(token1);
    expect((await backstage.find('crm_audit_logs', { entityId: created!._id })).length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(await backstage.find('crm_audit_logs', { entityId: created!._id }))).not.toContain(token1);
    expect(await exchange(token1)).toBe(201);

    // Đóng: token biến mất khỏi DOM và mọi storage.
    await page.getByRole('button', { name: 'Tôi đã lưu token' }).click();
    await expect(tokenInput).toBeHidden();
    expect(await page.content()).not.toContain(token1);
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain(token1);

    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByText(`${token1.slice(0, 8)}…`)).toBeVisible();
    await expect(row.getByText('Hoạt động')).toBeVisible();
    await expect(row.getByLabel(`Quyền của ${name}`)).toContainText('Tạo lịch hẹn');
    await expect(page.getByTestId('ai-token-count')).toContainText('1/10 token');
    await shot(page, '04-staff-list-with-token');

    // Tắt rồi bật: dòng đổi ngay; token tắt không đổi được JWT, bật lại thì đổi được.
    await row.getByRole('button', { name: `Tắt ${name}` }).click();
    await expect(row.getByText('Đã tắt')).toBeVisible();
    await expect.poll(async () => (await backstage.findOne('agent_credentials', { _id: created!._id }))!.status).toBe('DISABLED');
    expect(await exchange(token1)).toBe(401);
    await shot(page, '05-staff-token-disabled');
    await row.getByRole('button', { name: `Bật ${name}` }).click();
    await expect(row.getByText('Hoạt động')).toBeVisible();
    await expect.poll(async () => (await backstage.findOne('agent_credentials', { _id: created!._id }))!.status).toBe('ACTIVE');
    expect(await exchange(token1)).toBe(201);

    // Sửa tên và bỏ scope tạo lịch hẹn.
    await row.getByRole('button', { name: `Sửa ${name}` }).click();
    await expect(page.getByLabel('Tên token')).toHaveValue(name);
    await page.getByLabel('Tên token').fill(renamed);
    await page.getByRole('checkbox', { name: /Tạo lịch hẹn/ }).uncheck();
    await page.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(toast(page, 'Đã lưu thay đổi token.')).toBeVisible();
    const row2 = page.getByRole('row').filter({ hasText: renamed });
    await expect(row2).toBeVisible();
    await expect(row2.getByLabel(`Quyền của ${renamed}`)).not.toContainText('Tạo lịch hẹn');
    expect(await backstage.findOne('agent_credentials', { _id: created!._id })).toMatchObject({ name: renamed, scopes: ['READ'] });

    // Xoay vòng: phải xác nhận, token cũ chết ngay, token mới đổi được.
    await row2.getByRole('button', { name: `Xoay vòng token ${renamed}` }).click();
    await shot(page, '06-staff-rotate-confirm');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Xoay vòng' }).click();
    await expect(tokenInput).toBeVisible();
    const token2 = await tokenInput.inputValue();
    expect(token2).not.toBe(token1);
    expect(await exchange(token1)).toBe(401);
    expect(await exchange(token2)).toBe(201);
    await page.getByRole('button', { name: 'Sao chép token' }).click();
    await page.getByRole('button', { name: 'Tôi đã lưu token' }).click();
    await expect(tokenInput).toBeHidden();
    expect(await page.content()).not.toContain(token2);

    // Xóa: phải xác nhận, dòng biến mất, xóa MỀM ở Mongo, token không đổi được nữa.
    await row2.getByRole('button', { name: `Xóa ${renamed}` }).click();
    await shot(page, '07-staff-delete-confirm');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa token' }).click();
    await expect(toast(page, 'Đã xóa token. Token cũ không đổi được nữa.')).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: renamed })).toHaveCount(0);
    const deleted = await backstage.findOne('agent_credentials', { _id: created!._id });
    expect(deleted!.deletedAt).toBeTruthy();
    expect(await exchange(token2)).toBe(401);
  });

  test('AT-02 giới hạn 10 token: đủ 10 thì khóa nút tạo, API trả 409; xóa một thì tạo lại được', async ({ loginAs, seed }) => {
    const token = seed.users.staff2.accessToken;
    const tag = stamp();
    for (let index = 0; index < 10; index += 1) {
      const res = await call(token, 'POST', '/me/agent-tokens', { name: `Bot ${tag} ${index}`, scopes: ['READ'] });
      expect(res.status).toBe(201);
    }
    const eleventh = await call(token, 'POST', '/me/agent-tokens', { name: `Bot ${tag} 11`, scopes: ['READ'] });
    expect(eleventh.status).toBe(409);
    expect(eleventh.body.errorCode).toBe('AGENT_CREDENTIAL_LIMIT_EXCEEDED');

    const page = await loginAs('staff2');
    await page.goto('/account/ai-tokens');
    await expect(page.getByTestId('ai-token-count')).toContainText('10/10 token');
    await expect(page.getByRole('button', { name: 'Tạo token' })).toBeDisabled();
    await expect(page.getByRole('status').filter({ hasText: 'Đã đủ 10 token' })).toBeVisible();
    await shot(page, '08-staff-limit-10');

    await page.getByRole('button', { name: `Xóa Bot ${tag} 3` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa token' }).click();
    await expect(page.getByTestId('ai-token-count')).toContainText('9/10 token');
    await expect(page.getByRole('button', { name: 'Tạo token' })).toBeEnabled();

    await page.getByRole('button', { name: 'Tạo token' }).click();
    await page.getByLabel('Tên token').fill(`Bot ${tag} mới`);
    await page.getByRole('button', { name: 'Tạo và nhận token' }).click();
    await expect(page.getByRole('textbox', { name: 'Token', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sao chép token' }).click();
    await page.getByRole('button', { name: 'Tôi đã lưu token' }).click();
    await expect(page.getByTestId('ai-token-count')).toContainText('10/10 token');

    // Dọn: xóa hết token của staff2 để không ảnh hưởng spec khác (kể cả lần chạy lại).
    const list = await call(token, 'GET', '/me/agent-tokens');
    for (const item of list.body.data) expect((await call(token, 'DELETE', `/me/agent-tokens/${item._id}`)).status).toBe(204);
  });

  test('AT-03 Admin mở token của tài khoản khác từ quản lý người dùng, tạo hộ; chủ token thấy token đó, Admin không thấy ở danh sách của mình', async ({ loginAs, backstage, seed }) => {
    const name = `Admin tạo hộ ${stamp()}`;
    const admin = await loginAs('admin');
    await admin.goto('/users');
    await admin.getByRole('button', { name: `Token AI của ${ACCOUNTS.staff1.displayName}` }).click();
    await expect(admin).toHaveURL(new RegExp(`/users/${seed.users.staff1.id}/ai-tokens$`));
    await expect(admin.getByRole('status').filter({ hasText: `Đang xem token của ${ACCOUNTS.staff1.displayName}` })).toBeVisible();
    await shot(admin, '09-admin-viewing-staff1');

    await admin.getByRole('button', { name: 'Tạo token' }).click();
    await admin.getByLabel('Tên token').fill(name);
    await admin.getByRole('button', { name: 'Tạo và nhận token' }).click();
    const tokenInput = admin.getByRole('textbox', { name: 'Token', exact: true });
    await expect(tokenInput).toBeVisible();
    const token = await tokenInput.inputValue();
    await admin.getByRole('button', { name: 'Sao chép token' }).click();
    await admin.getByRole('button', { name: 'Tôi đã lưu token' }).click();
    await expect(admin.getByRole('row').filter({ hasText: name })).toBeVisible();
    await shot(admin, '10-admin-created-for-staff1');

    // Chủ token là staff1 (không phải Admin); token đổi được JWT mang danh tính staff1.
    const doc = await backstage.findOne('agent_credentials', { name });
    expect(String(doc!.ownerId)).toBe(seed.users.staff1.id);
    expect(String(doc!.createdBy)).toBe(seed.users.admin.id);
    expect(await exchange(token)).toBe(201);

    // Danh sách token của chính Admin không có token này.
    await admin.goto('/account/ai-tokens');
    await expect(admin.getByRole('heading', { name: 'Token AI', exact: true })).toBeVisible();
    await expect(admin.getByRole('row').filter({ hasText: name })).toHaveCount(0);

    // Staff1 thấy token ở màn của mình.
    const staff1 = await loginAs('staff1');
    await staff1.goto('/account/ai-tokens');
    await expect(staff1.getByRole('row').filter({ hasText: name })).toBeVisible();
    await shot(staff1, '11-staff1-sees-admin-created-token');

    // Dọn qua giao diện của chủ token.
    await staff1.getByRole('button', { name: `Xóa ${name}` }).click();
    await staff1.getByRole('alertdialog').getByRole('button', { name: 'Xóa token' }).click();
    await expect(staff1.getByRole('row').filter({ hasText: name })).toHaveCount(0);
  });

  test('AT-04 Manager/Staff không xem được token của người khác: màn Admin bị chuyển đi, API 403, token người khác 404', async ({ loginAs, seed }) => {
    const { admin, mgr1, staff1 } = seed.users;
    const adminToken = await call(admin.accessToken, 'POST', '/me/agent-tokens', { name: `Của Admin ${stamp()}`, scopes: ['READ'] });
    expect(adminToken.status).toBe(201);
    const adminTokenId = adminToken.body.data._id as string;

    // Giao diện: Manager gõ URL màn Admin thì bị chuyển về CRM, không thấy màn Token AI của người khác.
    const mgr = await loginAs('mgr1');
    await mgr.goto(`/users/${staff1.id}/ai-tokens`);
    await expect(mgr).toHaveURL(/\/crm\/today/);
    await expect(mgr.getByText(/Đang xem token của/)).toBeHidden();
    await shot(mgr, '12-manager-blocked-from-user-tokens');
    // Nhưng Manager vẫn có token của MÌNH.
    await mgr.goto('/account/ai-tokens');
    await expect(mgr.getByRole('heading', { name: 'Token AI', exact: true })).toBeVisible();
    await expect(mgr.getByRole('row').filter({ hasText: 'Của Admin' })).toHaveCount(0);

    // API: /users/:id/agent-tokens chỉ Admin (403 cho Manager và Staff).
    expect((await call(mgr1.accessToken, 'GET', `/users/${staff1.id}/agent-tokens`)).status).toBe(403);
    expect((await call(staff1.accessToken, 'GET', `/users/${admin.id}/agent-tokens`)).status).toBe(403);
    expect((await call(staff1.accessToken, 'POST', `/users/${admin.id}/agent-tokens`, { name: 'x', scopes: ['READ'] })).status).toBe(403);

    // API: token của người khác dùng đường /me thì 404 (không lộ là có tồn tại), kể cả thao tác ghi.
    for (const [method, path] of [
      ['PATCH', `/me/agent-tokens/${adminTokenId}`],
      ['POST', `/me/agent-tokens/${adminTokenId}/rotate`],
      ['POST', `/me/agent-tokens/${adminTokenId}/disable`],
      ['DELETE', `/me/agent-tokens/${adminTokenId}`],
    ] as const) {
      const res = await call(staff1.accessToken, method, path, method === 'PATCH' ? { name: 'chiếm' } : undefined);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    // Danh sách của staff1 không chứa token của Admin.
    const list = await call(staff1.accessToken, 'GET', '/me/agent-tokens');
    expect(list.status).toBe(200);
    expect(list.body.data.map((item: { _id: string }) => item._id)).not.toContain(adminTokenId);

    // Không đăng nhập: 401.
    const anonymous = await fetch(`${URLS.api}/me/agent-tokens`);
    expect(anonymous.status).toBe(401);

    // Token của Admin còn nguyên sau các cú thử của staff1; dọn.
    expect((await call(admin.accessToken, 'GET', '/me/agent-tokens')).body.data.map((item: { _id: string }) => item._id)).toContain(adminTokenId);
    expect((await call(admin.accessToken, 'DELETE', `/me/agent-tokens/${adminTokenId}`)).status).toBe(204);
  });
});

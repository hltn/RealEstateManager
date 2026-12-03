/**
 * Tài khoản AI (Agent credential, bước 3 của kế hoạch MCP): Admin tạo/xoay vòng/thu hồi credential trên giao diện thật.
 * Kiểm: token chỉ hiện một lần và biến mất khỏi DOM/storage sau khi đóng; user dịch vụ MANAGER được thêm vào `managerIds`
 * của nhóm; sau xoay vòng token cũ không đổi được nữa; sau thu hồi token mới cũng không đổi được; Manager bị chặn khỏi màn.
 */
import { test, expect } from '../fixtures';
import { URLS } from '../env';
import { toast } from '../lib/ui';

/** Đổi token AI lấy JWT ngắn hạn ở endpoint công khai thật; trả mã HTTP. */
async function exchange(token: string): Promise<number> {
  const res = await fetch(`${URLS.api}/auth/agent-tokens/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  return res.status;
}

test.describe('agent-credentials', () => {
  test('AC-01 Admin tạo MANAGER có nhóm, token hiện một lần, xoay vòng rồi thu hồi: backend khớp từng bước', async ({ loginAs, backstage, seed }) => {
    const stamp = Date.now().toString(36);
    const credName = `Dify E2E ${stamp}`;
    const botName = `Trợ lý AI E2E ${stamp}`;

    const admin = await loginAs('admin');
    await admin.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URLS.admin });
    await admin.goto('/agent-credentials');
    await expect(admin.getByRole('heading', { name: 'Tài khoản AI' })).toBeVisible();

    // Tạo: MANAGER + Nhóm E2E 2 (nhóm chưa có quản lý nào).
    await admin.getByRole('button', { name: 'Tạo tài khoản AI' }).click();
    await admin.getByLabel('Tên credential').fill(credName);
    await admin.getByLabel('Tên hiển thị của tài khoản AI').fill(botName);
    await admin.getByText('Quản lý (MANAGER)', { exact: true }).click();
    await admin.getByText('Nhóm E2E 2', { exact: true }).click();
    await admin.getByRole('button', { name: 'Tạo và nhận token' }).click();

    const tokenInput = admin.getByRole('textbox', { name: 'Token', exact: true });
    await expect(tokenInput).toBeVisible();
    await expect(admin.getByText(/Token chỉ hiện đúng một lần/)).toBeVisible();
    const token1 = await tokenInput.inputValue();
    expect(token1).toMatch(/^rem_/);

    // Esc không đóng được khi chưa sao chép (tránh mất token do lỡ tay).
    await admin.keyboard.press('Escape');
    await expect(tokenInput).toBeVisible();

    await admin.getByRole('button', { name: 'Sao chép token' }).click();
    await expect(admin.getByRole('button', { name: 'Đã sao chép' })).toBeVisible();
    expect(await admin.evaluate(() => navigator.clipboard.readText())).toBe(token1);

    // Backend: đổi được token, user dịch vụ là MANAGER của nhóm, audit không chứa token.
    expect(await exchange(token1)).toBe(201);
    const cred = await backstage.findOne('agent_credentials', { name: credName });
    expect(cred).toBeTruthy();
    const botId = cred!.serviceUserId;
    const bot = await backstage.findOne('users', { _id: botId });
    expect(bot).toMatchObject({ role: 'MANAGER', isServiceAccount: true, displayName: botName });
    const team = await backstage.findOne('teams', { name: 'Nhóm E2E 2' });
    expect(team!.managerIds.map(String)).toContain(String(botId));
    expect(String(seed.teams.team2)).toBe(String(team!._id));
    const audits = await backstage.find('crm_audit_logs', { entityId: cred!._id });
    expect(JSON.stringify(audits)).not.toContain(token1);

    // Đóng: token biến mất khỏi DOM và mọi storage.
    await admin.getByRole('button', { name: 'Tôi đã lưu token' }).click();
    await expect(tokenInput).toBeHidden();
    expect(await admin.content()).not.toContain(token1);
    const stored = await admin.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    expect(stored).not.toContain(token1);

    // Dòng mới ở danh sách: tiền tố token, tài khoản AI, vai trò · nhóm, trạng thái.
    const row = admin.getByRole('row').filter({ hasText: credName });
    await expect(row).toBeVisible();
    await expect(row.getByText(botName)).toBeVisible();
    await expect(row.getByText('MANAGER · Nhóm E2E 2')).toBeVisible();
    await expect(row.getByText('Hoạt động')).toBeVisible();
    await expect(row.getByText(`${token1.slice(0, 8)}…`)).toBeVisible();

    // Xoay vòng: phải xác nhận, token cũ chết ngay, token mới đổi được.
    await row.getByRole('button', { name: `Xoay vòng token ${credName}` }).click();
    await admin.getByRole('alertdialog').getByRole('button', { name: 'Xoay vòng' }).click();
    await expect(tokenInput).toBeVisible();
    const token2 = await tokenInput.inputValue();
    expect(token2).not.toBe(token1);
    expect(await exchange(token1)).toBe(401);
    expect(await exchange(token2)).toBe(201);
    await admin.getByRole('button', { name: 'Sao chép token' }).click();
    await admin.getByRole('button', { name: 'Tôi đã lưu token' }).click();
    await expect(tokenInput).toBeHidden();
    expect(await admin.content()).not.toContain(token2);

    // Thu hồi: dòng đổi trạng thái, token mới cũng không đổi được, không xoay vòng được nữa.
    await row.getByRole('button', { name: `Thu hồi ${credName}` }).click();
    await admin.getByRole('alertdialog').getByRole('button', { name: 'Thu hồi' }).click();
    await expect(toast(admin, 'Đã thu hồi credential')).toBeVisible();
    await expect(row.getByText('Đã thu hồi')).toBeVisible();
    await expect(row.getByRole('button', { name: `Xoay vòng token ${credName}` })).toBeDisabled();
    expect(await exchange(token2)).toBe(401);
    expect((await backstage.findOne('agent_credentials', { _id: cred!._id }))!.status).toBe('REVOKED');
  });

  test('AC-02 Manager không vào được màn Tài khoản AI', async ({ loginAs }) => {
    const mgr = await loginAs('mgr1');
    await mgr.goto('/agent-credentials');
    await expect(mgr.getByRole('heading', { name: 'Tài khoản AI' })).toBeHidden();
    await expect(mgr.getByRole('button', { name: 'Tạo tài khoản AI' })).toBeHidden();
  });
});

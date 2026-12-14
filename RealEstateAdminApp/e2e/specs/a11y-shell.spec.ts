import { test, expect } from '../fixtures';

// Vỏ ứng dụng (AppLayout): skip link, landmark `main`, và giảm chuyển động. Chạy trên backend thật, đăng nhập bằng loginAs.

test('skip link: Tab đầu tiên tới liên kết "Bỏ qua đến nội dung chính", Enter chuyển tiêu điểm vào <main>', async ({ loginAs }) => {
  const page = await loginAs('staff1');
  await page.goto('/crm/today');
  await expect(page.getByRole('heading', { name: 'Việc hôm nay' }).first()).toBeVisible();

  // Đúng một landmark main, có id để skip link nhảy tới.
  await expect(page.getByRole('main')).toHaveCount(1);

  // Đưa tiêu điểm về đầu tài liệu rồi Tab: phần tử đầu tiên trong thứ tự Tab phải là skip link.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Bỏ qua đến nội dung chính' });
  await expect(skip).toBeFocused();
  // Hiện ra khi nhận tiêu điểm (không còn là sr-only 1px).
  const box = await skip.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(40);

  await page.keyboard.press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();
  // Giữ nguyên trang, không bị router đổi hash/URL.
  await expect(page).toHaveURL(/\/crm\/today$/);
});

test('giảm chuyển động: hệ điều hành bật reduce thì transition trang trí bị rút về ~0; tắt reduce thì trở lại 300ms', async ({ loginAs }) => {
  const page = await loginAs('staff1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/crm/today');
  await expect(page.getByRole('main')).toBeVisible();

  // Khung nội dung có `transition-all duration-300` trong AppLayout.
  const duration = await page.locator('div.transition-all.duration-300').first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(parseFloat(duration)).toBeLessThan(0.01);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const normal = await page.locator('div.transition-all.duration-300').first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(parseFloat(normal)).toBeCloseTo(0.3, 2);
});

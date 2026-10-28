// Chặn lệch token giữa web (khối @theme của index.css) và app di động (tailwind.config.generated.cjs).
// Chạy: `npm test -w @stnd/design-tokens` (node:test, không cần vitest).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { CSS_PATH, GENERATED_PATH, generateFromCss } from './extract-theme.mjs';
import { extractThemeBlock, parseTheme } from './theme-parser.mjs';

const require = createRequire(import.meta.url);
const css = readFileSync(CSS_PATH, 'utf8').replace(/\r\n/g, '\n');
const committed = readFileSync(GENERATED_PATH, 'utf8').replace(/\r\n/g, '\n');

describe('chống lệch web <-> mobile (sinh lại == file đã commit)', () => {
  it('file đã commit khớp 100% với kết quả sinh lại từ index.css', () => {
    assert.equal(
      committed,
      generateFromCss(css),
      'tailwind.config.generated.cjs lệch index.css: chạy `npm run extract -w @stnd/design-tokens` rồi commit (hoặc hoàn tác sửa token ở một phía).',
    );
  });

  it('ĐỎ khi sửa một token màu ở phía web (index.css) mà không sinh lại', () => {
    const edited = css.replace('--color-brand-500: #465fff;', '--color-brand-500: #465ffe;');
    assert.notEqual(edited, css, 'mẫu sửa không áp dụng được: token brand-500 đã đổi? cập nhật test');
    assert.notEqual(generateFromCss(edited), committed);
  });

  it('ĐỎ khi sửa một token ở phía mobile (file sinh ra) mà index.css giữ nguyên', () => {
    const edited = committed.replace('"500": "#465fff"', '"500": "#000000"');
    assert.notEqual(edited, committed, 'mẫu sửa không áp dụng được: cập nhật test');
    assert.notEqual(generateFromCss(css), edited);
  });

  it('ĐỎ khi thêm/xóa một token (đổi cỡ chữ và đổi chiều cao dòng)', () => {
    assert.notEqual(generateFromCss(css.replace('--text-theme-sm: 14px;', '--text-theme-sm: 15px;')), committed);
    assert.notEqual(generateFromCss(css.replace('--text-theme-sm--line-height: 20px;', '--text-theme-sm--line-height: 21px;')), committed);
    assert.notEqual(generateFromCss(css.replace('--color-theme-pink-500: #ee46bc;', '--color-theme-pink-500: #ee46bc;\n  --color-theme-teal-500: #14b8a6;')), committed);
    assert.notEqual(generateFromCss(css.replace('  --color-theme-pink-500: #ee46bc;\n', '')), committed);
  });
});

describe('phủ đủ token: mọi --color-* và --text-* của @theme có mặt trong file sinh ra', () => {
  const block = extractThemeBlock(css);
  const generated = require('./tailwind.config.generated.cjs').theme.extend;

  const flatColors = Object.entries(generated.colors).flatMap(([name, value]) =>
    typeof value === 'string' ? [[name, value]] : Object.entries(value).map(([shade, hex]) => [`${name}-${shade}`, hex]),
  );

  it('số màu và giá trị từng màu khớp CSS (đếm độc lập bằng regex khác)', () => {
    const fromCss = [...block.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]);
    assert.ok(fromCss.length >= 80, `chỉ đọc được ${fromCss.length} màu: parser hỏng?`);
    assert.deepEqual(Object.fromEntries(flatColors), Object.fromEntries(fromCss));
  });

  it('cỡ chữ + chiều cao dòng khớp CSS', () => {
    const sizes = [...block.matchAll(/--text-([a-z0-9-]+):\s*(\d+px);/g)].filter(([, name]) => !name.endsWith('--line-height')).map(([, name, value]) => [name, value]);
    assert.ok(sizes.length >= 8);
    for (const [name, value] of sizes) {
      const lineHeight = new RegExp(`--text-${name}--line-height:\\s*(\\d+px);`).exec(block)?.[1];
      assert.deepEqual(generated.fontSize[name], [value, { lineHeight }], `fontSize.${name}`);
    }
    assert.equal(Object.keys(generated.fontSize).length, sizes.length);
  });

  it('parseTheme báo lỗi rõ thay vì sinh rỗng khi CSS hỏng', () => {
    assert.throws(() => parseTheme('body { color: red }'), /@theme/);
    assert.throws(() => parseTheme('@theme {\n  --text-x: 10px;\n}'), /line-height/);
    assert.throws(() => parseTheme('@theme {\n  --breakpoint-sm: 640px;\n}'), /không có màu/);
  });
});

describe('cấu hình sinh ra dùng được với Tailwind 3 (engine của NativeWind 4)', () => {
  it('biên dịch bg-brand-500, text-theme-sm, bg-gray-dark, dark:text-error-600 ra đúng giá trị', async () => {
    const tailwind = require('tailwindcss');
    const postcss = require('postcss');
    const result = await postcss([
      tailwind({
        presets: [require('./tailwind.config.generated.cjs')],
        content: [{ raw: 'bg-brand-500 text-theme-sm bg-gray-dark dark:text-error-600 text-title-lg bg-theme-pink-500 text-white', extension: 'html' }],
        corePlugins: { preflight: false },
      }),
    ]).process('@tailwind utilities;', { from: undefined });
    const out = result.css;
    assert.match(out, /\.bg-brand-500\s*\{[^}]*rgb\(70 95 255/);
    assert.match(out, /\.text-theme-sm\s*\{[^}]*font-size:\s*14px;[^}]*line-height:\s*20px/);
    assert.match(out, /\.bg-gray-dark\s*\{[^}]*rgb\(26 34 49/);
    assert.match(out, /\.dark\\:text-error-600:is\(\.dark \*\)|\.dark \.dark\\:text-error-600/);
    assert.match(out, /\.text-title-lg\s*\{[^}]*font-size:\s*48px;[^}]*line-height:\s*60px/);
    assert.match(out, /\.bg-theme-pink-500\s*\{[^}]*rgb\(238 70 188/);
    assert.match(out, /\.text-white\s*\{[^}]*rgb\(255 255 255/);
  });
});

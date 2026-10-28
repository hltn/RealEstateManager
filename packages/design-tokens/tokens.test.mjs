// Chặn lệch token giữa web (khối @theme của index.css) và app di động (tailwind.config.generated.cjs).
// Chạy: `npm test -w @stnd/design-tokens` (node:test, không cần vitest). CI nối `npm run tokens:check` ở gốc repo.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CSS_PATH, GENERATED_PATH, generateFromCss } from './extract-theme.mjs';
import { extractThemeBlock, parseTheme } from './theme-parser.mjs';

const require = createRequire(import.meta.url);
const SCRIPT = fileURLToPath(new URL('./extract-theme.mjs', import.meta.url));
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
});

// Các test dưới đây chạy CHÍNH script thật (`extract-theme.mjs --check`) như CI sẽ chạy, trên BẢN SAO TẠM của hai phía đã bị sửa
// một token, và đòi hỏi script thoát mã 1. Có đối chứng dương (bản sao không sửa thì thoát mã 0) nên script luôn đỏ/xanh đúng lúc.
describe('script --check đỏ khi một phía bị sửa token (chạy thật trên bản sao tạm)', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'stnd-tokens-'));
  after(() => rmSync(workDir, { recursive: true, force: true }));

  /** Ghi bản sao (đã sửa) của một phía rồi chạy `--check` với phía kia để nguyên (file thật). */
  const runCheck = ({ cssText = css, generatedText = committed }) => {
    const cssFile = join(workDir, 'index.css');
    const generatedFile = join(workDir, 'tailwind.config.generated.cjs');
    writeFileSync(cssFile, cssText);
    writeFileSync(generatedFile, generatedText);
    return spawnSync(process.execPath, [SCRIPT, '--check', '--css', cssFile, '--generated', generatedFile], { encoding: 'utf8' });
  };

  /** Áp một phép sửa và đảm bảo nó thật sự đổi nội dung (mẫu sửa hỏng thì test báo ngay, không im lặng xanh). */
  const mutate = (text, from, to) => {
    assert.ok(text.includes(from), `mẫu sửa không áp dụng được (không thấy "${from}"): cập nhật test`);
    return text.replace(from, to);
  };

  it('đối chứng dương: hai bản sao KHÔNG sửa thì --check thoát mã 0', () => {
    const result = runCheck({});
    assert.equal(result.status, 0, result.stderr);
  });

  it('sửa màu ở phía web (index.css): --check thoát mã 1 và nêu cách khắc phục', () => {
    const result = runCheck({ cssText: mutate(css, '--color-brand-500: #465fff;', '--color-brand-500: #465ffe;') });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /lệch index\.css/);
  });

  it('sửa màu ở phía mobile (file sinh ra) khi index.css giữ nguyên: --check thoát mã 1', () => {
    const result = runCheck({ generatedText: mutate(committed, '"500": "#465fff"', '"500": "#000000"') });
    assert.equal(result.status, 1);
  });

  it('đổi cỡ chữ hoặc chiều cao dòng ở web: --check thoát mã 1', () => {
    assert.equal(runCheck({ cssText: mutate(css, '--text-theme-sm: 14px;', '--text-theme-sm: 15px;') }).status, 1);
    assert.equal(runCheck({ cssText: mutate(css, '--text-theme-sm--line-height: 20px;', '--text-theme-sm--line-height: 21px;') }).status, 1);
  });

  it('thêm hoặc xóa một token ở web mà chưa sinh lại: --check thoát mã 1', () => {
    const added = mutate(css, '--color-theme-pink-500: #ee46bc;', '--color-theme-pink-500: #ee46bc;\n  --color-theme-teal-500: #14b8a6;');
    assert.equal(runCheck({ cssText: added }).status, 1);
    assert.equal(runCheck({ cssText: mutate(css, '  --color-theme-pink-500: #ee46bc;\n', '') }).status, 1);
  });

  it('sinh lại từ CSS đã sửa (--out) ra file khác file đã commit, và sinh lại từ CSS gốc ra đúng file đã commit', () => {
    const cssFile = join(workDir, 'edited.css');
    const outFile = join(workDir, 'out.cjs');
    writeFileSync(cssFile, mutate(css, '--color-brand-500: #465fff;', '--color-brand-500: #465ffe;'));
    const edited = spawnSync(process.execPath, [SCRIPT, '--css', cssFile, '--out', outFile], { encoding: 'utf8' });
    assert.equal(edited.status, 0, edited.stderr);
    const regenerated = readFileSync(outFile, 'utf8');
    assert.notEqual(regenerated, committed);
    assert.match(regenerated, /"500": "#465ffe"/);

    writeFileSync(cssFile, css);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--css', cssFile, '--out', outFile], { encoding: 'utf8' }).status, 0);
    assert.equal(readFileSync(outFile, 'utf8'), committed);
  });

  it('CSS hỏng: script thoát mã 2 (không sinh file rỗng, không báo "khớp" nhầm)', () => {
    const result = runCheck({ cssText: 'body { color: red }' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /@theme/);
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

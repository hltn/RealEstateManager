// Sinh `tailwind.config.generated.cjs` từ khối @theme của index.css (web).
//   node extract-theme.mjs          ghi file
//   node extract-theme.mjs --check  chỉ so sánh: thoát mã 1 nếu file đã commit lệch index.css
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseTheme, renderTailwindConfig } from './theme-parser.mjs';

export const CSS_PATH = fileURLToPath(new URL('../../RealEstateAdminApp/src/index.css', import.meta.url));
export const GENERATED_PATH = fileURLToPath(new URL('./tailwind.config.generated.cjs', import.meta.url));

/** Nội dung file sinh ra từ một chuỗi CSS. */
export const generateFromCss = (css) => renderTailwindConfig(parseTheme(css));

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const expected = generateFromCss(readFileSync(CSS_PATH, 'utf8'));
  if (process.argv.includes('--check')) {
    const actual = readFileSync(GENERATED_PATH, 'utf8');
    if (actual.replace(/\r\n/g, '\n') !== expected) {
      console.error('tailwind.config.generated.cjs lệch index.css: chạy `npm run extract -w @stnd/design-tokens` rồi commit.');
      process.exit(1);
    }
    console.log('design-tokens: khớp index.css.');
  } else {
    writeFileSync(GENERATED_PATH, expected);
    console.log(`design-tokens: đã ghi ${GENERATED_PATH}`);
  }
}

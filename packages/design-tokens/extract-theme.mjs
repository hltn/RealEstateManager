// Sinh `tailwind.config.generated.cjs` từ khối @theme của index.css (web).
//   node extract-theme.mjs                         ghi file sinh ra
//   node extract-theme.mjs --check                 chỉ so sánh: thoát mã 1 nếu file đã commit lệch index.css (nối vào CI: `npm run tokens:check` ở gốc)
// Tùy chọn (dùng cho test và thử nghiệm trên bản sao, mặc định là file thật của repo):
//   --css <đường dẫn>        index.css nguồn
//   --out <đường dẫn>        nơi ghi file sinh ra (không dùng với --check)
//   --generated <đường dẫn>  file sinh ra cần so sánh (chỉ với --check)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseTheme, renderTailwindConfig } from './theme-parser.mjs';

export const CSS_PATH = fileURLToPath(new URL('../../RealEstateAdminApp/src/index.css', import.meta.url));
export const GENERATED_PATH = fileURLToPath(new URL('./tailwind.config.generated.cjs', import.meta.url));

/** Nội dung file sinh ra từ một chuỗi CSS. */
export const generateFromCss = (css) => renderTailwindConfig(parseTheme(css));

/** Giá trị của tùy chọn `--name <giá trị>`; không có -> `fallback`. */
const readOption = (argv, name, fallback) => {
  const index = argv.indexOf(name);
  if (index === -1) return fallback;
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Thiếu giá trị cho ${name}`);
  return value;
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  try {
    const argv = process.argv.slice(2);
    const cssPath = readOption(argv, '--css', CSS_PATH);
    const expected = generateFromCss(readFileSync(cssPath, 'utf8'));
    if (argv.includes('--check')) {
      const generatedPath = readOption(argv, '--generated', GENERATED_PATH);
      const actual = readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n');
      if (actual !== expected) {
        console.error('tailwind.config.generated.cjs lệch index.css: chạy `npm run extract -w @stnd/design-tokens` rồi commit.');
        process.exit(1);
      }
      console.log('design-tokens: khớp index.css.');
    } else {
      const outPath = readOption(argv, '--out', GENERATED_PATH);
      writeFileSync(outPath, expected);
      console.log(`design-tokens: đã ghi ${outPath}`);
    }
  } catch (error) {
    console.error(`design-tokens: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

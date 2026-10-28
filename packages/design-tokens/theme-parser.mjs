/**
 * Đọc khối `@theme` của `RealEstateAdminApp/src/index.css` (Tailwind 4, nguồn sự thật của token) và dựng cấu hình
 * Tailwind 3 (NativeWind 4) tương ứng. Hàm thuần (không đọc/ghi file) để test được bằng chuỗi giả.
 *
 * Chỉ lấy phần có nghĩa trên React Native: màu (`--color-*`) và cỡ chữ + chiều cao dòng (`--text-*`).
 * Không lấy: breakpoint, bóng, z-index, drop-shadow (không có tương đương), phông (`--font-outfit`: app dùng
 * component `<Text>` ánh xạ độ đậm sang đúng họ phông Outfit, RN không tự tạo độ đậm cho phông tùy biến).
 */

/** Lấy nội dung khối `@theme { ... }` đầu tiên (đóng bằng `}` ở đầu dòng). Không có -> ném lỗi (chặn sinh file rỗng im lặng). */
export const extractThemeBlock = (css) => {
  const match = /@theme\s*\{([\s\S]*?)\n\}/.exec(css);
  if (!match) throw new Error('Không tìm thấy khối @theme trong index.css');
  return match[1];
};

/** "brand-500" -> ["brand", "500"]; "white" / "gray-dark" -> null (khóa phẳng). */
const splitShade = (key) => {
  const match = /^(.*)-(\d+)$/.exec(key);
  return match ? [match[1], match[2]] : null;
};

/** CSS -> { colors, fontSize } theo cú pháp `theme.extend` của Tailwind 3. */
export const parseTheme = (css) => {
  const block = extractThemeBlock(css);
  const declarations = [...block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().replace(/\s+/g, ' ')]);
  const lineHeights = new Map(declarations.filter(([name]) => name.endsWith('--line-height')).map(([name, value]) => [name.replace(/^text-/, '').replace(/--line-height$/, ''), value]));

  const colors = {};
  const fontSize = {};
  for (const [name, value] of declarations) {
    if (name.startsWith('color-')) {
      const key = name.slice('color-'.length);
      const shade = splitShade(key);
      if (shade) (colors[shade[0]] ??= {})[shade[1]] = value;
      else colors[key] = value;
    } else if (name.startsWith('text-') && !name.endsWith('--line-height')) {
      const key = name.slice('text-'.length);
      const lineHeight = lineHeights.get(key);
      if (!lineHeight) throw new Error(`Thiếu --text-${key}--line-height trong @theme`);
      fontSize[key] = [value, { lineHeight }];
    }
  }
  if (Object.keys(colors).length === 0 || Object.keys(fontSize).length === 0) throw new Error('@theme không có màu hoặc cỡ chữ: kiểm tra lại index.css');
  return { colors, fontSize };
};

/** Nội dung file `tailwind.config.generated.cjs` (CommonJS để `tailwind.config.js` của Expo `require` được). */
export const renderTailwindConfig = (tokens) =>
  [
    '// SINH TỰ ĐỘNG bởi packages/design-tokens/extract-theme.mjs từ khối @theme của RealEstateAdminApp/src/index.css.',
    '// KHÔNG sửa tay: sửa index.css rồi chạy `npm run extract -w @stnd/design-tokens`. Test tokens.test.mjs chặn lệch hai phía.',
    '// Dùng trong tailwind.config.js của app: presets: [require("nativewind/preset"), require("@stnd/design-tokens")].',
    `module.exports = ${JSON.stringify({ darkMode: 'class', theme: { extend: tokens } }, null, 2)};`,
    '',
  ].join('\n');

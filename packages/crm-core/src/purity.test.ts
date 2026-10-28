// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// crm-core chạy cả trên web lẫn React Native (Hermes): mã chạy KHÔNG được đụng DOM, import.meta.env, Intl, API riêng trình duyệt/Node,
// và KHÔNG được import ngược ra ngoài package (vd về RealEstateAdminApp). Typecheck (`lib: ES2023`, `types: []`) đã chặn phần lớn;
// test này chặn nốt thứ typecheck không thấy. Logic dò nằm ở `findViolations` và được tự kiểm bằng mẫu giả ở cuối file.

const SRC = fileURLToPath(new URL('.', import.meta.url));

const listSources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSources(full);
    const isTest = /\.test\.tsx?$/.test(name);
    return /\.tsx?$/.test(name) && !isTest ? [full] : [];
  });

/** Bỏ comment (khối + dòng) để câu giải thích ("không dùng Intl") không bị tính là vi phạm. */
const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Làm rỗng nội dung chuỗi '...', "..." và `...` để chữ trong thông báo tiếng Việt/URL không bị tính là danh định (giữ nguyên dấu nháy). */
const blankStrings = (code: string): string =>
  code
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');

/** Danh định bị cấm khi xuất hiện trong MÃ (đã bỏ comment và nội dung chuỗi). */
const FORBIDDEN_IDENTIFIERS: [string, RegExp][] = [
  ['import.meta.env', /import\.meta\b/],
  ['window.*', /\bwindow\b/],
  ['document.*', /\bdocument\b/],
  ['navigator.*', /\bnavigator\b/],
  ['localStorage/sessionStorage', /\b(localStorage|sessionStorage)\b/],
  ['process / process.env', /\bprocess\b/],
  ['fetch(...)', /\bfetch\s*\(/],
  ['XMLHttpRequest/WebSocket', /\b(XMLHttpRequest|WebSocket)\b/],
  ['Intl.*', /\bIntl\b/],
  ['toLocaleString/toLocaleDateString/toLocaleTimeString', /\.toLocale(Date|Time)?String\s*\(/],
  ['kiểu DOM (File, FormData, HTMLElement, Blob)', /:\s*(File|FormData|HTMLElement|Blob)\b/],
];

/** Mọi specifier module trong mã: `from '...'`, `import '...'`, `import('...')`, `require('...')`. */
const readSpecifiers = (code: string): string[] => {
  const patterns = [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g];
  return patterns.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1]));
};

const FORBIDDEN_PACKAGES = /^(react-dom|react-router|react-router-dom|react-hot-toast)(\/|$)/;

/**
 * Trả về danh sách mô tả vi phạm của MỘT file. `file` là đường dẫn tuyệt đối (để phân giải import tương đối); `root` là thư mục
 * gốc của package (`src`): import tương đối thoát ra ngoài `root` (kể cả vào RealEstateAdminApp) bị coi là vi phạm.
 */
export const findViolations = (source: string, file: string, root: string): string[] => {
  const code = stripComments(source);
  const identifiers = blankStrings(code);
  const violations = FORBIDDEN_IDENTIFIERS.filter(([, pattern]) => pattern.test(identifiers)).map(([label]) => label);
  for (const specifier of readSpecifiers(code)) {
    if (FORBIDDEN_PACKAGES.test(specifier)) violations.push(`import ${specifier}`);
    if (/^@crm(\/|$)/.test(specifier) || /RealEstateAdminApp/.test(specifier)) violations.push(`import ngược về web: ${specifier}`);
    if (/(^|\/)(stores|api\/axios)(\/|$)/.test(specifier) && specifier.startsWith('.')) violations.push(`import ngược về web: ${specifier}`);
    if (specifier.startsWith('.')) {
      const target = resolve(dirname(file), specifier);
      if (target !== root && !target.startsWith(root + sep)) violations.push(`import tương đối thoát khỏi package: ${specifier}`);
    }
  }
  return violations;
};

describe('crm-core không chứa DOM/import.meta.env/Intl/navigator/process/fetch và không import ngược ra ngoài package', () => {
  const files = listSources(SRC);
  const root = SRC.replace(/[\\/]$/, '');

  it('có mã nguồn để kiểm (không quét rỗng)', () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it('không file nào vi phạm', () => {
    const violations = files.flatMap((file) => findViolations(readFileSync(file, 'utf8'), file, root).map((message) => `${relative(SRC, file)}: ${message}`));
    expect(violations).toEqual([]);
  });
});

describe('findViolations tự kiểm: bắt đúng mẫu xấu, không báo nhầm tên hợp lệ trong comment/chuỗi', () => {
  const root = resolve('/pkg/src');
  const file = resolve('/pkg/src/lib/x.ts');
  const check = (code: string) => findViolations(code, file, root);

  it.each([
    ['window', 'export const a = () => window.location.href;'],
    ['document', 'export const a = document.title;'],
    ['navigator', 'export const a = navigator.userAgent;'],
    ['navigator qua globalThis không bị bỏ sót khi viết riêng', 'const n = navigator; export default n;'],
    ['process.env', 'export const a = process.env.NODE_ENV;'],
    ['fetch', "export const a = () => fetch('/x');"],
    ['fetch qua globalThis', "export const a = () => globalThis.fetch('/x');"],
    ['XMLHttpRequest', 'export const a = new XMLHttpRequest();'],
    ['Intl', "export const a = new Intl.NumberFormat('vi');"],
    ['toLocaleString', 'export const a = (1).toLocaleString();'],
    ['import.meta.env', 'export const a = import.meta.env.VITE_X;'],
    ['localStorage', "export const a = localStorage.getItem('k');"],
    ['kiểu File', 'export const a = (file: File) => file.name;'],
  ])('bắt %s', (_name, code) => {
    expect(check(code)).not.toEqual([]);
  });

  it.each([
    ['import tương đối vào RealEstateAdminApp (tĩnh)', "import { x } from '../../../../RealEstateAdminApp/src/api/axios';"],
    ['import tương đối vào RealEstateAdminApp (động)', "export const load = () => import('../../../../RealEstateAdminApp/src/api/axios');"],
    ['require tương đối vào RealEstateAdminApp', "const x = require('../../../../RealEstateAdminApp/src/x');"],
    ['import tương đối thoát khỏi package (không nêu tên app)', "import { x } from '../../../other/file';"],
    ['export-from thoát khỏi package', "export * from '../../../../elsewhere/x';"],
    ['import side-effect thoát khỏi package', "import '../../../x.css';"],
    ['alias web @crm', "import { x } from '@crm/lib/phone';"],
    ['react-dom', "import { createPortal } from 'react-dom';"],
    ['react-router-dom', "import { Link } from 'react-router-dom';"],
  ])('bắt %s', (_name, code) => {
    expect(check(code)).not.toEqual([]);
  });

  it.each([
    ['từ khóa trong comment dòng', "// không dùng window, navigator, fetch(...), Intl hay process.env\nexport const a = 1;"],
    ['từ khóa trong comment khối', '/* window.document navigator process.env Intl */ export const a = 1;'],
    ['từ khóa trong chuỗi tiếng Việt', "export const message = 'Không có window hay navigator; gọi fetch( thất bại, xem process.env';"],
    ['import tương đối trong package', "import { x } from './y';\nimport { z } from '../types/crm';"],
    ['import gói ngoài hợp lệ', "import { useQuery } from '@tanstack/react-query';\nimport axios from 'axios';"],
    ['tên chứa từ khóa nhưng không phải danh định cấm', 'export const fetchAll = () => 1; export const processed = 2; export const windowed = 3;'],
  ])('không báo nhầm: %s', (_name, code) => {
    expect(check(code)).toEqual([]);
  });
});

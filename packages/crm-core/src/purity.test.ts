// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// crm-core chạy cả trên web lẫn React Native (Hermes): mã chạy KHÔNG được đụng DOM, import.meta.env hay Intl.
// Typecheck (`lib: ES2023`, `types: []`) đã chặn phần lớn; test này chặn nốt thứ typecheck không thấy (import.meta, Intl, chuỗi `window.`).

const SRC = fileURLToPath(new URL('.', import.meta.url));

const listSources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSources(full);
    const isTest = /\.test\.tsx?$/.test(name);
    return /\.tsx?$/.test(name) && !isTest ? [full] : [];
  });

/** Bỏ comment để câu giải thích ("không dùng Intl") không bị tính là vi phạm. */
const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const FORBIDDEN: [string, RegExp][] = [
  ['import.meta.env', /import\.meta\b/],
  ['window.*', /\bwindow\b/],
  ['document.*', /\bdocument\./],
  ['localStorage/sessionStorage', /\b(localStorage|sessionStorage)\b/],
  ['Intl.*', /\bIntl\b/],
  ['toLocaleString/toLocaleDateString', /\.toLocale(Date|Time)?String\(/],
  ['react-dom / react-router / react-hot-toast', /from '(react-dom|react-router|react-router-dom|react-hot-toast)/],
  ['import từ web (alias @crm, stores, api/axios)', /from '(@crm\/|[./]*\/stores\/|[./]*\/api\/axios)/],
  ['kiểu DOM (File, FormData, HTMLElement)', /:\s*(File|FormData|HTMLElement|Blob)\b/],
];

describe('crm-core không chứa DOM/import.meta.env/Intl', () => {
  const files = listSources(SRC);

  it('có mã nguồn để kiểm (không quét rỗng)', () => {
    expect(files.length).toBeGreaterThan(30);
  });

  for (const [label, pattern] of FORBIDDEN) {
    it(`không có ${label}`, () => {
      const violations = files.filter((file) => pattern.test(stripComments(readFileSync(file, 'utf8')))).map((file) => relative(SRC, file));
      expect(violations).toEqual([]);
    });
  }
});

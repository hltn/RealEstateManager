import { describe, expect, it } from 'vitest';
import apiAxios from '../../api/axios';
import { configureCrmCore, getCrmCoreConfig } from '@stnd/crm-core/config';

// Sau M9.2 phần lớn mã dữ liệu/luật của CRM nằm ở @stnd/crm-core; vị trí cũ chỉ còn "tệp shim" `export * from '@stnd/crm-core/...'`
// để ~81 file UI không đổi import. Test này chặn hai kiểu lỗi: shim trỏ nhầm/thiếu export, và quên cấu hình crm-core ở web.

const WEB_SOURCES = import.meta.glob(['./**/*.ts', '../../api/*.ts', '../../types/*.ts', '../../components/users/*.ts', '!./**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const WEB_MODULES = import.meta.glob(['./**/*.ts', '../../api/*.ts', '../../types/*.ts', '../../components/users/*.ts', '!./**/*.test.ts']) as Record<string, () => Promise<Record<string, unknown>>>;
const CORE_MODULES = import.meta.glob(['../../../../packages/crm-core/src/**/*.ts', '!../../../../packages/crm-core/src/**/*.test.ts', '!../../../../packages/crm-core/src/**/*.d.ts']) as Record<string, () => Promise<Record<string, unknown>>>;

const SHIM_PATTERN = /^export \* from '@stnd\/crm-core\/([\w./]+)';\s*$/;

const shims = Object.entries(WEB_SOURCES)
  .map(([webPath, source]) => ({ webPath, match: SHIM_PATTERN.exec(source.trim()) }))
  .filter((entry): entry is { webPath: string; match: RegExpExecArray } => entry.match !== null)
  .map(({ webPath, match }) => ({ webPath, corePath: `../../../../packages/crm-core/src/${match[1]}.ts` }));

describe('shim re-export về @stnd/crm-core', () => {
  it('có đủ shim cho các file đã chuyển (không quét rỗng)', () => {
    expect(shims.length).toBeGreaterThanOrEqual(40);
  });

  it('mọi shim trỏ tới file có thật trong crm-core', () => {
    const missing = shims.filter(({ corePath }) => !(corePath in CORE_MODULES)).map(({ webPath }) => webPath);
    expect(missing).toEqual([]);
  });

  it('mỗi shim xuất đúng cùng tập tên (và cùng giá trị) như module gốc trong crm-core', async () => {
    for (const { webPath, corePath } of shims) {
      const [viaShim, direct] = await Promise.all([WEB_MODULES[webPath](), CORE_MODULES[corePath]()]);
      expect(Object.keys(viaShim).sort(), webPath).toEqual(Object.keys(direct).sort());
      for (const name of Object.keys(direct)) expect(viaShim[name], `${webPath}#${name}`).toBe(direct[name]);
    }
  });
});

describe('bootstrap web -> configureCrmCore', () => {
  it('setup test đã cấu hình crm-core với apiAxios dùng chung và hook người dùng', () => {
    const config = getCrmCoreConfig();
    expect(config.httpClient).toBe(apiAxios);
    expect(typeof config.useAuthUser).toBe('function');
    expect(typeof config.randomUuid).toBe('function');
    expect(config.randomUuid?.()).toEqual(expect.any(String));
  });

  it('cấu hình lại bằng client khác thì getCrmCoreConfig đổi theo (rồi khôi phục để không ảnh hưởng test khác)', () => {
    const original = getCrmCoreConfig();
    const other = { request: async () => ({ data: {} }) } as unknown as typeof apiAxios;
    configureCrmCore({ ...original, httpClient: other });
    expect(getCrmCoreConfig().httpClient).toBe(other);
    configureCrmCore(original);
    expect(getCrmCoreConfig().httpClient).toBe(apiAxios);
  });
});

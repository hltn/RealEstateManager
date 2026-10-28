import { describe, expect, it } from 'vitest';

// Sau M9.2 phần lớn mã dữ liệu/luật của CRM nằm ở @stnd/crm-core; vị trí cũ chỉ còn "tệp shim" 1 dòng `export * from '@stnd/crm-core/...'`
// để ~81 file UI không đổi import. Danh sách dưới đây là KỲ VỌNG ĐỘC LẬP (viết tay): shim nào đổi trỏ nhầm module, thêm/bớt shim,
// hoặc shim dài hơn 1 dòng đều làm test đỏ. (Bản trước suy đường dẫn core từ chính nội dung shim nên trỏ nhầm vẫn xanh.)

/** [tệp web (tương đối với file test này), module đích trong crm-core]. Đúng 40 shim thuần. */
const EXPECTED_PURE_SHIMS: readonly (readonly [string, string])[] = [
  ['./api/access.ts', 'api/access'],
  ['./api/hooks.ts', 'api/hooks'],
  ['./api/httpCrmApi.ts', 'api/httpCrmApi'],
  ['./api/types.ts', 'api/types'],
  ['./api/http/adminApi.ts', 'api/http/adminApi'],
  ['./api/http/careApi.ts', 'api/http/careApi'],
  ['./api/http/catalogApi.ts', 'api/http/catalogApi'],
  ['./api/http/catalogMappers.ts', 'api/http/catalogMappers'],
  ['./api/http/crmErrors.ts', 'api/http/crmErrors'],
  ['./api/http/crmHttp.ts', 'api/http/crmHttp'],
  ['./api/http/customerApi.ts', 'api/http/customerApi'],
  ['./api/http/customerMappers.ts', 'api/http/customerMappers'],
  ['./api/http/customerQuery.ts', 'api/http/customerQuery'],
  ['./api/http/dto.ts', 'api/http/dto'],
  ['./api/http/projectBody.ts', 'api/http/projectBody'],
  ['./api/http/schedulingApi.ts', 'api/http/schedulingApi'],
  ['./lib/appointmentAdapters.ts', 'lib/appointmentAdapters'],
  ['./lib/customerAdapters.ts', 'lib/customerAdapters'],
  ['./lib/customerFilters.ts', 'lib/customerFilters'],
  ['./lib/customerRules.ts', 'lib/customerRules'],
  ['./lib/dateTime.ts', 'lib/dateTime'],
  ['./lib/email.ts', 'lib/email'],
  ['./lib/id.ts', 'lib/id'],
  ['./lib/notifications.ts', 'lib/notifications'],
  ['./lib/phone.ts', 'lib/phone'],
  ['./lib/projectRules.ts', 'lib/projectRules'],
  ['./lib/roles.ts', 'lib/roles'],
  ['./lib/staff.ts', 'lib/staff'],
  ['./lib/text.ts', 'lib/text'],
  ['./hooks/useDebouncedValue.ts', 'hooks/useDebouncedValue'],
  ['./screens/CreateCustomer/customerFormRules.ts', 'forms/customerFormRules'],
  ['./screens/CreateCustomer/createCustomerForm.ts', 'forms/createCustomerForm'],
  ['./screens/CreateAppointment/createAppointmentForm.ts', 'forms/createAppointmentForm'],
  ['./screens/EditPersona/personaForm.ts', 'forms/personaForm'],
  ['./screens/Settings/settingsForms.ts', 'forms/settingsForms'],
  ['./types/crm.ts', 'types/crm'],
  ['../../types/pagination.ts', 'types/pagination'],
  ['../../types/user.ts', 'types/user'],
  ['../../api/users.api.ts', 'account/users.api'],
  ['../../components/users/userFormSchemas.ts', 'account/userFormSchemas'],
];

/** File tách một phần: giữ mã riêng của web và re-export phần dùng chung từ (các) module core tương ứng. */
const EXPECTED_PARTIAL_SHIMS: readonly (readonly [string, readonly string[]])[] = [
  ['./lib/contact.ts', ['lib/contact']],
  ['./routes.ts', ['routes']],
  ['./types/app.ts', ['types/views', 'types/filters']],
];

// import.meta.glob chỉ nhận literal nên lặp lại danh sách glob.
const WEB_SOURCES = import.meta.glob(['./**/*.ts', '../../api/*.ts', '../../types/*.ts', '../../components/users/*.ts', '!./**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const WEB_MODULES = import.meta.glob(['./**/*.ts', '../../api/*.ts', '../../types/*.ts', '../../components/users/*.ts', '!./**/*.test.ts']) as Record<string, () => Promise<Record<string, unknown>>>;
const CORE_MODULES = import.meta.glob(['../../../../packages/crm-core/src/**/*.ts', '!../../../../packages/crm-core/src/**/*.test.ts', '!../../../../packages/crm-core/src/**/*.d.ts']) as Record<
  string,
  () => Promise<Record<string, unknown>>
>;

const corePathOf = (coreModule: string): string => `../../../../packages/crm-core/src/${coreModule}.ts`;
const shimLine = (coreModule: string): string => `export * from '@stnd/crm-core/${coreModule}';`;
const normalize = (source: string): string => source.replace(/\r\n/g, '\n');

describe('shim thuần: đúng 1 dòng và đúng module core cùng tên', () => {
  it('danh sách kỳ vọng có 40 shim, không trùng', () => {
    expect(EXPECTED_PURE_SHIMS).toHaveLength(40);
    expect(new Set(EXPECTED_PURE_SHIMS.map(([webPath]) => webPath)).size).toBe(40);
    expect(new Set(EXPECTED_PURE_SHIMS.map(([, coreModule]) => coreModule)).size).toBe(40);
  });

  it.each(EXPECTED_PURE_SHIMS)('%s -> @stnd/crm-core/%s (đúng 1 dòng, đúng đích, đích tồn tại)', (webPath, coreModule) => {
    expect(webPath in WEB_SOURCES, `thiếu file ${webPath}`).toBe(true);
    const source = normalize(WEB_SOURCES[webPath]);
    // Cho phép đúng một dấu xuống dòng cuối file; không thêm dòng/mã/chú thích nào khác.
    expect(source.replace(/\n$/, '')).toBe(shimLine(coreModule));
    expect(corePathOf(coreModule) in CORE_MODULES, `crm-core không có ${coreModule}`).toBe(true);
  });

  it('không có shim thuần nào ngoài danh sách (thêm shim mới phải cập nhật danh sách kỳ vọng)', () => {
    const expectedPaths = new Set(EXPECTED_PURE_SHIMS.map(([webPath]) => webPath));
    const unexpected = Object.entries(WEB_SOURCES)
      .filter(([webPath, source]) => /^export \* from '@stnd\/crm-core\//.test(normalize(source).trimStart()) && normalize(source).trim().split('\n').length === 1 && !expectedPaths.has(webPath))
      .map(([webPath]) => webPath);
    expect(unexpected).toEqual([]);
  });

  it('mỗi shim xuất đúng cùng tập tên VÀ cùng giá trị như module core đích', async () => {
    for (const [webPath, coreModule] of EXPECTED_PURE_SHIMS) {
      const [viaShim, direct] = await Promise.all([WEB_MODULES[webPath](), CORE_MODULES[corePathOf(coreModule)]()]);
      expect(Object.keys(viaShim).sort(), webPath).toEqual(Object.keys(direct).sort());
      for (const name of Object.keys(direct)) expect(viaShim[name], `${webPath}#${name}`).toBe(direct[name]);
    }
  });
});

describe('file tách một phần: re-export đúng module core và giữ mã riêng của web', () => {
  it.each(EXPECTED_PARTIAL_SHIMS)('%s re-export %j từ crm-core', async (webPath, coreModules) => {
    const source = normalize(WEB_SOURCES[webPath]);
    for (const coreModule of coreModules) {
      expect(source, webPath).toContain(shimLine(coreModule));
      const [viaWeb, direct] = await Promise.all([WEB_MODULES[webPath](), CORE_MODULES[corePathOf(coreModule)]()]);
      for (const name of Object.keys(direct)) expect(viaWeb[name], `${webPath}#${name}`).toBe(direct[name]);
    }
    expect(source.trim().split('\n').length, `${webPath} phải còn mã riêng của web`).toBeGreaterThan(1);
  });

  it('phần riêng của web vẫn có mặt (không bị shim nuốt)', async () => {
    const contact = await WEB_MODULES['./lib/contact.ts']();
    expect(Object.keys(contact)).toEqual(expect.arrayContaining(['openTelLink', 'openZaloChat', 'toTelHref', 'toZaloHref', 'maskIdNumber']));
    const routes = await WEB_MODULES['./routes.ts']();
    expect(Object.keys(routes)).toEqual(expect.arrayContaining(['matchCrmPath', 'CRM_CHILD_ROUTES', 'buildCrmPath']));
    const app = await WEB_MODULES['./types/app.ts']();
    expect(Object.keys(app)).toEqual(expect.arrayContaining(['MAIN_TABS', 'CRM_SUB_VIEWS']));
  });
});

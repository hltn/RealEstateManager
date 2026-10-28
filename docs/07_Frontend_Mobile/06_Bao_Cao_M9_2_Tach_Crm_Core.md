# Báo cáo M9.2: Tách `crm-core` (W0–W4)

> Ngày chạy: **2026-10-29**. Người làm: coder-frontend-agent. Máy: Windows 10, Node 24.14.0, npm 11.21.0.
> Nhánh: **`worktree-agent-a11334156ed663315`** (cắt từ `4835707`, đầu nhánh dev-m2 lúc nhận việc). Không push, không đụng nhánh dev-m2, không sửa `docker-compose.yml`, `RealEstateAdminApp/Dockerfile`, backend (đã kiểm: `git diff 4835707..HEAD -- docker-compose.yml RealEstateAdminApp/Dockerfile RealEstateBackendApp` rỗng).
> Căn cứ: [`03`](03_Thiet_Ke_Kien_Truc_App_Di_Dong_CRM.md) mục 2, [`04`](04_Ke_Hoach_Trien_Khai_M9_App_Di_Dong_CRM.md) dòng M9.2, [`05`](05_Bao_Cao_Spike_M9_0.md). Đã duyệt: thay 2 lock bằng 1, ghim Admin `react 19.1.x` (Q15).

## 0. Kết luận

**M9.2 đạt cả 7 tiêu chí xong**, đo thật trên cây cài sạch (`rm -rf node_modules` + `npm ci` từ lock gốc). Hai điều cần Oniichan biết trước khi merge:

1. **Admin chưa build được bằng Docker/compose cho tới M9.2b.** Dockerfile hiện `COPY package*.json` trong thư mục Admin rồi `npm ci`; thư mục Admin không còn lock riêng và phụ thuộc `@stnd/crm-core` ở thư mục ngoài context. Không deploy Admin production giữa M9.2 và M9.2b (đúng cổng 04 mục 3.2). Tôi không thử `docker compose build` (ngoài phạm vi).
2. **Một lệch CSS nhỏ có thật** (mục 3, D6): quy tắc `.prose` (typography) đổi biểu diễn màu từ `oklch(...)` sang hex cùng bảng gray. Là hậu quả của việc workspace hoist `tailwindcss 3.4.19` (cho NativeWind) lên gốc. Không đổi bố cục nhưng không phải "y hệt từng byte".

Một sự cố quy trình: worktree đầu tiên của tôi bị hệ thống xóa giữa chừng (lỗi giới hạn 429, thư mục và nhánh `worktree-agent-a11334156ed663315` biến mất, chưa có commit nào). Tôi tạo lại worktree cùng tên từ cùng commit gốc `4835707` và **đo lại baseline từ đầu** (số liệu ở mục 1 là số đo lại, trùng khớp số của spike: 584 test, JS 1.409.202 B).

## 1. Baseline (chụp trước khi đổi bất cứ thứ gì, commit gốc `4835707`, `npm ci` trong `RealEstateAdminApp`, lock riêng, React 19.2.8)

| Chỉ số | Giá trị |
|---|---|
| `npx vitest run` | **70 file, 584 test, xanh** (85,3 s) |
| `npx vitest list` | 584 dòng (lưu để so tên) |
| `npx tsc -b` | sạch (exit 0) |
| `npx vite build` | thành công, 100 file asset |
| JS tổng `dist/assets/*.js` | **1.409.202 B** (99 file) |
| CSS tổng | 185.301 B |
| Chunk lớn | `index` 862,26 kB, `api` 145,52 kB |
| `npm ls react` | `react@19.2.8` (một bản), `react-query@5.101.4`, `tailwindcss@4.3.3` |

## 2. Số đo sau (cây cài sạch từ lock gốc)

| Tiêu chí | Kết quả | Đo bằng |
|---|---|---|
| 1. Số test Admin+package không giảm | **584 → 702** (sau vòng sửa QA mục 10; bản đầu 622). Admin 480 + `crm-core` 222 = 702 (+118 test mới). **Không test nào mất**: so danh sách tên (tên tệp cuối + đường dẫn mô tả) baseline với Admin+package: `missing=0`, `added=118`. Thêm: `design-tokens` 12 test `node:test` (chạy riêng) | `vitest list` trước/sau + script so tên |
| 2. `tsc -b`, `vite build`, bundle | `tsc -b` sạch; `vite build` thành công, 101 asset. JS **1.404.168 B = −0,36%** so baseline (< 2%); CSS 184.791 B (−0,28%). Chunk `api` tan vào `hooks`/`chunk` (đổi tên do đường dẫn nguồn), JS tải ban đầu theo `index.html` 1.017.517 → 1.004.957 B (−1,2%) | `cat dist/assets/*.js \| wc -c`, parse `index.html` |
| 3. Playwright F1–F7 Admin | **69/69 xanh** (cả `smoke`, F1–F7, `vn-time`), 8,0 phút, stack E2E cô lập thật (backend `.e2e-dist` build trong worktree, Mongo tạm replica set, Redis db 15, MinIO bucket `e2e-*`, cổng 3100/5183). Lần chạy đầu **đỏ vì hạ tầng E2E** (xem D9), sửa 1 dòng rồi chạy lại xanh | `npm run e2e` |
| 4. `npm ls` một bản; `npm ci` sạch; một lock | `react@19.1.0`, `react-dom@19.1.0`, `@tanstack/react-query@5.101.4`: **mỗi gói một bản** (quét hệ thống tệp: `node_modules/react`, `react-dom`, `@tanstack/react-query` chỉ ở gốc; ngoại lệ không phải phụ thuộc: bản canary React gói sẵn trong `@expo/cli/static`, có cả ở baseline Expo). `npm ls` exit 0 (không invalid/extraneous). `npm ci` từ sạch thành công (1131 gói, 2 phút 24 giây). Hai lock cũ (`RealEstateAdminApp/package-lock.json`, `RealEstateApp/package-lock.json`) đã xóa; còn **một lock gốc** (lock riêng của backend và của `stnd-crm-unified` không thuộc phạm vi, giữ nguyên) | `rm -rf node_modules ...; npm ci; npm ls ...` |
| 5. RealEstateApp | `npx expo install --check` → `Dependencies are up to date`. `npx expo export --platform android` → thành công, `Android Bundled (1028 modules)`, `.hbc` 2,57 MB. **Thêm bằng chứng** (probe tạm, đã hoàn tác): import 6 module của `crm-core` (config, hooks, forms, dateTime, routes, users.api) vào `app/_layout.tsx` → export vẫn thành công, 1107 module (+79): Metro bundle được `crm-core` không cần `resolveRequest`/`watchFolders` | `cd RealEstateApp && CI=1 npx ...` |
| 6. `tsc -p packages/crm-core` | Sạch với **TS 5.9.3** (`RealEstateApp/node_modules`) và **TS 6.0.3** (gốc/Admin), cả `tsconfig.json` (mã chạy, `lib: ES2023`, `types: []`) lẫn `tsconfig.test.json` (kiểm kiểu cả test, thêm DOM+vitest). Không có DOM/`import.meta.env`: `purity.test.ts` (10 test) quét toàn bộ mã nguồn tìm `import.meta`, `window`, `document.`, `localStorage`, `Intl`, `toLocale*String`, `react-dom/router/hot-toast`, import ngược về web, kiểu `File/FormData/Blob`; **đã chứng minh test đỏ** khi chèn `window.` và `Intl.` vào `lib/text.ts` (rồi hoàn tác) | `npx tsc -p ...`, `npm test -w @stnd/crm-core` |
| 7. Backend | `RealEstateBackendApp`: `npm ci` riêng + `npm run build` (nest/swc, 461 file) thành công; `tsc --noEmit -p tsconfig.build.json` sạch (swc không kiểm kiểu nên chạy thêm). Không sửa một dòng. **Không chạy test backend** (brief chỉ yêu cầu build) | `npm run build`, `npx tsc --noEmit` |

Kiểm phụ: `oxlint` Admin và `packages/crm-core`: exit 0 (chỉ còn cảnh báo cũ `only-export-components`); `npm run typecheck:e2e` sạch.

## 3. Cách làm lock (điều kiện C3, C4) và các điểm lệch so với baseline

**C4 (bundle < 2%)** — spike gặp +2,95% vì không có lock cũ. Cách xử lý đã làm:

1. Lấy **lock cũ của Admin** (`git show 4835707:RealEstateAdminApp/package-lock.json`) làm nền. Script một lần (không đưa vào repo) đổi nó sang bố cục gốc: giữ nguyên mọi mục `node_modules/*` (phiên bản + hash), thêm mục workspace `RealEstateAdminApp` và `node_modules/client` (link), mục gốc có `workspaces` + `overrides`.
2. Chạy `npm install --package-lock-only`: npm giữ mọi phiên bản còn hợp lệ của Admin, chỉ giải mới phần App (Expo, RN, NativeWind...) và những gói bị override. Kết quả giữ nguyên `axios 1.18.1`, `@tanstack/react-query 5.101.4`, `lucide-react 1.25.0`, `react-router-dom 7.18.2`, `react-hook-form 7.83.0`, `zustand 5.0.14`, `tailwindcss 4.3.3` cho Admin. Lock cũ của App **không** được dùng làm nền (App giải lại theo range, `expo install --check` sạch).
3. Lỗi giải thật đã gặp và nguyên nhân gốc: ghim `nativewind 4.2.3` **chưa đủ**. Bản đầu cho ra `react-native 0.88.1`, `reanimated 4.7.1`, `worklets 0.13.1`, `metro 0.87` lồng trong `node_modules/nativewind/` vì `react-native-css-interop 0.2.3` có **peer bắt buộc `react-native-reanimated >=3.6.2`** mà App chưa khai báo, npm tự kéo bản mới nhất. Sửa gốc: App khai báo `react-native-reanimated ~4.1.1` và `react-native-worklets 0.5.1` (đúng bảng SDK 54, spike đã dùng). Sau đó `npm ls nativewind react-native`: một `react-native@0.81.5`, `nativewind@4.2.3`, `css-interop@0.2.3`.
4. `overrides` ở gốc: `react` và `react-dom` = `19.1.0`; `@types/react`, `@types/react-dom` = `~19.1.0` (nếu không có, bản `@types/react 19.2.17` từ lock cũ còn dư ở gốc, thành hai bản kiểu).

**D6 đo thật (Tailwind 3 của app + Tailwind 4 của Admin cùng workspace)**: gốc hoist `tailwindcss 3.4.19` (NativeWind bắt buộc 3.x và `require('tailwindcss/lib/util/...')` của chính nó); Admin giữ `4.3.3` riêng ở `RealEstateAdminApp/node_modules`. `@tailwindcss/typography` (hoist ở gốc) nạp `tailwindcss/plugin` và bảng màu từ 3.4.19. So từng quy tắc CSS của bản build baseline với bản mới: **đúng 1 quy tắc khác**, `.prose{--tw-prose-body: ...}` đổi từ `oklch(37.3% .034 259.733)` sang `#374151` (cùng bảng gray của Tailwind, khác biểu diễn màu). Tôi đã thử `overrides` cho peer của typography (`"@tailwindcss/typography": {"tailwindcss": "4.3.3"}`) nhưng npm không lồng thêm bản mà báo `invalid`, nên bỏ. Cách triệt để (đặt Tailwind 4 ở gốc, Tailwind 3 lồng riêng cho NativeWind) làm hỏng `require('tailwindcss/lib/...')` của NativeWind nên không chọn. **Đề xuất**: chấp nhận (màu `.prose` chỉ dùng cho bài viết markdown), hoặc xin Oniichan quyết định ở M9.3 nếu muốn khác.

## 4. Việc đã làm theo W0–W4

| Pha | Commit | Nội dung |
|---|---|---|
| W0 | `fdd072f` | `package.json` gốc (workspaces `RealEstateAdminApp`, `RealEstateApp`, `packages/*`; backend ngoài workspaces), `package-lock.json` gốc thay hai lock cũ; Admin `react`/`react-dom` `19.1.0` + `@types/*` `~19.1.0`; App `nativewind 4.2.3` + reanimated/worklets. Chạy đủ cổng sau W0: vitest 584/584, `tsc -b`, `vite build` (JS 1.402.005 B, −0,51%), `expo install --check`, `expo export` đều đạt |
| W1+W2+W3 | `0e7777a` | `packages/crm-core` (5.446 dòng mã chạy + 20 file test); shim 1 dòng tại 40 vị trí cũ + 3 file tách một phần; `configureCrmCore` + `crm/bootstrap.ts`; test chuyển theo code; `packages/design-tokens` |
| W4 | `c1608ee` | `vite.config.ts`: `resolve.dedupe ['react','react-dom','@tanstack/react-query']`. `tsconfig.app.json` không đổi |
| (sửa hạ tầng test) | `8f1f755` | `e2e/lib/infra.ts` phân giải `vite` qua Node |

Chi tiết W1: chuyển bằng `git mv` rồi để shim ở chỗ cũ (Git hiển thị thành "thêm + sửa" vì đường dẫn cũ vẫn tồn tại). Ba file tách một phần: `lib/contact.ts` (thuần ở core, `openTelLink/openZaloChat` ở lại web), `routes.ts` (dựng URL ở core, `matchCrmPath` + `CRM_CHILD_ROUTES` ở web), `types/app.ts` (id màn hình + bộ lọc ở core, `ToastInput`, `ActiveModal` ở web). `crm/api/index.ts` vẫn là barrel ở web, không đổi. `vi.mock` theo đường dẫn tương đối: đúng 2 file (`crmHttp.test.ts`, `schedulingApi.test.ts`) được viết lại dùng `configureCrmCore({ httpClient: fake })`; `hooks.test.tsx` thôi dùng auth store của web, tiêm `useAuthUser` giả.

## 5. Các quyết định lệch so với 03 (và vì sao)

| # | Lệch | Lý do |
|---|---|---|
| D1 | `ViewId`, `MAIN_TABS`, `CRM_SUB_VIEWS` (cấu trúc điều hướng) và `CustomerFilters` chuyển vào core (`types/views.ts`, `types/filters.ts`); 03 ghi `ViewId` ở lại web | `routes.ts` (dựng URL, cần cho app) và `api/types.ts` (dùng `CustomerFilters`) phụ thuộc chúng. Kiểu UI thật (`ToastInput`, `ActiveModal`) vẫn ở web |
| D2 | **Không** chuyển `crm/test/{fixtures,customerFactory}.ts` và không có export `./testing` | `fixtures.ts` nạp `mockCrmApi`/`crmReducer`/`crmStore` (lớp mock của web), `customerFactory.ts` nạp `data/personaFields` (dữ liệu mock). Chuyển sẽ kéo lớp mock vào package. Ba test phụ thuộc mock web ở lại web: `customerFilters.test.ts` (dùng `crmReducer`), `projectRules.test.ts` (dùng `SEED_CATALOGS`), `personaForm.test.ts` (dùng `PERSONA_FIELDS`); chúng chạy qua shim |
| D3 | `exports` của package dùng mẫu `./api/*`, `./lib/*`, `./forms/*`, `./types/*`, `./hooks/*`, `./account/*` + `./config`, `./routes`, `.` (03 liệt kê `./account` và `./testing` kiểu khác) | Giữ nhỏ và tổng quát; `./api/*` phủ cả `api/http/*` |
| D4 | `uploadCareLogAttachment(customerId, file: File, signal)` thành `postCareLogAttachment(customerId, form: unknown, signal)` ở core; web (`useAttachedPhotos.ts`) tự dựng `FormData` | core không có DOM nên không biết kiểu `File/FormData`. `CrmApi.uploadCareLogAttachment` nhận `form: unknown`. Không test web nào kiểm tham số này |
| D5 | `configureCrmCore({ httpClient, useAuthUser, randomUuid })`, thêm `getHttpClient()` được gọi **ngoài** khối `try` của `crmHttp`/`careApi` | Nếu gọi trong `try`, lỗi "chưa cấu hình" bị `normalizeApiError` gói thành "Không thực hiện được thao tác" (test đã bắt lỗi này, xem `config.test.ts`) |
| D6 | **Không dùng `Intl`/`toLocaleString` trong core** (D8 của spike): `dateTime.ts` cộng +7 giờ rồi đọc trường UTC; `formatMoneyVnd` dùng `formatNumberVi` mới; `formatLongDateVi` chuyển từ `createAppointmentForm.ts` sang `dateTime.ts` (file cũ re-export); thêm `lib/uuid.ts` (`generateUuid`) | Hermes không bảo đảm `Intl.DateTimeFormat` với `timeZone`. Test `noIntl.test.ts` dùng chính `Intl` làm chuẩn tham chiếu: 2.000 thời điểm ngẫu nhiên 1999–2041 + ranh giới ngày/năm nhuận, mọi ngày 2025–2028 cho `formatLongDateVi`, 14 số thập phân + số nguyên + âm. Phát hiện khi viết test: `Intl` làm tròn theo biểu diễn thập phân ngắn nhất (1,005 → 1,01), khác `toFixed` (1,00), đã sửa `formatNumberVi` cho khớp |
| D7 | `ambient.d.ts` khai báo thêm `setTimeout`, `clearTimeout`, `URLSearchParams` ngoài `AbortSignal`, `crypto` (D3 của spike) | `useDebouncedValue` và `routes.ts` dùng chúng. Chỉ nạp khi biên dịch riêng package |
| D8 | `design-tokens` sinh `tailwind.config.generated.cjs` (preset `{ darkMode, theme.extend: { colors, fontSize } }`) thay vì `tokens.generated.cjs` | Theo brief "sinh tailwind.config.js cho NativeWind". `RealEstateApp/tailwind.config.js` **chưa nối** (đổi màu `primary/secondary` cũ là việc M9.3, ngoài phạm vi "không dựng màn app") |
| D9 | Sửa `RealEstateAdminApp/e2e/lib/infra.ts` | Workspace hoist `vite` lên `node_modules` gốc; hạ tầng E2E ghép cứng `RealEstateAdminApp/node_modules/vite/bin/vite.js` nên Vite không khởi động (lần chạy E2E đầu đỏ vì lý do này). Đổi sang `createRequire(...).resolve('vite/package.json')`. Đây là hồi quy do workspace gây ra, đã sửa trong phạm vi M9.2 |
| D10 | Không có `.npmrc install-strategy=hoisted` (03 mục 2.1) | Hoisted là mặc định của npm; không cần file |
| D11 | Một vài file Admin vẫn là mã thật, không shim: `lib/contact.ts` (phần `window`), `routes.ts` (phần `react-router`), `types/app.ts` (kiểu UI) | Phụ thuộc DOM/router theo đúng bảng 2.2 |

## 6. Test mới (TDD sau khi di chuyển: đỏ khi cố ý phá, rồi xanh)

| Test | Nội dung | Số |
|---|---|---|
| `packages/crm-core/src/config.test.ts` | `configureCrmCore` fail-fast (getter, hook, `crmHttp`), kiểm tra đầu vào (thiếu/sai `httpClient`, `useAuthUser`, `randomUuid`; đầu vào sai không làm hỏng cấu hình đang có), phụ thuộc tiêm vào được dùng thật, `randomUuid` đi vào `X-Idempotency-Key` | 12 |
| `packages/crm-core/src/lib/noIntl.test.ts` | Mục D6 ở trên, thêm ca số rất lớn/âm nhỏ/ngày sai lịch (mục 10) | 14 |
| `packages/crm-core/src/purity.test.ts` | Không DOM/`import.meta`/`Intl`/import ngược web; tự kiểm bằng mẫu giả, đã thử phá để thấy đỏ (mục 10) | 30 |
| `RealEstateAdminApp/src/modules/crm/shims.test.ts` | Danh sách kỳ vọng độc lập 40 shim: đúng 1 dòng, đúng module cùng tên, xuất cùng tập tên/giá trị; 3 file tách một phần (mục 10) | 47 |
| `packages/design-tokens/tokens.test.mjs` (`node:test`) | Sinh lại == file đã commit; chạy thật `extract-theme.mjs --check` trên bản sao tạm đã sửa token ở phía web hoặc mobile (mục 10); phủ đủ 91 màu và 8 cỡ chữ + chiều cao dòng (đếm độc lập bằng regex khác); `parseTheme` báo lỗi rõ khi CSS hỏng; biên dịch thật bằng Tailwind 3 (`bg-brand-500`, `text-theme-sm`, `bg-gray-dark`, `dark:`...) ra đúng giá trị | 12 |

**Chống lệch token, thử thật trên file thật** (rồi hoàn tác): sửa `--color-brand-500` trong `index.css` → `tokens.test.mjs` 3 test đỏ và `npm run check` thoát mã 1; sửa `"500"` trong file sinh → 5 test đỏ và `check` thoát mã 1; khôi phục → 8/8 xanh.

## 7. Lệnh đã chạy (rút gọn)

```text
# baseline (commit 4835707)
cd RealEstateAdminApp && npm ci && npx vitest list && npx vitest run && npx tsc -b && npx vite build && npm ls react ...
# W0
# seed lock cũ của Admin -> lock gốc (script một lần), npm install --package-lock-only, rm -rf node_modules, npm ci
npx vitest run; npx tsc -b; npx vite build; cd RealEstateApp && npx expo install --check; npx expo export --platform android
# sau W1-W4 (cây cài sạch cuối cùng)
rm -rf node_modules RealEstateAdminApp/node_modules RealEstateApp/node_modules packages/*/node_modules; npm ci
npm ls react react-dom @tanstack/react-query; npm ls nativewind react-native
cd RealEstateAdminApp && npx tsc -b && npx vite build && npx vitest run && npx oxlint && npm run e2e
cd packages/crm-core && npx tsc -p tsconfig.json   (TS 6.0.3 và RealEstateApp/node_modules/.bin/tsc 5.9.3), tsconfig.test.json, npx vitest run
cd packages/design-tokens && node --test tokens.test.mjs
cd RealEstateApp && CI=1 npx expo install --check && CI=1 npx expo export --platform android --output-dir dist-final
cd RealEstateBackendApp && npm ci && npm run build && npx tsc --noEmit -p tsconfig.build.json
```

## 8. Chưa kiểm được / không làm (nói thật)

| Mục | Trạng thái |
|---|---|
| Docker/compose của Admin | **Sẽ hỏng cho tới M9.2b** (xem mục 0); không thử build, không sửa |
| Android emulator/thiết bị, Hermes (múi giờ, `randomUUID` thật), iOS | **Không kiểm được** (không có Android SDK, Windows). Phương án UTC+7 không Intl đã chạy xanh trên Node và khớp `Intl`, nhưng chưa chạy trên Hermes |
| "Expo khởi chạy được" | Đo bằng `expo install --check` + `expo export --platform android` + probe import `crm-core`. **Chưa chạy `expo start`** và chưa mở app trên máy |
| Linux/CI (phân biệt hoa thường tên file, `npm ci` trên Ubuntu) | Không kiểm (chỉ Windows). Lock sinh trên Windows: cần CI Ubuntu ở M9.2b kiểm các gói tùy chọn theo nền tảng |
| Lệch `.prose` (D6) | Đã đo đúng 1 quy tắc; chưa xem bằng mắt bài viết markdown trong Admin |
| Test backend | Không chạy (chỉ build + `tsc`) |
| `npm audit` | Không chạy; `npm ci` vẫn in cảnh báo audit như trước |
| Phiên bản App được giải lại (không dựa lock cũ của App) | Hợp lệ theo `expo install --check`, nhưng các gói phụ của App có thể khác lock cũ; nhìn qua `git diff` lock là không có ý nghĩa vì lock đổi toàn bộ bố cục |
| `docs/` 03 và 04 chưa cập nhật theo các lệch D1–D11 | Không nằm trong phạm vi được ghi; file này là nguồn |

## 9. Cách tái lập nhanh (cho qa-agent; số test là số sau vòng sửa QA, xem mục 10)

1. `git checkout worktree-agent-a11334156ed663315` (hoặc xem worktree), `npm ci` ở **gốc repo** (không còn `npm ci` riêng trong từng app).
2. `cd RealEstateAdminApp && npx tsc -b && npx vitest run && npx vite build` (kỳ vọng 480 test, JS 1.404.168 B).
3. `npm test -w @stnd/crm-core` (222 test), `npm test -w @stnd/design-tokens` (12 test), `npm run tokens:check` ở gốc.
4. `npm run e2e` trong `RealEstateAdminApp` (cần `npm ci` trong `RealEstateBackendApp`, Redis + MinIO dev đang chạy, `npx playwright install chromium`): kỳ vọng 69 xanh.
5. `cd RealEstateApp && CI=1 npx expo install --check && CI=1 npx expo export --platform android`.

## 10. Vòng sửa sau QA độc lập (QA kết luận ĐẠT, 0 Blocker, 2 Major)

Chỉ đổi test, script dev và hai hàm thuần của `crm-core`; **không đổi mã sản phẩm liên quan đăng nhập**, không đụng Docker/compose/backend, không khai báo `@stnd/crm-core` trong `RealEstateApp/package.json`, không nối preset Tailwind của app, không xử lý `.prose` (đúng yêu cầu).

| Mục QA | Việc đã làm | Mutation đã chạy rồi hoàn tác (kết quả) |
|---|---|---|
| Major-2 `useAuthUser` mất độ phủ | Test mới `modules/crm/bootstrap.test.tsx` (6 test, thay cặp test bootstrap trước đó ở `shims.test.ts`): render `getCrmCoreConfig().useAuthUser` và `useCrmActor` với `useAuthStore` **thật**: chưa khởi tạo (`isInitialized=false`) → null; đăng nhập MANAGER (đúng tham chiếu user, đúng teamId/managedTeamIds); EDITOR → STAFF; phản ứng theo store qua `setAuth` → `markInitialized` (actor giữ tham chiếu) → đổi tài khoản → `clearAuth` | `useAuthUser: () => { useAuthStore(...); return null }` → **3/6 đỏ**; biến thể trả `{...u, role:'STAFF'}` → **2/6 đỏ** |
| Minor-1 `postCareLogAttachment` | `careApi.test.ts` (6 test): đúng URL (có mã hóa id), body là **cùng tham chiếu** form, `{ signal }` cùng tham chiếu, lỗi 413 → `CrmApiException`, thiếu cấu hình → lỗi cấu hình nguyên văn, và qua `CrmApi.uploadCareLogAttachment`. Phía web: `useAttachedPhotos.upload.test.tsx` (3 test): hook dựng `FormData` với đúng 1 field `file` là chính file, mỗi ảnh một form riêng, file sai định dạng không gửi, lỗi upload → trạng thái error | post `{}` thay `form` → **2 đỏ** (toàn bộ crm-core: 2 failed / 222); bỏ `signal` → 2 đỏ; web đổi tên field `file`→`image` → **2/3 đỏ** |
| Minor-2 `shims.test.ts` tự quy chiếu | Viết lại với **danh sách kỳ vọng viết tay** 40 cặp [tệp web, module core]: mỗi shim đúng 1 dòng `export * from '@stnd/crm-core/<cùng tên>'`, đích tồn tại, cùng tập tên + giá trị; không có shim thuần ngoài danh sách; 3 file tách một phần phải re-export đúng module và còn mã riêng của web | shim trỏ nhầm (phone→text) → 2 đỏ; thêm dòng thứ 2 → 2 đỏ; trỏ module không tồn tại → 2 đỏ; thêm shim ngoài danh sách → 1 đỏ; xóa một shim → 2 đỏ |
| Minor-3 `purity.test.ts` | Thêm `navigator`, `process`/`process.env`, `fetch(`, `XMLHttpRequest/WebSocket`; dò specifier (`from`, `import '...'`, `import('...')`, `require`) và coi **mọi import tương đối thoát khỏi `src`** (kể cả vào `RealEstateAdminApp`) là vi phạm. Từ khóa chỉ bị tính khi nằm trong **mã**: comment và nội dung chuỗi được bỏ trước. Logic nằm ở `findViolations`, tự kiểm bằng 28 mẫu giả (bắt đúng, không báo nhầm `fetchAll`, `processed`, chữ trong thông báo tiếng Việt) | chèn lần lượt `navigator`, `fetch`, `process.env`, import tĩnh và động vào `RealEstateAdminApp`, import thoát package không nêu tên app, `Intl` → mỗi lần **1 đỏ** ("không file nào vi phạm") |
| Minor-4/5 | **Sửa logic** (rẻ): `formatNumberVi` số ≥ 2^53 ra đủ chữ số như ICU (hết "NaN" ở ≥ 1e20), số âm làm tròn về 0 và `-0` ra "-0" như Intl; `formatLongDateVi` trả '' khi khóa sai lịch (tháng 00/13, ngày 31/02, 29/02 năm không nhuận) thay vì lăn tháng. Khóa bằng test so với chính `Intl` (số lớn dạng mũ đến 1e30, âm nhỏ, 7 khóa sai lịch) | Test đối chiếu Intl xanh với cả ca 1.2345678901234567e25 |
| Minor-7 tokens | Ba test "đỏ khi sửa" tự phụ thuộc chuỗi trong bộ nhớ đã **thay bằng test chạy thật** `extract-theme.mjs --check` (thêm tùy chọn `--css`, `--generated`, `--out`) trên **bản sao tạm** của hai phía đã sửa token: đòi mã thoát 1 (web, mobile, cỡ chữ, chiều cao dòng, thêm/xóa token), có đối chứng dương (không sửa → mã 0) và CSS hỏng → mã 2. Thêm script gốc `npm run tokens:check` (và `tokens:extract`) để M9.2b nối CI | vô hiệu `process.exit(1)` của `--check` → **4 test đỏ**; hoàn tác → 12/12 xanh |

Kết quả chạy lại (cây đã cài sạch từ lock gốc ở mục 2; lock và `package.json` workspace không đổi trong vòng này, chỉ thêm `scripts` ở `package.json` gốc): Admin `tsc -b` exit 0, `vitest` 56 file / **480 test** xanh; `crm-core` `vitest` 21 file / **222 test** xanh; `tsc -p` mã chạy và `tsconfig.test.json` đều exit 0 với **TS 5.9.3 và 6.0.3**; `design-tokens` `node --test` **12** xanh, `npm run tokens:check` khớp; `oxlint` Admin và core exit 0; so danh sách test với baseline: `missing=0`, `added=118` (584 → **702**). Playwright: không đổi mã đăng nhập nên không chạy lại F1; chạy lại nhóm lịch hẹn (đụng `formatLongDateVi`) `npm run e2e -- f4`: **24 passed**.

Ghi chú nhỏ: bản báo cáo này trong **nhánh** là bản chính thức. Một bản sao cũ (chưa cập nhật mục 10) còn nằm ở thư mục chính `docs/07_Frontend_Mobile/06_Bao_Cao_M9_2_Tach_Crm_Core.md` dưới dạng file chưa theo dõi (do lần giao việc trước); tôi không ghi đè theo chỉ dẫn. Khi merge nhánh, Git sẽ từ chối nếu file đó còn tồn tại: xóa nó trước khi merge.

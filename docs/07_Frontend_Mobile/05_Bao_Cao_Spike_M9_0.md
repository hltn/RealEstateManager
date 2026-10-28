# Báo cáo Spike M9.0: go/no-go app di động CRM

> Ngày chạy: **2026-10-28**. Người làm: coder-frontend-agent. Máy: Windows 10, Node 24.14.0, npm 11.21.0, **không có Android SDK/adb/emulator**.
> Nhánh: worktree riêng `agent-a97d945e6af7173ec` (chưa commit, **code spike bỏ**, chỉ giữ báo cáo này). Không đụng backend, không đụng nhánh dev-m2.
> Căn cứ: [`04`](04_Ke_Hoach_Trien_Khai_M9_App_Di_Dong_CRM.md) mục 2.1 (dòng M9.0), mục 3.1; [`03`](03_Thiet_Ke_Kien_Truc_App_Di_Dong_CRM.md) (R1, R3, R5, R6, R10, R11, R14). Quyết định đã duyệt: Q15 = ghim web `react 19.1.x`; Q16 = scope `@stnd/*`.

## 0. Kết luận

**GO có điều kiện (workspaces).** Không có mục nào rơi vào NO-GO (phương án B). Hai mục **không kiểm được trên thiết bị/emulator** (mục 3 và 4) có bằng chứng thay thế và phương án dự phòng đã chạy thử; chúng thành điều kiện, không phải bằng chứng đạt.

Điều kiện để vào M9.2/M9.3:

| # | Điều kiện | Lý do |
|---|---|---|
| C1 | Oniichan xác nhận Q15 (đổi React của Admin production 19.2.8 sang 19.1.0) **và** Playwright F1–F7 xanh trên cây workspace | Bảng cổng 3.1 dòng "ghim `19.1.x`". Spike chỉ chạy `tsc -b`, `vite build`, vitest; **chưa chạy Playwright F1–F7** (bộ này cần cài backend trong worktree, ~11 phút) |
| C2 | Chạy lại mục 3 (màn `className` + Reanimated) và mục 4 (test múi giờ) **trên Android emulator hoặc máy thật qua Expo Go** ở đầu M9.3 | Máy này không có emulator; mới có bằng chứng bản web (react-native-web) và biên dịch Hermes |
| C3 | Ghim `nativewind` **chính xác `4.2.3`** (không `^`) và commit **một** `package-lock.json` gốc; CI dùng `npm ci` | Xem R5/R3 bên dưới: `^4.2.3` giải ra 4.2.7 kéo theo bản `react-native 0.88.1` thứ hai |
| C4 | Sửa lệch bundle Admin (+2,95%) bằng cách giữ phiên bản thư viện của lock cũ khi tạo lock gốc | Tiêu chí M9.2 yêu cầu < 2%; spike đo +2,95% do giải lại phiên bản (mục 2) |

## 1. Bảng 7 mục của plan

| # | Mục | CÓ/KHÔNG | Bằng chứng (lệnh, đầu ra rút gọn) | Cổng 3.1 |
|---|---|---|---|---|
| 1 | `npm ls react @tanstack/react-query` một bản | **CÓ** | Gốc có `package.json` workspaces `["packages/*","RealEstateAdminApp","RealEstateApp"]` + `overrides {react, react-dom: "19.1.0"}`; hai app đặt `react: 19.1.0`. `npm ls react react-dom react-native @tanstack/react-query react-native-reanimated nativewind` sau cài sạch: `react@19.1.0` (84 nơi, mọi nơi `deduped`), `react-dom@19.1.0`, `react-native@0.81.5` (không bản thứ hai), `@tanstack/react-query@5.105.0`, `react-native-reanimated@4.1.7`, `react-native-worklets@0.5.1`, `nativewind@4.2.3`, `react-native-css-interop@0.2.3`, `@types/react@19.1.17`. `npx expo install --check` ⇒ `Dependencies are up to date`. | Đạt (có điều kiện C3) |
| 2 | `expo export --platform android` thành công | **CÓ** | `cd RealEstateApp && npx expo export --platform android --output-dir ../.spike/export-android` ⇒ `Android Bundled 64370ms node_modules\expo-router\entry.js (3581 modules)`, `_expo/static/js/android/entry-….hbc (6.83 MB)`, không cảnh báo route/resolve. Metro tự resolve `@stnd/crm-core` (nguồn `.ts`) **không cần** `resolveRequest` hay `watchFolders`. | Đạt (R3 không phát sinh) |
| 3 | 1 màn `className` + animation chạy trên emulator | **KHÔNG KIỂM ĐƯỢC trên emulator** (máy không có Android SDK/adb/emulator). **Thay thế:** chạy bản web (react-native-web) với backend thật | `npx expo start --web --port 5183` + Browser pane: đăng nhập thật `POST /auth/login` (header `X-Client-Type: mobile`) ⇒ `/crm/today`; tab Khách hàng hiển thị 20 thẻ từ API thật (`GET /crm/customers?sort=-lastUpdatedAt&page=1&limit=20` 200; `list-counts` 200), `phoneMasked` `0912 ••• 025`, chip "Chưa tiếp cận", số đếm tab 25, cuộn xuống ⇒ `page=2` 200 (đủ 25 thẻ). `className` ra đúng token (nền `gray-900`, `brand-500`), phông Outfit, Reanimated `FadeInDown` chạy (`animation-name: FadeInDown`, `opacity: 1` sau chạy), nhún khi bấm. Đây là web, **không phải Hermes/native**: Reanimated 4 + NativeWind trên thiết bị chưa được kiểm. | Chưa chốt R5 (xem C2) |
| 4 | Test múi giờ/định dạng chạy đúng trên Hermes **hoặc có phương án UTC+7 cố định** | **KHÔNG KIỂM ĐƯỢC trên Hermes**; **CÓ phương án UTC+7 cố định đã chạy xanh** | `hermesc.exe` (Hermes 0.12.0) trên Windows chỉ biên dịch: `hermesc does not support -exec` ⇒ không có runtime để chạy test; không tải thêm binary lạ. Bằng chứng khác: (a) `npx vitest run src/lib` trong `packages/crm-core` (hai file `dateTime.test.ts` + `customerRules.test.ts` copy từ web) ⇒ **23/23 xanh**, cả `TZ=America/New_York`; (b) bản thử **không dùng Intl** (`getVnParts` = cộng 7 giờ + `getUTC*`; `toLocaleString('vi-VN')` thay bằng hàm `fmtVi`) ⇒ **23/23 xanh**, cả hai múi giờ máy. (c) Tài liệu Hermes `doc/IntlAPIs.md` (tóm tắt qua công cụ, **chưa đối chiếu thiết bị**): chỉ nói Android + iOS; không liệt kê `Intl.DateTimeFormat.prototype.formatToParts` (là thứ `dateTime.ts:47` dùng) và không nhắc `timeZone`; `toLocaleString` có trên cả hai nền nhưng kết quả phụ thuộc ICU/CLDR của hệ điều hành. Phần mã đụng Intl trong `crm-core` chỉ có 3 chỗ: `dateTime.ts:21,47`, `customerRules.ts:272-273`. | Không chặn (R6): phương án UTC+7 sẵn |
| 5 | Expo Router không báo trùng route `customers` | **CÓ** (web runtime + export Android) | Cây đúng thiết kế 03 mục 3.1: `(app)/(drawer)/crm/(tabs)/customers/index.tsx` và `(app)/crm/customers/{new,[customerId]/index}.tsx`. Nhảy route thật trong app: `/crm/customers` ⇒ danh sách (trong tabs); `/crm/customers/new` ⇒ màn tạo; `/crm/customers/abc123` ⇒ chi tiết; `/crm/today`, `/crm/appointments` đúng. Console chỉ có cảnh báo Reanimated (mục 3, R5 d), không có cảnh báo trùng/mơ hồ; log Metro và `expo export` không cảnh báo. | Đạt (R14 không phát sinh; chưa thử điều hướng native) |
| 6 | Admin vẫn `tsc -b` + `vite build` + test với workspace gốc + ghim `react 19.1.x` | **CÓ** | Xem mục 2 (số trước/sau). `tsc -b` sạch, `vite build` thành công, **584/584 test xanh trước và sau ghim**. | Đạt (C1, C4) |
| 7 | Số đo port 1 màn | **CÓ** | Mục 4. | Không cần đánh giá lại độ lớn M9.3–M9.7 |

## 2. Admin: baseline trước ghim và sau ghim

Baseline: cây gốc commit `1893d0b`, `npm ci` trong `RealEstateAdminApp` (lock riêng, React 19.2.8). Sau: workspace gốc, `package-lock.json` mới (chưa có lock cũ), React/react-dom/@types ghim 19.1.0/`~19.1.0`.

| Chỉ số | Trước ghim (baseline) | Sau ghim + workspace | Ghi chú |
|---|---|---|---|
| `npx vitest run` | **70 file, 584 test, xanh** (98,8 s) | **70 file, 584 test, xanh** (97,2 s lần cuối; 157 s lần chạy song song với cài đặt khác) | Không giảm |
| `npx tsc -b` | sạch (25,5 s) | sạch (TS 6.0.3; 42 s) | Không đụng cấu hình tsconfig Admin |
| `npx vite build` | thành công 4,9 s, 100 file asset | thành công 7,8 s, 100 file asset | |
| JS tổng (`dist/assets/*.js`) | 1.409.202 B | 1.450.759 B | **+2,95%** (vượt mốc 2%) |
| CSS tổng | 185.301 B | 184.791 B | −0,3% |
| Chunk `index-*.js` | 862,26 kB | 885,38 kB | +2,7% |
| Chunk `api-*.js` | 145,52 kB | 158,74 kB | +9% |
| `tsc -p packages/crm-core` | (chưa có) | sạch với **TS 5.9.3** và **TS 6.0.3** | |
| Playwright F1–F7 | không chạy | **KHÔNG CHẠY** | Còn nợ cho C1 |

Nguyên nhân bundle lớn hơn (giả thuyết, chưa tách bằng thực nghiệm riêng): gốc **không có lock cũ** nên giải lại toàn bộ phiên bản: `axios` (app ghi `^1.21.0` khi `expo install`, Admin lock cũ 1.18.1), `@tanstack/react-query 5.101.4→5.105.0`, `lucide-react 1.25.0→1.63.0`, `react-router-dom 7.18.1→7.18.5`, `react-hook-form 7.83.0→7.91.0`, React 19.2.8→19.1.0. Chunk `api` (axios + react-query) tăng nhiều nhất. Cách xử lý ở M9.2: tạo lock gốc bằng cách ghim các phiên bản này về lock Admin cũ (hoặc chấp nhận có chủ ý và sửa tiêu chí).

Hai ghi chú nữa về Admin trong cây workspace:

- `tailwindcss` bị tách: gốc hoist **3.4.19** (cho app, NativeWind cần 3.x), Admin dùng **4.3.3** nằm riêng ở `RealEstateAdminApp/node_modules`. `@tailwindcss/typography` (peer `tailwindcss`) của Admin phân giải về bản 3.4.19 ở gốc. Build Admin vẫn qua và CSS không đổi đáng kể (−0,3%), nhưng cần Playwright/xem ảnh để chắc plugin typography không lệch.
- Cài đặt sạch từ đầu mất ~5 phút (1.124 gói). Cài **tăng dần** (đổi phiên bản nativewind giữa chừng) làm `nativewind`/`react-native-css-interop` kẹt trong `RealEstateApp/node_modules` ⇒ Metro báo `Unable to resolve module react-native-css-interop/jsx-runtime from node_modules\expo-router\...` (preset `nativewind/babel` chèn import vào cả file trong `node_modules`). Xóa `node_modules` + lock rồi cài lại thì hoist đúng. Hệ quả cho CI/dev: luôn `npm ci` từ lock.

## 3. Rủi ro: phát sinh hay không và phương án

| Rủi ro | Phát sinh? | Phương án đã/sẽ dùng |
|---|---|---|
| **R1** hai bản React | **Sẽ xảy ra nếu không ghim, đã chặn**: RN pin cứng `react 19.1.0`, Admin `^19.2.7`. Đã ghim 19.1.0 cho Admin (`react`, `react-dom`, `@types/react ~19.1.0`, `@types/react-dom ~19.1.0`) + `overrides` ở gốc. Kết quả một bản 19.1.0; Admin xanh. Chưa thử kịch bản không ghim để xem lỗi thật. | Giữ cách đã làm. Cần C1. `resolve.dedupe` Vite và `resolveRequest` Metro **chưa cần**. |
| **R3** Metro không resolve workspace | **Không** (với cài sạch) | Không ghi đè `watchFolders`; `expo export` qua mà không cấu hình thêm. Lưu ý lỗi hoist ở mục 2 (cài tăng dần). |
| **R5** NativeWind + Reanimated 4 + Expo 54 | **Phát sinh nhưng giải được ở tầng cài đặt/cấu hình**; trên thiết bị **chưa kiểm** | (a) `nativewind ^4.2.3` giải ra **4.2.7** kéo `react-native-css-interop 0.2.7` đòi `react-native` mới: npm tự chèn **`react-native 0.88.1`, `reanimated 4.7.1`, `worklets 0.13.1`, metro** lồng trong `nativewind/node_modules` (hai React Native!). Ghim `nativewind` **`4.2.3`** (khớp lock cũ, css-interop 0.2.3) hết hiện tượng. (b) `RealEstateApp/babel.config.js` hiện có **thiếu** `nativewind/babel` và `jsxImportSource: 'nativewind'`; đã sửa thành `presets: [['babel-preset-expo', {jsxImportSource:'nativewind'}], 'nativewind/babel']`, bundle Android qua. (c) Reanimated 4.1.7 + worklets 0.5.1 do `expo install` chọn; không cần plugin babel thêm (babel-preset-expo 54 tự thêm). (d) Cảnh báo web `[Reanimated] Property [transform] may be overwritten by a layout animation`: đặt `entering` và `transform` trên cùng một `Animated.View`; đã tách lớp ngoài (`entering`) và lớp trong (`transform`) trong mã spike nhưng **chưa chạy lại để xác nhận hết cảnh báo**. Cần C2 để chốt trên thiết bị. Theo cổng 3.1 không phải báo architect vì ghim phiên bản được. |
| **R6** Hermes thiếu API | **Không kiểm được**; có phương án | `crmHttp.createUuid` đã có nhánh dự phòng `Math.random` khi không có `crypto.randomUUID` (khóa idempotency yếu hơn về mật mã nhưng đủ cho mục đích); thêm `configureCrmCore({randomUuid})` và app tiêm `expo-crypto.randomUUID` (build qua; chưa chạy trên Hermes). `Intl`: phương án UTC+7 cố định đã chứng minh xanh 23/23 (mục 1 dòng 4); chi phí S như plan. Khuyến nghị: **dùng luôn UTC+7 cố định trong `crm-core`** (không phụ thuộc thiết bị), giữ test hiện có làm lưới. |
| **R11** Expo Go | **Không chặn cho Android; chặn cho iPhone thật** | `curl https://api.expo.dev/v2/versions/latest` (chỉ đọc JSON, không tải APK): SDK mới nhất hiện là **58**; SDK 54 vẫn có `Expo-Go-54.0.8.apk` (Android) và Expo Go iOS 54.0.7 trong danh sách, nhưng **App Store chỉ giữ bản mới nhất** nên iPhone thật không mở được SDK 54 bằng Expo Go (suy luận từ cách phân phối, chưa thử). ⇒ Android: Expo Go (CLI `expo start --android` tự cài bản tương ứng) dùng được trong dev; iOS: dev build/EAS preview/TestFlight, đúng như 03 mục 5.2. Chưa chạy thật vì không có thiết bị. Ghi nhận: **SDK 54 đã chậm 4 phiên bản** so với SDK 58; nên có kế hoạch nâng SDK sau M9 (ngoài phạm vi). |
| **R14** trùng route `customers` | **Không** | Giữ nguyên cây như thiết kế. Phát hiện kèm theo: cần `app/index.tsx` redirect (đăng nhập hay chưa) vì `/` không khớp route nào (hiện "Unmatched Route"); và các layout lồng nhau hiện thêm tiêu đề thừa `(drawer)`, `crm/(tabs)` ⇒ cần `headerShown:false` ở lớp trong. |

## 4. Số đo R10: port 1 màn từ `.mobile.tsx`

Màn được port: **Khách hàng** (`screens/Customers/Customers.mobile.tsx`).

| Hạng mục | Web (nguồn) | RN (đã port) |
|---|---|---|
| File | `Customers.mobile.tsx` 134, `CustomerCard` 85, `CustomerStatusPills` 39, `ProgressDots` 39, `CustomerStatusChip` 24, `statusToneStyles` 11, `useCustomerListScreen` 50, `customerListHelpers` 26 = **408 dòng** (chưa kể `uiClasses.ts` 230, `ContactActionGrid`, `Pagination`, `CustomerListEmptyState`, `AdvancedFilterModal`, `useContactActions`, `crmActions`) | `CustomersScreen` 87, `CustomerCard` 106, `StatusPills` 46, `ProgressDots` 27, `StatusChip` 28 = **294 dòng** (+ `AppText` 24, `http.ts` 17, `authStore` 13, `app/*` ~10 file route mỏng) |
| Tái dùng nguyên văn | 0% JSX | Dùng lại từ `crm-core`: `fetchCustomerList`, mapper, `LIST_GROUP_LABELS`, `CRITERIA_KEYS`, `formatVnDate/Relative`, `postPhoneView`, kiểu |
| Phải viết lại | — | 100% JSX (`div/span/button/dl` → `View/Text/Pressable`), chuỗi lớp `uiClasses` (không dùng được: `hover:`, `focus:`, `transition`, `dark:`), icon `lucide-react` → `lucide-react-native` (màu truyền qua prop `color`, không phải `className`), `<input>` → `TextInput`, phân trang → `FlatList` cuộn vô hạn + `useInfiniteQuery`, `animate-pulse` → khối tĩnh |
| Lược bỏ có chủ ý | — | Sắp xếp, bộ lọc nâng cao (sheet), `Pagination`, `CustomerListEmptyState`, 3/4 nút liên hệ (chỉ giữ **Gọi** có nối `postPhoneView` + `tel:`), `useCrmActions` |
| Việc phát sinh ngoài mã màn | — | Cấu hình babel/tailwind/tokens (`extract-theme.mjs` 31 dòng), `AppText` ánh xạ họ phông Outfit theo độ đậm (bắt buộc), route/layout (drawer, tabs, guard `Stack.Protected`, `index.tsx`), tiêm `configureCrmCore`, `ambient.d.ts` cho `crm-core` |
| Lỗi gặp khi chạy thật | — | 4 lỗi nhỏ, đều sửa nhanh: `ScrollView` ngang bị cắt chiều cao trên web (cần `grow-0`, đã sửa, chưa xem lại ảnh); `/` không khớp route; cảnh báo Reanimated `transform` + `entering`; tiêu đề lồng thừa (chưa sửa). Không có lỗi chặn |
| Thời gian | Agent: đọc nguồn + viết 5 file màn + 7 file route ≈ 3 phút tạo mã; cài đặt/dựng/kiểm thử ≈ 1 giờ thực tế (cài 1.124 gói ~5 phút ×2, bundle 65 s ×2) | **Không quy được ra giờ công người** (agent viết nhanh hơn nhiều lần). Dùng tỷ lệ dòng thay vì thời gian |

Đánh giá: tỷ lệ mã RN/mã web của phần màn ≈ **0,72** (294/408) *sau khi đã lược bỏ* khoảng 40% chức năng của màn web. Quy đổi thô cho toàn bộ ~4.758 dòng `.mobile.tsx`: **~3.400–4.500 dòng RN** cộng UI kit (Button, Chip, Card, Input, Skeleton, BottomSheet, Toast ≈ 600–900 dòng, ước tính chưa đo). **Không thấy lý do nâng độ lớn M9.3–M9.7 so với plan (L/M)**; nhưng số đo này **chưa có thời gian gỡ lỗi trên thiết bị** (Reanimated/NativeWind native, bàn phím, safe-area), nên giữ nguyên **L** cho M9.3–M9.5 và đừng hạ.

## 5. Những gì cần đổi so với thiết kế 03

| # | Thay đổi | Nơi sửa trong 03 |
|---|---|---|
| D1 | `nativewind` ghim **chính xác `4.2.3`**; tạo lock gốc và dùng `npm ci` (mục 2 và R5). Không dùng `^` | 2.5 R5, Phụ lục B |
| D2 | `RealEstateApp/babel.config.js` bắt buộc `jsxImportSource: 'nativewind'` + preset `nativewind/babel` (bản hiện tại thiếu) | Phụ lục B |
| D3 | `crm-core/tsconfig` với `lib: ["ES2023"]`, `types: []` **không đủ**: mã dùng `AbortSignal` và `crypto`. Cần `src/ambient.d.ts` khai báo tối thiểu 2 global này (đã thử, `tsc` sạch cả TS 5.9.3 và 6.0.3). `uploadCareLogAttachment(file: File)` đổi thành `postCareLogAttachment(customerId, form: unknown, signal)` như 2.3 đã đề | 2.2, 2.3 |
| D4 | `@react-navigation/drawer`: `expo install` chọn `^7.5.0` (npm giải 7.14.4); `react-native-gesture-handler 2.28.0` và `GestureHandlerRootView` ở gốc. Thêm vào danh sách phụ thuộc | Phụ lục B |
| D5 | Cây route cần thêm `app/index.tsx` (redirect theo đăng nhập), và `headerShown:false` ở layout lồng `(drawer)` và `crm/(tabs)` để khỏi hiện tiêu đề thừa | 3.1 |
| D6 | **Tailwind 3 (app) và 4 (Admin) cùng workspace**: gốc hoist 3.4.19, Admin giữ 4.3.3 riêng; `@tailwindcss/typography` của Admin resolve về 3.4.19. Cần kiểm bằng Playwright/ảnh ở M9.2 | 2.5 (thêm rủi ro) |
| D7 | Tiêu chí "bundle lệch < 2%" (M9.2) sẽ không đạt nếu giải lại phiên bản: lock gốc phải bảo toàn phiên bản cũ hoặc đổi tiêu chí (mục 2) | 2.4 |
| D8 | **Khuyến nghị đổi R6**: dùng UTC+7 cố định ngay từ M9.2 thay vì chờ kiểm Hermes (Hermes doc không liệt kê `DateTimeFormat.formatToParts`; kết quả `toLocaleString` phụ thuộc OS). Hàm `fmtVi` (ngăn nghìn `.`, thập phân `,`) đã chạy xanh với test hiện có | 2.5 R8 |
| D9 | Backend `/auth/login` với `X-Client-Type: mobile` trả body `{accessToken, user}`, **không có `refreshToken`** (xác nhận F1: chưa có D6). App spike chỉ dùng access token trong RAM; M9.1 vẫn bắt buộc cho refresh | khớp F1 |
| D10 | Expo SDK 54 đã lùi 4 phiên bản so với SDK 58 (Expo Go cho iPhone chỉ mở SDK mới nhất). Không đổi M9; ghi nhận nợ nâng SDK và nên chốt sớm EAS dev build cho iOS (M9.3) | 5.2 |

## 6. Cách dựng và tái lập (để qa-agent kiểm lại)

Tất cả chạy trong worktree; checkout chính chỉ được **đọc** (`RealEstateBackendApp/.e2e-dist`, `node_modules` của backend) ngoại trừ file báo cáo này.

1. Baseline Admin: `cd RealEstateAdminApp && npm ci && npx vitest run && npx tsc -b && npx vite build`.
2. Workspace: tạo `package.json` gốc (`workspaces`, `overrides react/react-dom 19.1.0`), `packages/crm-core` (copy từ web: `types/{crm,app,pagination}`, `api/types.ts`, `api/http/{crmHttp,crmErrors,customerMappers,catalogMappers,dto,customerQuery,customerApi,careApi}.ts`, `lib/{dateTime,customerRules,phone,text}.ts` + 2 test; thêm `config.ts` (`configureCrmCore`, fail-fast), `hooks.ts` (`useCustomerListInfinite`, `useListCounts`), `ambient.d.ts`), `packages/design-tokens/extract-theme.mjs` (đọc `@theme` của `index.css`, sinh `tokens.generated.cjs`). Xóa 2 lock cũ + 2 `node_modules`, `npm install` ở gốc.
3. App: `npx expo install react-native-reanimated react-native-worklets react-native-svg lucide-react-native @expo-google-fonts/outfit expo-crypto expo-secure-store @tanstack/react-query axios zustand @react-navigation/drawer react-native-gesture-handler react-native-web react-dom @expo/metro-runtime`; ghim `nativewind 4.2.3`.
4. Backend thật cô lập (không dùng DB dev): script bỏ đi dựng Mongo tạm (replica set, `mongodb-memory-server` của backend), Redis **db 15** tiền tố `e2e:` (db dành cho E2E, đã `FLUSHDB` sau khi xong), cổng **3100**, chạy `.e2e-dist/main.js` có sẵn (có thể cũ hơn mã nguồn hiện tại), `FEATURE_CRM_ATTACHMENTS=false`, tạo 25 khách qua REST. Tài khoản test của stack E2E (seed trong `e2e/env.ts`). Đã dừng backend sau khi xong.
5. Web: `EXPO_PUBLIC_API_URL=http://127.0.0.1:3100/api/v1 npx expo start --web --port 5183` (cổng 5183 vì CORS backend E2E chỉ cho `http://localhost:5183`).
6. Hermes/Intl: không chạy được; test Node: `cd packages/crm-core && npx vitest run src/lib` (23 test, cũng với `TZ=America/New_York`); bản UTC+7 không Intl 23/23.

## 7. Việc còn lại / không kiểm được (liệt kê trung thực)

| Mục | Trạng thái |
|---|---|
| Android emulator/thiết bị: màn `className` + Reanimated 4, Expo Go mở SDK 54, route native | **KHÔNG KIỂM ĐƯỢC** (không có Android SDK/adb) |
| Test múi giờ/`Intl`/`toLocaleString('vi-VN')`/`randomUUID` **trên Hermes** | **KHÔNG KIỂM ĐƯỢC** (`hermesc.exe` không có runtime; không tải binary lạ). Có phương án UTC+7 chạy xanh trên Node |
| iOS | **KHÔNG KIỂM ĐƯỢC** (Windows) |
| Playwright F1–F7 trên workspace | **KHÔNG CHẠY** (cần cài backend trong worktree, ~11 phút); là điều kiện C1 |
| `docker compose build frontend` | Không thuộc spike (M9.2b) |
| Kịch bản không ghim React (xem lỗi "Invalid hook call" thật) | Không thử; chỉ chứng minh phương án ghim chạy được |
| Cơ chế refresh token / SecureStore | Không thuộc spike (M9.1, M9.3) |

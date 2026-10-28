# Thiết kế kiến trúc M9: App di động CRM (Expo)

> Trạng thái: **bản thiết kế để duyệt** (2026-10-28), chưa có dòng code nào. Người viết: architect-agent. Đọc trực tiếp mã nguồn (không dùng đồ thị `.ua` vì đồ thị dừng ở 2026-08-27, trước khi có module CRM).
> Đường dẫn tính từ gốc repo `D:\Jobs\RealEstateManager`; `crm/` = `RealEstateAdminApp/src/modules/crm/`.
> Tài liệu liên quan: [`04`](../06_Module_Customer_Management/04_Tai_Lieu_Ky_Thuat_Module_Quan_Ly_Khach_Hang.md) (D6, mục 4.2, mục 10), [`03`](../06_Module_Customer_Management/03_Design_System_Quy_Tac_Phong_Cach.md), [`05`](../06_Module_Customer_Management/05_Danh_Sach_API_Module_Quan_Ly_Khach_Hang.md), [`06`](../06_Module_Customer_Management/06_Theo_Doi_Milestone_Module_Quan_Ly_Khach_Hang.md). Hai tài liệu `01_React_Native_Plan.md`, `02_UI_Design_Plan.md` là kế hoạch cũ cho bảng hàng/nhu cầu: **lỗi thời với CRM**, chỉ giữ ý chọn công nghệ (Expo Router, NativeWind, React Query, Zustand).

---

## 0. Tóm tắt

| Hạng mục | Quyết định |
|---|---|
| Phạm vi | App Expo (iOS + Android) cho nhân viên/quản lý/quản trị: Việc hôm nay, Khách hàng, Lịch hẹn, Thông báo trong app, Quản trị tài khoản. Không Báo cáo, không nhập/xuất, không push, không deep link từ push. |
| Dùng lại code | 2 package npm workspaces: `@stnd/crm-core` (types, HTTP, mapper, React Query hooks, luật nghiệp vụ, luật form) và `@stnd/design-tokens` (token màu/chữ sinh từ `index.css`). UI viết lại hoàn toàn bằng React Native. |
| Backend | **Phải sửa nhỏ** `/auth/login`, `/auth/refresh`, `/auth/logout` cho `X-Client-Type: mobile` (D6 chưa được code, xem mục 6). Còn lại dùng nguyên 116 endpoint. |
| Điều hướng | Expo Router: 3 tab đáy (Việc hôm nay · Khách hàng · Lịch hẹn) + drawer + chuông thông báo ở đầu màn. Đường dẫn route **trùng `deepLink` backend** (`/crm/customers/:id`) để M7 gắn push không phải đổi route. |
| Auth | Access token trong RAM; refresh token trong `expo-secure-store`; làm mới một-lần-bay (single-flight), ghi token mới vào SecureStore **trước** khi dùng. |
| Dữ liệu | Chỉ online. Không lưu khách/nhật ký xuống máy (PII); chỉ lưu danh mục không nhạy cảm để khởi động nhanh. |
| Test | `vitest` cho package, `jest-expo` + Testing Library cho RN, Maestro cho vài luồng khói trên Android emulator; ma trận quyền kiểm ở API và bằng test thuần của `access.ts`. |

### 0.1 Xác nhận / phản biện giả định của Neptune

| # | Giả định | Kết luận | Ghi chú |
|---|---|---|---|
| A1 | Khung 4 tab cũ bị thay bằng điều hướng CRM | **Xác nhận** | Xóa `RealEstateApp/app/(tabs)/{index,listings,demands,menu}.tsx`, bỏ Inter/Poppins (`app/_layout.tsx:3-4`), `userInterfaceStyle` đổi từ `light` (`app.json:9`) sang `automatic`/dark. File `RealEstateApp/index.ts` import `./App` không tồn tại (di sản, `main` là `expo-router/entry`): xóa. |
| A2 | Báo cáo + nhập/xuất không đưa vào M9 | **Xác nhận** | Hai nhóm này là mock có cờ (`crm/config/featureFlags.ts:41-43`, `crm/api/mockHooks.ts`), production đã tắt (`Dockerfile`: `VITE_CRM_MOCK_*=false`). Mã mock **không** được vào package chung. Tab Báo cáo ẩn hẳn (không placeholder), xem Q10. |
| A3 | Quản trị tài khoản chỉ ADMIN | **Xác nhận, bổ sung** | Backend `@AdminOnly()` đọc role từ DB, không tin JWT (`RealEstateBackendApp/src/modules/users/users.controller.ts:41-120`); UI ẩn theo `GET /auth/me` chỉ là UX. Backend không có endpoint "thu hồi phiên" riêng: phiên chỉ bị thu hồi khi đổi email/mật khẩu (commit `7173194`). |
| A4 | Gọi/Zalo/ghi chú dùng linking hệ điều hành | **Xác nhận, bổ sung** | Vẫn phải gọi `POST /crm/customers/:id/phone-views` trước khi mở `tel:`/Zalo để có audit `PHONE_VIEWED` (`crm/hooks/useContactActions.ts:30-46` làm đúng như vậy). Bỏ `CallModal`, `ZaloModal` (cờ in-app tắt). Ghi chú nhanh thành bottom sheet. |

### 0.2 Bảy điều khác với giả định ban đầu (cần Oniichan biết)

| # | Phát hiện | Bằng chứng | Hệ quả |
|---|---|---|---|
| F1 | **D6 chưa được code ở backend.** `/auth/*` chỉ biết cookie httpOnly. Header `X-Client-Type` hiện chỉ dùng để ghi `createdVia/auditSource` ở CRM. | `auth.controller.ts:43-100` (đọc `req.cookies`, luôn `setRefreshCookie`); `customers/customer.errors.ts:56-61` | M9 có phụ thuộc backend (mục 6). |
| F2 | Chỉ khoảng **25-30% mã** của module CRM tách được (≈ 5.000 / 26.236 dòng): lớp dữ liệu, luật, luật form. ~70% là UI (screens + components) phải viết lại. | Số dòng ở Phụ lục A | Chi phí M9 chủ yếu ở UI RN, không phải ở "ghép API". |
| F3 | CRM **không dùng zod** hay react-hook-form. Form = `useState` + hàm luật thuần. | `grep zod|react-hook-form` trong `crm/` không có kết quả. zod chỉ ở Login, `components/users/userFormSchemas.ts` | Chia sẻ các file luật form thuần (`customerFormRules.ts`, `personaForm.ts`...), **không** đưa zod vào form CRM mobile. Zod chỉ dùng cho Đăng nhập + form tài khoản (đã có sẵn schema). |
| F4 | Thư mục `crm/` trộn **lớp mock** (store reducer ≈ 2.144 dòng, `mockCrmApi`, `mockHooks`, `dashboard`, `exports`, `queries` ≈ 630 dòng) với lớp API thật; `api/hooks.ts` và `api/http/crmHttp.ts` import thẳng `apiAxios` và `useAuthStore` của web. | `crm/api/hooks.ts:8`, `crm/api/http/crmHttp.ts:8`, `crm/api/http/careApi.ts:6`, `crm/api/types.ts:28` | Phải **tiêm phụ thuộc** (mục 2.3) thay vì copy. |
| F5 | Breakpoint "mobile" của web CRM là **`md` = 767px** (`crm/hooks/breakpoints.ts`), không phải `lg`. Bottom nav đã có (`CrmBottomNav.tsx`, `md:hidden`), bottom sheet đã có (`BottomSheet.tsx`). Mọi màn đều đã có biến thể `.mobile.tsx` | `crm/screens/*/*.mobile.tsx` | Bản RN **port từ các biến thể `.mobile.tsx`** (4.758 dòng gồm components), không thiết kế mới. Doc 03 mục 10 ("Không có bottom nav/sheet") đã cũ. |
| F6 | Bảng milestone ghi M9 phụ thuộc M7 (push). Quyết định mới tách push khỏi M9. | doc 04 dòng 887; doc 06 dòng 30 | Cập nhật: M9 phụ thuộc **M6 + M5**; M7 sau đó gắn push vào app M9. |
| F7 | **React lệch phiên bản:** web `react 19.2.8`, RN 0.81.5/Expo 54 cần đúng `react 19.1.0`; TypeScript web 6.0.3, app 5.9.3. | `RealEstateAdminApp/node_modules/react/package.json`, `RealEstateApp/node_modules/react/package.json` | Rủi ro R1 (hai bản React) và R2; cách xử lý ở mục 2.5. |

---

## 1. Kiểm kê màn hình

Web có 11 màn CRM (`crm/routes.ts:26-37`) + Thông báo (`crm/screens/Notifications`) + Quản lý tài khoản (`src/screens/UserManagementScreen.tsx`, 583 dòng) + Đăng nhập (`src/screens/LoginScreen.tsx`).

| # | Màn web | Quyền | Màn mobile | Đơn giản hóa / gộp |
|---|---|---|---|---|
| 1 | Việc hôm nay (`screens/DailyTasks`, 627 dòng) | A/M/S | Tab **Việc hôm nay**: 3 nhóm Quá hạn / Hôm nay / Sắp tới dạng section list + thẻ có 4 nút (Gọi · Zalo · Ghi chú · Xem) | **Bỏ Kanban** (chỉ desktop, `DailyTasks.mobile.tsx` đã là danh sách). Badge số trên tab = quá hạn + hôm nay (`useDailyTaskSummary`, như `CrmBottomNav.tsx:19-21`). |
| 2 | Khách hàng (`screens/Customers`, 1.110 dòng) | A/M/S theo phạm vi | Tab **Khách hàng**: thanh tìm, 5 tab nhóm có số đếm (`useListCounts`), thẻ khách, cuộn vô hạn, bottom sheet lọc nâng cao, FAB "Thêm khách" | Bỏ bảng, bỏ chọn nhiều + `BulkActionBar` (Q3), bỏ nút nhập/xuất (M8). |
| 3 | Tạo khách (`CreateCustomer`, 357) | A/M/S | `crm/customers/new`: form 1 cột, thanh hành động dính đáy, kiểm trùng SĐT (`usePhoneLookup`) | Giữ nguyên chức năng; tách thành 3 mục gập được (Cơ bản · Phân người chăm sóc · Tiêu chí). |
| 4 | Chi tiết khách (`CustomerDetail`, 1.841) | theo phạm vi | `crm/customers/[customerId]`: đầu trang (tên, chip tình trạng, tiến độ 4 chấm), thanh liên hệ dính đáy, các tab con: **Nhật ký** · **Hồ sơ** (tiêu chí, chân dung, nhóm chăm sóc) · **Lịch hẹn** · **Lịch sử** | Gộp 7 thẻ của desktop vào 4 tab con. Xem/gọi SĐT, xem CCCD qua `phone-views`/`national-id-views`. Đề nghị tham gia nhóm + duyệt nằm ở tab Hồ sơ. Lịch sử xem SĐT/CCCD chỉ A/M. |
| 5 | Sửa chân dung (`EditPersona`, 398) + Sửa nhu cầu BĐS (`EditInvestment`, 46) | theo phạm vi | `crm/customers/[customerId]/persona?group=REAL_ESTATE`: **gộp một màn**, mỗi nhóm trường là một mục | `EditInvestment` chỉ là `EditPersona` với nhóm `REAL_ESTATE` (46 dòng); mobile dùng tham số `group`. |
| 6 | Lịch hẹn (`Appointments`, 1.441) | A/M/S | Tab **Lịch hẹn**: dải 7 ngày (`WeekRibbon`) + danh sách theo ngày, thẻ có menu (dời lịch, xong, hủy, mở lại, xóa) | Bỏ lịch tháng mini và thẻ KPI desktop. |
| 7 | Tạo lịch hẹn (`CreateAppointment`, 837) | A/M/S | `crm/appointments/new?customerId=&projectId=` | Giữ query như web (`routes.ts:51-52`) để khách chọn sẵn. Chọn ngày/giờ bằng picker hệ điều hành. |
| 8 | Báo cáo (`Reports`, 522) | A/M | **Không làm** | Mock chờ M8. |
| 9 | Dự án (`Projects`, 497) | A | Màn **Dự án** trong drawer, chỉ ADMIN: danh sách thẻ + xem chi tiết | CRUD dự án để Web (Q2). Chọn dự án trong form khách/lịch dùng danh mục có sẵn. |
| 10 | Cài đặt CRM (`Settings`, 855): danh mục, nhóm, người dùng, nhắc việc, dự án | A | **Cài đặt** trong drawer, chỉ ADMIN: mục **Người dùng** (xem 11), **Nhóm** (xem/tạo/sửa), **Nhắc việc** (87 dòng, cheap). Danh mục (tình trạng/nguồn/khu vực) chỉ **xem** | Q2: có làm CRUD danh mục trên mobile không. Mặc định M9: không. |
| 11 | Thông báo (`Notifications`, 128) | A/M/S | `notifications` mở từ chuông (badge `useUnreadNotificationCount`) | Cuộn vô hạn, lọc "chưa đọc", đánh dấu đã đọc từng cái/tất cả, bấm → `resolveNotificationPath` (dùng lại, đã chặn URL ngoài: `lib/notifications.test.ts:20`). |
| 12 | Quản lý tài khoản (`UserManagementScreen`, 583 + `EditUserModal`) | A | `admin/users`: danh sách thẻ, tạo, sửa tên/email, đặt lại mật khẩu, khóa/mở, đổi vai trò, gán nhóm | Làm đủ chức năng. Tự đổi email/mật khẩu của chính mình ⇒ đăng xuất ngay + thông báo (như `UserManagementScreen.tsx:159-199`). |
| 13 | Đăng nhập (`LoginScreen`) | public | `(auth)/login` | Email + mật khẩu, lỗi 401/403/429 tiếng Việt. |
| 14 | (mới) Tài khoản | mọi vai | `account` trong drawer: tên, email, vai trò, giao diện sáng/tối, đăng xuất | Mới, thay `UserDropdown` của web. |

Vai trò EDITOR đăng nhập được nhưng không có quyền CRM: hiện màn "Không có quyền" + nút Đăng xuất (như `CrmRoleGate` ở `crm/CrmLayout.tsx:57-61`).

---

## 2. Monorepo và package dùng chung

### 2.1 Cấu trúc đề xuất

```text
RealEstateManager/
├─ package.json                # private, "workspaces": ["packages/*","RealEstateAdminApp","RealEstateApp"]
├─ package-lock.json           # DUY NHẤT (xóa lock riêng của Admin và App)
├─ tsconfig.base.json          # strict, erasableSyntaxOnly, ES2023, moduleResolution bundler
├─ .oxlintrc.json              # oxlint dùng chung (Admin đã dùng oxlint)
├─ .npmrc                      # install-strategy=hoisted
├─ packages/
│  ├─ crm-core/                # @stnd/crm-core: TS thuần, KHÔNG build, trỏ thẳng vào src
│  └─ design-tokens/           # @stnd/design-tokens: sinh token từ index.css
├─ RealEstateAdminApp/         # giữ nguyên, thêm dependency "@stnd/crm-core": "*"
├─ RealEstateApp/              # Expo, thêm "@stnd/crm-core", "@stnd/design-tokens"
└─ RealEstateBackendApp/       # NGOÀI workspaces (giữ lock + Dockerfile riêng)
```

Backend để ngoài workspaces: tránh đổi cách build/deploy backend và tránh hoist dependency Nest lẫn vào app.

### 2.2 `@stnd/crm-core`: gồm gì

`package.json` dùng `exports` trỏ vào **mã nguồn `.ts`** (không bước build): Vite 8 và Metro đều biên dịch được nguồn của workspace (symlink/junction trên Windows, không cần quyền admin).

```jsonc
{
  "name": "@stnd/crm-core", "private": true, "type": "module", "sideEffects": false,
  "exports": { ".": "./src/index.ts", "./lib/*": "./src/lib/*.ts", "./forms/*": "./src/forms/*.ts",
               "./routes": "./src/routes.ts", "./account": "./src/account/index.ts", "./testing": "./src/testing/index.ts" },
  "peerDependencies": { "react": "^19.1.0", "@tanstack/react-query": "^5.101.0", "axios": "^1.18.0" }
}
```

`tsconfig.json` của package: `"lib": ["ES2023"]`, `"types": []` (**không có DOM**) để trình biên dịch chặn `window/document/localStorage/File` ngay trong package. Không `react-dom`, không `react-router`, không `import.meta.env`.

Bản đồ tách (chi tiết từng file ở Phụ lục A):

| Nhóm | Nguồn trong `crm/` | Vào `crm-core` | Ghi chú |
|---|---|---|---|
| Kiểu | `types/crm.ts`, `types/app.ts` (phần `CustomerFilters`, `CustomerListTab`), `src/types/pagination.ts`, `src/types/user.ts` | `src/types/*` | `ViewId/ToastInput/ActiveModal` của `types/app.ts` là kiểu UI web: ở lại web. |
| HTTP + mapper | `api/http/*.ts` (1.562 dòng), `api/types.ts`, `api/access.ts`, `api/httpCrmApi.ts` | `src/api/*` | Sửa `crmHttp.ts`, `careApi.ts` (mục 2.3). |
| React Query hooks | `api/hooks.ts` (541 dòng), `hooks/useDebouncedValue.ts` | `src/api/hooks.ts` | Thay `useAuthStore` bằng `useAuthUser` tiêm vào. Thêm `useCustomerListInfinite`, `useNotificationsInfinite` (mới, cho cuộn vô hạn). |
| Luật nghiệp vụ | `lib/{customerRules,dateTime,phone,text,projectRules,email,id,customerFilters,appointmentAdapters,customerAdapters,roles,staff,notifications}.ts`, phần thuần của `lib/contact.ts` (`toTelHref`, `toZaloHref`, `maskIdNumber`) | `src/lib/*` | `openTelLink/openZaloChat` dùng `window` ⇒ ở lại web. |
| Luật form | `screens/CreateCustomer/{customerFormRules,createCustomerForm}.ts`, `CreateAppointment/createAppointmentForm.ts`, `EditPersona/personaForm.ts`, `Settings/settingsForms.ts` (≈ 734 dòng) | `src/forms/*` | Đã thuần (không có DOM/router/toast). Kiểm lại từng file khi chuyển. |
| Đường dẫn | `routes.ts` (phần builder: `buildCrmPath`, `buildCreateAppointmentPath`, `parse*`) | `src/routes.ts` | `matchCrmPath` dùng `matchPath` của react-router ⇒ ở lại web. |
| Tài khoản | `src/api/users.api.ts`, `components/users/userFormSchemas.ts` | `src/account/*` | zod là peer tùy chọn. |
| Test fixtures | `crm/test/{fixtures,customerFactory}.ts` | `src/testing/*` | Dùng chung cho test web và mobile. |

**Không** vào package (ở lại web): `store/*` (reducer mock + router bridge), `api/{mockCrmApi,mockHooks,dashboard,exports,queries}.ts`, `data/*` (mock), `lib/{uiClasses,csv,importCustomers,nationalIdVault}.ts`, `lib/changeTracking.ts` (chỉ `crmReducer` và `PersonaCards.tsx` dùng: kiểm), `config/featureFlags.ts` (`import.meta.env`), `hooks/{useMediaQuery,useIsMobile,useScrollToTopOnPathChange,useContactActions}.ts`, `navigation.ts` (icon lucide: tách phần id-theo-vai-trò vào core nếu cần), toàn bộ `screens/**/*.tsx` và `components/**`.

### 2.3 Tiêm phụ thuộc (sửa tối thiểu, không đổi hành vi)

Một điểm cấu hình duy nhất, **fail-fast** nếu quên gọi:

```ts
// @stnd/crm-core/src/config.ts  (chữ ký, không phải code triển khai)
configureCrmCore({
  httpClient: AxiosInstance,          // web: apiAxios; mobile: axios riêng có interceptor Bearer + refresh
  useAuthUser: () => AuthUser | null, // web: () => useAuthStore(s => s.user); mobile: store của mobile
  randomUuid?: () => string,          // mobile: expo-crypto.randomUUID (Hermes không có crypto.randomUUID)
});
```

| Chỗ hiện tại | Sửa |
|---|---|
| `crmHttp.ts:8` `import apiAxios` và `careApi.ts:6` | Lấy `httpClient` từ config. `createUuid` (dòng 32-36) dùng `randomUuid` nếu có. |
| `hooks.ts:8` `useAuthStore` (dòng 89, 118) | Gọi `useAuthUser()` từ config. |
| `careApi.ts:80-88` `uploadCareLogAttachment(file: File)` | Đổi thành `postCareLogAttachment(customerId, form: unknown, signal)`. Web bọc: `FormData` + `File`; mobile bọc: `FormData` + `{uri, name, type}`. |
| Test dùng `vi.mock('../../../../api/axios')` (`crmHttp.test.ts:5`, `schedulingApi.test.ts:4`) | Chuyển cùng file vào package, thay mock bằng `configureCrmCore({ httpClient: fake })`. |

### 2.4 Sửa Admin web tối thiểu (không làm vỡ test)

| Bước | Việc | Rủi ro |
|---|---|---|
| W0 | Thêm `package.json` gốc + `npm install` (chưa di chuyển file). Chạy `npm test`, `tsc -b`, `vite build`, e2e: **kết quả phải y hệt trước**. | Thấp |
| W1 | `git mv` các file ở bảng 2.2 vào `packages/crm-core/src/`. Tại vị trí cũ để **tệp shim 1 dòng** `export * from '@stnd/crm-core/lib/phone'`. 81 file UI vẫn import `@crm/lib/phone` nên **không phải sửa import**. `crm/api/index.ts` vẫn là barrel (nhiều test dùng `vi.mock('@crm/api', importActual)`, ví dụ `AppointmentCards.test.tsx:14`). | Trung bình: `vi.mock` theo đường dẫn tương đối (2 file) phải sửa |
| W2 | Thêm `crm/bootstrap.ts` gọi `configureCrmCore({ httpClient: apiAxios, useAuthUser })`; import trong `main.tsx` và trong `src/test/setup.ts` (cho vitest). | Thấp |
| W3 | Test chuyển theo code (10 file `lib/*.test.ts`, `api/http/*.test.ts`, `api/hooks.test.tsx`...) chạy bằng vitest của package; tổng số test **không giảm** (so `vitest list` trước/sau; hiện ≈ 573 theo doc 07, 584 mục ở `vitest list`). | Thấp |
| W4 | `vite.config.ts`: thêm `resolve.dedupe: ['react','react-dom','@tanstack/react-query']`. `tsconfig.app.json`: không đổi (TS đi theo `exports`). | Thấp |
| W5 | **Docker/CI (devops-agent):** `docker-compose.yml` mục `frontend.build.context` đổi từ `./RealEstateAdminApp` thành `.` với `dockerfile: RealEstateAdminApp/Dockerfile`; Dockerfile `COPY` root `package*.json` + `packages/` + app rồi `npm ci -w RealEstateAdminApp`; thêm `.dockerignore`. **Đụng đường deploy production**, cần Oniichan duyệt (Q17). | Cao nếu làm ẩu |
| W6 | Dọn shim dần (tùy chọn, sau M9): codemod đổi import `@crm/...` sang `@stnd/crm-core/...`. | — |

Cổng chặn Admin: `npm test` (số test không giảm), `tsc -b`, `vite build` (kích thước bundle lệch < 2%), Playwright F1-F7 xanh, `npm ls react` chỉ một bản.

### 2.5 Rủi ro của monorepo và cách giảm

| Rủi ro | Mô tả | Giảm |
|---|---|---|
| R1 Hai bản React | Web 19.2.8 và Expo 54 yêu cầu 19.1.0. npm hoist một bản lên gốc, bản kia nằm riêng; `crm-core` import `react` sẽ lấy bản gốc ⇒ "Invalid hook call"/"Incompatible React versions". Hai bản `@types/react` cũng làm JSX hỏng kiểu. | **Ưu tiên:** ghim cả hai về `react 19.1.x` bằng `overrides` ở `package.json` gốc (Admin không dùng API riêng của 19.2: đã grep `useEffectEvent|<Activity|ViewTransition`, 0 kết quả). Đai an toàn: `resolve.dedupe` (Vite) và `resolveRequest` ghim `react`, `react-native`, `@tanstack/react-query` về bản của app trong `metro.config.js`. CI chạy `npm ls react @tanstack/react-query`. Q15. |
| R2 TypeScript 6.0 vs 5.9 | Package được cả hai trình biên dịch đọc. | Package chỉ dùng cú pháp TS 5.8+ tương thích; CI chạy `tsc -p packages/crm-core` bằng TS 5.9 (mẫu số chung thấp nhất). Cấm `enum`/tham số-thuộc-tính (cờ `erasableSyntaxOnly` đã bật ở Admin). |
| R3 Metro + workspaces | Expo SDK 52+ tự cấu hình `watchFolders`/`nodeModulesPaths` cho npm workspaces. | **Không** ghi đè `watchFolders`; chỉ thêm `resolveRequest` ghim như R1. Có P0 spike `expo export --platform android` để bắt lỗi resolve sớm; CI chạy lại. |
| R4 TanStack Query v5 hai bản | `QueryClientProvider` khác bản ⇒ hook không thấy client. | `peerDependencies` ở package, cùng range ở hai app, một bản hoist (đã là 5.101.4 ở web). |
| R5 NativeWind 4.2.3 + Reanimated 4 (Expo 54) | NativeWind cần `react-native-reanimated`; Reanimated 4 cần `react-native-worklets`. Repo hiện có `reanimated` nằm trong `node_modules` của app (gián tiếp), chưa có `react-native-svg`, `expo-secure-store`. | P0 spike chạy 1 màn có `className` + animation; `npx expo install --check` ở thư mục app. |
| R6 Lock file | Hai `package-lock.json` hiện có bị thay bằng một. | Làm trên nhánh riêng; so sánh `npm ls` trước/sau; devops-agent cập nhật Dockerfile (W5). |
| R7 Windows | Đường dẫn dài, junction. | Đường dẫn gốc ngắn (`D:\Jobs\RealEstateManager`); bật `LongPathsEnabled`; Linux CI bắt lỗi khác biệt hoa/thường tên file. |
| R8 Hermes thiếu API | Không có `crypto.randomUUID`; `Intl.DateTimeFormat` với `timeZone` + `formatToParts` (`dateTime.ts:21,47`) và `toLocaleString('vi-VN')` (`customerRules.ts:272-273`) cần kiểm trên máy thật. | `randomUuid` tiêm vào (2.3). P0 spike chạy bộ test `dateTime.test.ts`, `customerRules.test.ts` trên thiết bị. Phương án dự phòng: VN không có giờ mùa hè (UTC+7 cố định) nên thay `Intl` bằng phép cộng 7 giờ trong `dateTime.ts`, test hiện có làm lưới an toàn. |

### 2.6 Token màu/chữ từ Tailwind 4 sang NativeWind 4 (Tailwind 3.3)

Nguồn thật là `@theme` trong `RealEstateAdminApp/src/index.css:9-167`. Không sửa CSS của web; `packages/design-tokens` có script `extract-theme.mjs` đọc khối `@theme` và sinh `tokens.generated.cjs`; `RealEstateApp/tailwind.config.js` import file này. Test `tokens.test.mjs` (chạy ở CI) so sánh sinh-lại với file đã commit để chặn lệch.

| Token web | Sang mobile (`tailwind.config.js` → `theme.extend`) | Chú ý |
|---|---|---|
| `--color-brand-*`, `gray-*` (+`gray-dark #1a2231`), `success`, `error`, `warning`, `blue-light`, `orange`, `theme-pink/purple-500` | `colors` | Thay bộ màu cũ của app (`primary #2563EB`, `secondary #1A237E`: `tailwind.config.js:7-10`). `orange` ghi đè mặc định; `black = #101828`. |
| `text-theme-xs` 12/18, `theme-sm` 14/20, `title-sm` 30/38, … (`index.css:23-38`) | `fontSize: { 'theme-xs': ['12px', {lineHeight:'18px'}], ... }` | `theme-xl`, `title-md..2xl` web không dùng: bỏ. |
| Phông Outfit | `@expo-google-fonts/outfit` 400/500/600/700; `fontFamily` chia theo độ đậm | RN không tự tạo độ đậm cho phông tùy biến ⇒ **bắt buộc** component `<Text>` riêng ánh xạ `font-medium/semibold/bold` sang đúng họ phông (`Outfit_500Medium`...). Bỏ `@expo-google-fonts/inter|poppins`. |
| `dark:` (lớp `.dark` ở `<html>`, **mặc định tối**: `ThemeContext.tsx:18-24`) | `darkMode: 'class'` + `colorScheme.set('dark'|'light')` của NativeWind | Mặc định tối như web, công tắc ở màn Tài khoản (Q4). |
| `shadow-theme-*`, `backdrop-blur`, `animate-ping`, `focus:ring-*` | Không tương đương | Bóng: `elevation`/`shadow*` qua component `Surface`; ping/blur: Reanimated hoặc bỏ; focus: đổi màu viền. |
| `lib/uiClasses.ts` (230 dòng chuỗi lớp web) | **Không dùng lại** | Chứa lớp DOM (`hover:`, `focus:outline-none`, `transition`). Mobile có `ui/classes.ts` riêng, so khớp bằng review ảnh chụp. |
| Bảng màu mặc định Tailwind 4 (red/emerald/amber/blue/indigo/purple, oklch) | Bảng mặc định Tailwind 3 (hex) | Lệch màu rất nhỏ; module mới dùng token ngữ nghĩa nên chấp nhận. |
| Icon `lucide-react` (96 tên, 79 file trong `crm/`) | `lucide-react-native` (+`react-native-svg`) | Cùng tên icon ⇒ port gần như cơ học. |

---

## 3. Kiến trúc app

### 3.1 Cây route (Expo Router 6)

Đường dẫn bên dưới **trùng URL của web** (`crm/routes.ts:21-37`) và `deepLink` backend (`/crm/customers/:id`, `/crm/appointments/...`: `lib/notifications.ts:28-36`). Nhóm `(...)` không nằm trong URL.

```text
RealEstateApp/app/
├─ _layout.tsx                      # Providers: Fonts, QueryClient, theme, AuthBootstrap, Toast host; giữ splash đến khi đọc xong SecureStore
├─ (auth)/login.tsx                 # Stack.Protected guard = !isAuthenticated
└─ (app)/                           # Stack.Protected guard = isAuthenticated
   ├─ _layout.tsx                   # CrmRoleGate (EDITOR => "Không có quyền") + tải danh mục 1 lần (skeleton/lỗi + thử lại)
   ├─ (drawer)/_layout.tsx          # Drawer: thẻ user, Dự án*, Cài đặt*, Tài khoản, Đăng xuất  (* chỉ ADMIN)
   │  └─ crm/(tabs)/_layout.tsx     # Tabs: today · customers · appointments (+badge, +chuông ở header)
   │     ├─ today.tsx               #  /crm/today
   │     ├─ customers/index.tsx     #  /crm/customers
   │     └─ appointments/index.tsx  #  /crm/appointments
   ├─ crm/customers/new.tsx                       # /crm/customers/new
   ├─ crm/customers/[customerId]/index.tsx        # /crm/customers/:id
   ├─ crm/customers/[customerId]/persona.tsx      # ?group=REAL_ESTATE thay cho /investment
   ├─ crm/appointments/new.tsx                    # ?customerId=&projectId=
   ├─ notifications.tsx                           # /notifications
   ├─ crm/projects.tsx   (ADMIN)                  # /crm/projects
   ├─ crm/settings/{index,users,teams,reminders}.tsx (ADMIN)
   └─ account.tsx
```

`Stack.Protected` (guard) thay cho redirect thủ công; khi `clearAuth()` thì tự về đăng nhập. Hai thư mục `crm/(tabs)/customers` và `crm/customers` cùng đoạn URL: P0 spike phải xác minh Expo Router không báo trùng; nếu có thì đặt chi tiết dưới `crm/customer/[id]` kèm bảng chuyển đường dẫn trong `resolveNotificationPath`.

Bottom nav chỉ **3 tab** (giống web với vai STAFF; MANAGER/ADMIN mất tab Báo cáo vì ngoài M9). Chuông + số chưa đọc (`useUnreadNotificationCount`, làm mới 60s khi app ở foreground) nằm ở header chung. Chặn theo vai trò dùng `canViewSettings`, `canViewProjectCatalog` có sẵn trong `access.ts`.

### 3.2 Lớp API và auth

```mermaid
sequenceDiagram
  autonumber
  participant UI as Màn hình / React Query
  participant AX as axios (Bearer + X-Client-Type: mobile + X-Request-ID)
  participant SS as expo-secure-store
  participant BE as Backend /api/v1
  UI->>AX: request
  AX->>BE: Authorization: Bearer <access (RAM)>
  BE-->>AX: 401
  AX->>AX: refreshPromise ||= refresh()  (một-lần-bay, mọi request chờ chung)
  AX->>SS: đọc refreshToken
  AX->>BE: POST /auth/refresh { refreshToken } + X-Client-Type: mobile
  BE-->>AX: { accessToken, refreshToken mới }
  AX->>SS: GHI refreshToken mới (await) TRƯỚC KHI dùng
  AX->>BE: thử lại request gốc 1 lần
  Note over AX,BE: refresh lỗi 401 => xóa SecureStore, queryClient.clear(), về /login kèm thông báo
```

| Chủ đề | Thiết kế |
|---|---|
| Client | 1 instance axios riêng của mobile (`src/lib/http.ts`), `baseURL = EXPO_PUBLIC_API_URL`, timeout 20s, header cố định `X-Client-Type: mobile`, `X-Request-ID` mỗi request (UUID từ `expo-crypto`). Tiêm vào `configureCrmCore`. Không `withCredentials`. |
| Token | Access token chỉ trong RAM (zustand `auth.store`, cùng hình dạng `{accessToken, user, isInitialized}` với web). Refresh token trong `expo-secure-store`, `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Không dùng AsyncStorage cho token. |
| Khởi động | Splash giữ đến khi: đọc SecureStore → có token thì `POST /auth/refresh` → `GET /auth/me` (lấy `role`, `teamId`, `managedTeamIds`) → vào app; không có/lỗi → login. |
| 401 | Bắt chước `crm`/`api/axios.ts:55-110` nhưng thay cờ `isRefreshing` + `setTimeout(200)` bằng **một promise dùng chung**. Chỉ thử lại 1 lần; endpoint `/auth/login`, `/auth/refresh` không retry. |
| Xoay token | Backend có phát hiện tái dùng (reuse detection, `auth.service.ts:227-231`): token cũ dùng lại ⇒ thu hồi cả họ. Vì vậy ghi token mới **trước** khi dùng và không bao giờ gửi hai refresh song song. Trường hợp app bị kill giữa lúc phản hồi về mà chưa kịp ghi ⇒ người dùng bị đăng xuất lần sau (chấp nhận; có thể giảm bằng thời gian ân hạn phía backend, Q8). |
| Foreground | Khi app về foreground nếu access token còn < 60s (đọc `exp`) thì làm mới sớm. |
| Idempotency | Dùng nguyên `crmHttp` (`X-Idempotency-Key` theo dấu vân nội dung, `crmHttp.ts:55-100`): bấm đúp hoặc thử lại sau mất mạng không tạo trùng (khóa sống 5 phút, bộ nhớ). Không có hàng đợi ghi offline. |
| Lỗi | `crmErrors.ts` (đã tiếng Việt) dùng nguyên: 403/404/409 `VERSION_CONFLICT`/429. 404 không lộ tồn tại (04 mục 4.3). |
| React Query | `QueryClient` riêng; `focusManager` nối `AppState`, `onlineManager` nối `@react-native-community/netinfo`; `retryTransient` đã có (chỉ thử lại lỗi mạng/5xx). Mất mạng ⇒ banner "Không có kết nối", nút ghi bị khóa. |

### 3.3 Cache và offline: mức tối thiểu

| Dữ liệu | Lưu ở đâu | Lý do |
|---|---|---|
| Danh mục không nhạy cảm (`statuses`, `lead-sources`, `areas`, `projects`, `tags`, `persona-fields`, `contact-results`) | Persist AsyncStorage (`@tanstack/react-query-persist-client`, **danh sách khóa cho phép**, `maxAge` 24h) | Khởi động nhanh; không có PII. |
| `assignable-users`, `teams`, `settings` | Chỉ RAM | Có tên nhân viên. |
| Khách, nhật ký, lịch hẹn, việc hôm nay, thông báo, chân dung | **Chỉ RAM** (`gcTime` 5 phút) | PII (Nghị định 13). Đóng app là mất. |
| Theme, chế độ xem | AsyncStorage | Không nhạy cảm. Không lưu `q` (chuỗi tìm kiếm có thể là SĐT). |
| Hàng đợi ghi offline | **Không làm** | Phức tạp (xung đột `version`, idempotency hết hạn 5 phút). Q12. |

Đăng xuất, đổi tài khoản, refresh thất bại ⇒ `queryClient.clear()` + xóa bản persist + xóa SecureStore (web đã làm: `auth.store.ts:50-60`).

### 3.4 State và form

| Loại | Công cụ |
|---|---|
| Dữ liệu máy chủ | React Query qua hook của `crm-core` (đúng "quy tắc thép"; không `useEffect` gọi API) |
| Toàn cục (UI) | Zustand: `auth.store` (token RAM, user), `ui.store` (bộ lọc danh sách khách trừ `q`, chế độ sáng/tối) |
| Cục bộ | `useState`/`useReducer` |
| Form CRM | `useState` + luật thuần từ `@stnd/crm-core/forms/*` (đúng mẫu hiện có). Thanh hành động dính đáy + `KeyboardAvoidingView`; không mất dữ liệu đã nhập khi lỗi 409/validate. |
| Form Đăng nhập, tài khoản | react-hook-form + zod (như web), schema lấy từ `@stnd/crm-core/account` |
| Điều hướng/toast/modal | Tạo `useCrmActions` bản mobile (`navigate`, `goBack`, `showToast`, `openQuickNote`...) cùng chữ ký `CrmActions` (`crm/store/crmActions.ts:26-59`) nhưng cài bằng `expo-router` + toast RN. Nhờ đó các hook màn hình port từ web ít phải đổi. Giai đoạn sau có thể rút hook thuần (form khách/lịch) vào package sau một cổng `CrmUiPort` nếu thấy trùng lặp. |

### 3.5 Danh sách dài

| Màn | Cách làm |
|---|---|
| Khách hàng | `useCustomerListInfinite` (mới, trong core; `page`/`limit=20`, `useInfiniteQuery`) + `FlatList`; thẻ `React.memo`, `keyExtractor=id`, khử trùng theo `id` khi gộp trang (phân trang theo offset có thể trùng khi dữ liệu đổi), `onEndReached`, `RefreshControl`, skeleton khi tải. Tab nhóm dùng `useListCounts`. Debounce tìm kiếm 400ms (`useDebouncedValue`); từ khóa toàn số < 6 chữ số không gọi API (luật hiện **chỉ có ở backend**, doc 04 mục 10.2; không thấy ở `crm/lib` hay `api/hooks.ts`, nên thêm hàm kiểm vào `crm-core` để cả web lẫn app dùng). |
| Việc hôm nay | `useDailyTasks` một lần (không `group`), `SectionList` theo nhóm. |
| Lịch hẹn | Dải 7 ngày + `useAppointments` theo khoảng ngày; không phân trang. |
| Thông báo | `useNotificationsInfinite` (mới) + `FlatList`. |
| Người dùng (admin) | `useQuery` theo trang như web hoặc infinite; ≤ 100 người dùng (D1) nên một trang `limit=100` cũng đủ. |
| Chọn thêm | `@shopify/flash-list` chỉ khi đo thấy giật trên máy yếu; mặc định `FlatList` (ít rủi ro hơn với Expo 54 + kiến trúc mới). |

### 3.6 Ảnh đính kèm (nhật ký chăm sóc)

Backend: jpeg/png/webp, ≤ 5 MB, tối đa 5 ảnh/ghi chú, loại EXIF/GPS phía server, URL ký 15 phút (`careApi.ts:70-88`, doc 04 mục 7.4). Cờ `FEATURE_CRM_ATTACHMENTS` tắt ⇒ API 404; app đọc cờ qua `EXPO_PUBLIC_FEATURE_CRM_ATTACHMENTS` (như `VITE_FEATURE_CRM_ATTACHMENTS`).

| Bước | Thiết kế |
|---|---|
| Chọn | `expo-image-picker`: thư viện (`allowsMultipleSelection`, `selectionLimit = 5 - đã chọn`) hoặc camera; `exif: false`. |
| Nén | `expo-image-manipulator`: cạnh dài ≤ 2048px, JPEG quality ~0.8, đích < 5 MB (ảnh điện thoại 8-12 MB sẽ bị 413 nếu gửi nguyên). HEIC của iOS đổi sang JPEG. Kiểm `ATTACHMENT_MAX_BYTES` sau khi nén. |
| Tải lên | Mỗi ảnh tải ngay (như `useAttachedPhotos.ts`): `FormData` `{ uri, name, type }` qua `postCareLogAttachment`; tiến độ bằng `onUploadProgress`; hủy bằng `AbortSignal`; giữ `attachmentId` để gắn khi lưu nhật ký. |
| Hiển thị | `expo-image` với `cachePolicy="memory"` (**không** cache đĩa: ảnh khách là PII và URL ký đổi mỗi lần tải). Làm mới nhật ký khi màn lấy lại focus để URL chưa hết hạn. |
| Phóng to | Modal toàn màn có vuốt/chụm (react-native-gesture-handler), thay `LightboxModal`. |

### 3.7 Gọi / Zalo / Ghi chú nhanh

| Tác vụ | Cách làm |
|---|---|
| Gọi | `createPhoneView(id,'CALL')` ⇒ `Linking.openURL(toTelHref(phone))`. Lỗi 404/429 hiện toast tiếng Việt, không mở trình gọi. |
| Zalo | `createPhoneView(id,'VIEW')` ⇒ `Linking.openURL(toZaloHref(phone))` (https://zalo.me/…, mở app Zalo nếu đã cài, không cần `canOpenURL`/`LSApplicationQueriesSchemes`). |
| Sao chép SĐT | `createPhoneView(id,'COPY')` ⇒ `expo-clipboard` (Q5). |
| Ghi chú nhanh | Bottom sheet (thay `QuickNoteModal`), cùng form nhật ký, có nút thêm ảnh. |
| Bottom sheet | Mặc định component dựng trên `Modal` + `Animated` của RN (không thêm thư viện). Dùng `@gorhom/bottom-sheet` chỉ khi cần kéo; nó phụ thuộc Reanimated 4/gesture-handler, cần kiểm tương thích ở P0. |

---

## 4. Quyền và bảo mật trên mobile

Backend là nguồn sự thật (ma trận 04 mục 4.2, `CrmActor`/`CustomerScope`). App chỉ **ẩn nút** theo quyền: dùng `permissions` trong `CustomerDetail` (`canEdit`, `canManageCareTeam`, `canChangePrimary`, `canDelete`, `canRevealNationalId`, `canReviewJoinRequests`: `api/types.ts:92-104`) và `access.ts`; gặp 403/404 vẫn hiện thông báo rõ ràng.

| Dữ liệu / mối đe dọa | Quy tắc mobile | Cách làm |
|---|---|---|
| SĐT | Danh sách/chi tiết chỉ có `phoneMasked`. Số đầy đủ chỉ qua `phone-views` (audit, throttle 60/phút) cho **mỗi lần** bấm Hiện/Gọi/Zalo/Sao chép. | Giá trị hiện giữ trong state của chính component (`useRevealedValue` bản mobile, gắn `customerId`), **tự ẩn sau 30 giây và khi app xuống nền** (`AppState`). Không đưa vào React Query cache, không persist. |
| CCCD | `national-id-views` (10 lần/phút, `no-store`); không sao chép; tự ẩn như SĐT. | Chỉ hiện khi `canRevealNationalId`. |
| Chụp màn hình | Khi đang hiện SĐT/CCCD đầy đủ: `expo-screen-capture` `usePreventScreenCapture()`. Android chặn hẳn; iOS hạn chế (ghi/phản chiếu màn hình), **cần thử trên máy thật**. Làm mờ màn trong app switcher. | Phạm vi bật (chỉ màn đang lộ PII hay toàn app): Q5. |
| Log | Không `console.log` (quy định dự án): `logger` mỏng, chỉ bật ở dev; lỗi axios chỉ ghi `statusCode/errorCode/requestId`, **không** ghi body/URL có query. | ESLint/oxlint cấm `console`. Không công cụ lỗi bên thứ ba ở M9 (nếu thêm Sentry phải bật scrub PII: Q). |
| Token | Refresh token chỉ SecureStore; access token RAM; không đặt token vào URL/log. | `android.allowBackup=false` (app.json) để Keystore/AsyncStorage không vào bản sao lưu đám mây; iOS `…THIS_DEVICE_ONLY`. |
| Mạng | Production chỉ HTTPS. Android cho phép HTTP chỉ ở profile dev (`expo-build-properties`, `usesCleartextTraffic`). Không ghim chứng chỉ ở M9 (cloudflared đổi chứng chỉ). | `EXPO_PUBLIC_API_URL` theo profile: emulator `http://10.0.2.2:3000/api/v1`, máy thật dev dùng IP LAN, production `https://<domain>/api/v1`. CORS không áp dụng cho app native. |
| Đăng xuất do đổi thông tin | Admin tự đổi email/mật khẩu của mình, hoặc bị đổi/khóa/đổi vai trò ⇒ refresh trả 401 ⇒ về login kèm lý do. | Giống `UserManagementScreen.tsx:159-199` (toast 6s + `logout()` + `clearAuth()`), chặn submit đúp. Với người bị admin đổi mật khẩu: lần gọi tiếp theo bị 401 rồi đăng xuất (backend đã thu hồi refresh token). |
| Deep link độc | Mở route từ thông báo qua `resolveNotificationPath` (chỉ nhận đường dẫn `/crm/...`, chặn `https://evil...`). | Dùng lại hàm + test có sẵn. |
| Chống dò số | Backend chỉ nhận tìm SĐT ≥ 6 chữ số, `phone-lookups` 30/phút. | App chặn sớm từ khóa số ngắn (hàm mới ở core), vẫn hiện thông báo 400/429 từ backend. |
| Đăng nhập | Throttle 5 lần/phút/IP (`auth-throttle.config.ts`); mạng di động dùng chung IP (CGNAT) có thể bị chặn oan. | Hiện thông báo 429 rõ ràng; theo dõi sau thử nghiệm (R9). |
| Khóa ứng dụng (PIN/sinh trắc) | Chưa quyết định. | Q6. |
| Phát hiện root/jailbreak | Ngoài M9. | — |

---

## 5. Test, môi trường dev trên Windows, CI

### 5.1 Chiến lược test

| Tầng | Công cụ | Nội dung | Ghi chú |
|---|---|---|---|
| Unit package | `vitest` (jsdom cho test hook, cùng cấu hình web) trong `packages/crm-core` | Toàn bộ test `lib/`, `api/http/` (mapper, `crmHttp`, `crmErrors`), `hooks`, `forms`, `access.ts`; thêm test cho `useCustomerListInfinite`, `configureCrmCore` (fail-fast) | Số test cũ chuyển theo, không giảm (W3). |
| Test thuần quyền | `vitest` | Bảng `canAccessView × 3 vai trò` (ADMIN/MANAGER/STAFF + EDITOR bị chặn), `canViewSettings`, `canViewProjectCatalog` | Thay cho "E2E ma trận quyền ở UI". |
| Component RN | `jest-expo` + `@testing-library/react-native` | `Text` ánh xạ phông, `CustomerCard`, `BottomSheet`, form khách, reveal SĐT (tự ẩn 30s/background), upload ảnh (mock picker) | Truy vấn theo role/text, không theo lớp CSS (NativeWind không tính style trong jest). Hai bộ chạy riêng: vitest (web, package) và jest (mobile). |
| Token | `node:test` | `design-tokens` sinh lại = file đã commit | Chặn lệch web/mobile. |
| Auth RN | `jest` | Single-flight refresh, ghi token trước khi dùng, 401 xóa SecureStore + cache, xoay token | Mô phỏng SecureStore bằng mock. |
| E2E | **Maestro** (YAML) trên Android emulator | Khói: đăng nhập → danh sách → chi tiết → Hiện SĐT → ghi nhật ký → đăng xuất, cho 3 tài khoản ADMIN/MANAGER/STAFF (kiểm menu hiển thị theo vai trò) | Backend + dữ liệu mồi dùng lại bộ máy `RealEstateAdminApp/e2e/` (backend cổng 3100, Mongo/Redis/MinIO tạm; mật khẩu seed `Test@12345678`); emulator gọi `10.0.2.2:3100`. iOS: chạy tay khi QA. |
| Ma trận quyền sâu | Test backend hiện có (E2E 4.2 ở M2/M3) | Không nhân bản ở mobile | Mobile chỉ kiểm "hiển thị đúng theo quyền" và xử lý 403/404. |
| Kiểm tay | Danh sách kiểm có ảnh chụp | So khớp token/phông/khoảng cách với web `<md`; tối/sáng | Không có công cụ so ảnh tự động ở M9. |

### 5.2 Chạy trên máy dev Windows

| Việc | Cách |
|---|---|
| Android | Android Studio emulator, hoặc máy thật qua USB/LAN. Metro: `npm run start -w RealEstateApp` từ gốc. |
| iOS | **Không build được trên Windows.** Dùng EAS Build (đám mây) + TestFlight; cần tài khoản Apple Developer và Expo (Q1). |
| Expo Go hay dev build | Mọi thư viện của M9 (`secure-store`, `image-picker`, `screen-capture`, `clipboard`, `netinfo`, `datetimepicker`, `reanimated`, `svg`) chạy được trong Expo Go. Dự án ở SDK 54; Expo Go trên cửa hàng thường chỉ hỗ trợ SDK mới nhất ⇒ **P0 phải kiểm**: nếu Expo Go không còn mở được SDK 54 thì dùng **dev build** (`expo-dev-client`, build bằng EAS hoặc Android local). Dù thế nào, QA (P8) chạy trên bản EAS `preview`. Push (M7) bắt buộc dev build. |
| Biến môi trường | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_FEATURE_CRM_ATTACHMENTS` trong `eas.json`/`.env` (không commit `.env`, đã nằm trong `.gitignore`). |

### 5.3 CI (hiện repo chưa có CI: không có `.github/`)

| Job | Lệnh |
|---|---|
| Cài đặt | `npm ci` ở gốc |
| Lint | `oxlint` dùng `.oxlintrc.json` chung |
| Typecheck | `tsc -p packages/crm-core`; `tsc -b` (Admin); `tsc` (App) |
| Test | `vitest` (package, Admin); `jest` (App); test token |
| Build | `vite build`; `expo export --platform android` (bắt lỗi Metro resolve) |
| Kiểm phiên bản | `npm ls react @tanstack/react-query` chỉ một bản; `npx expo install --check` |
| Thủ công | EAS Build `preview` (Android + iOS), Maestro khói |

Chạy trên Ubuntu để lộ lỗi khác biệt hoa/thường tên file mà Windows che. Nơi đặt CI: Q14.

---

## 6. Thay đổi backend bắt buộc (D6) và tùy chọn

| # | Endpoint | Thay đổi | Bắt buộc? |
|---|---|---|---|
| B1 | `POST /auth/login` (`auth.controller.ts:43-62`) | Có `X-Client-Type: mobile` ⇒ trả thêm `refreshToken` trong body, **không** `Set-Cookie`. Web giữ nguyên. | Có |
| B2 | `POST /auth/refresh` (`auth.controller.ts:65-80`) | Có `X-Client-Type: mobile` ⇒ đọc `refreshToken` từ body (DTO mới, `forbidNonWhitelisted` đang bật), trả `{ accessToken, refreshToken }`, không cookie. Thiếu token ⇒ 401 như cũ. | Có |
| B3 | `POST /auth/logout` (`auth.controller.ts:82-95`) | Mobile gửi `{ refreshToken }` trong body để thu hồi. Route cần access token hợp lệ (`@AnyRole`): app vẫn xóa token cục bộ dù gọi lỗi. | Có |
| B4 | Test + tài liệu | `auth.controller.spec.ts`, `auth.service.spec.ts`; cập nhật doc 05 mục 2.1 (bỏ nhãn "[Giả định D6]") và Swagger. Kiểm chéo: web **không** nhận `refreshToken` trong body (không lộ ra JS). | Có |
| B5 | Thời gian ân hạn xoay token (ví dụ 30s chấp nhận lại token vừa bị xoay) | Giảm đăng xuất oan khi mất phản hồi mạng di động | Tùy chọn (Q8) |
| B6 | `refresh_tokens.clientType`/`deviceLabel` (thêm field, tương thích ngược) | Hiển thị "thiết bị" và thu hồi theo thiết bị | Tùy chọn (Q8) |
| B7 | `POST /users/:id/session-revocations` (thu hồi mọi phiên không cần đổi mật khẩu) | Hiện chỉ thu hồi khi đổi email/mật khẩu | Tùy chọn (Q8) |

Không cần thay đổi: 116 endpoint CRM, `X-Client-Type` ở CRM (đã ghi `createdVia: MOBILE`), CORS (app native không gửi `Origin`).

---

## 7. Rủi ro tổng hợp

| # | Rủi ro | Mức | Giảm |
|---|---|---|---|
| R1 | Hai bản React / `@types/react` | Cao | Mục 2.5 (ghim bản + dedupe + CI) |
| R2 | TS 6.0 và 5.9 cùng đọc package | TB | Cú pháp tối thiểu, CI TS 5.9 |
| R3 | Metro không resolve workspace | TB | Spike P0 `expo export`; không ghi đè `watchFolders` |
| R4 | Docker/compose của Admin hỏng khi chuyển workspace | Cao | W5 do devops-agent, thử `docker compose build frontend` trước khi merge, Oniichan duyệt |
| R5 | NativeWind 4.2.3 + Reanimated 4 + Expo 54 lệch phiên bản | TB | P0 spike; `expo install --check` |
| R6 | Hermes thiếu API (`Intl` múi giờ, `toLocaleString('vi-VN')`, `crypto.randomUUID`) | TB | Spike thiết bị + phương án UTC+7 cố định (R8 ở 2.5) |
| R7 | Mất refresh token do xoay + mất mạng ⇒ đăng xuất oan | TB | Ghi token trước khi dùng, single-flight; B5 |
| R8 | Lộ PII qua ảnh chụp/clipboard/bản sao lưu/log | Cao | Mục 4 (không persist PII, tự ẩn, screen-capture, `allowBackup=false`, không log) |
| R9 | Throttle đăng nhập 5/phút/IP chặn oan người dùng chung IP di động | Thấp-TB | Thông báo rõ; theo dõi; chỉnh backend nếu cần |
| R10 | Chi phí UI bị đánh giá thấp (F2) | Cao | Chia pha theo màn (mục 9), P0 đo thời gian port thật của 1 màn |
| R11 | Expo Go không mở được SDK 54 | Thấp | Dev build (5.2) |
| R12 | Cửa hàng ứng dụng: ứng dụng dữ liệu cá nhân cần chính sách riêng tư, khai báo thu thập dữ liệu | TB | Q9 |
| R13 | Lệch hiển thị so với web (shadow, blur, ring, màu mặc định Tailwind 4 oklch) | Thấp | Chấp nhận có chủ ý; checklist ảnh chụp |
| R14 | Trùng đoạn `customers` ở hai nhóm route Expo | Thấp | Spike P0; có phương án đổi đường dẫn |

---

## 8. Câu hỏi mở cho Oniichan

| # | Câu hỏi | Mặc định nếu chưa trả lời |
|---|---|---|
| Q1 | Ai chuẩn bị tài khoản Apple Developer, Google Play, Expo/EAS? Bundle id/package name (`app.json` hiện chưa có) là gì? | Chặn P8 (TestFlight), không chặn dev |
| Q2 | Cài đặt trên mobile: có cần CRUD danh mục (tình trạng/nguồn/khu vực), nhóm, dự án không, hay chỉ xem + quản trị tài khoản? | Chỉ **người dùng + nhóm + nhắc việc**; danh mục và dự án chỉ xem |
| Q3 | Có cần chọn nhiều khách để đổi tình trạng/phân người/gắn thẻ hàng loạt trên mobile không? | Không (để sau M9) |
| Q4 | Giao diện mặc định tối như web, hay theo hệ thống? | Tối + công tắc ở Tài khoản |
| Q5 | Chặn chụp màn hình: chỉ khi đang hiện SĐT/CCCD, hay toàn app? Có cho "Sao chép SĐT" (qua `phone-views COPY`, nội dung vào clipboard của máy) không? | Chỉ khi hiện PII; cho sao chép |
| Q6 | Có yêu cầu khóa ứng dụng bằng sinh trắc/PIN không? | Không |
| Q7 | Chỉ điện thoại dọc ở M9 (đặt `supportsTablet:false`, hiện đang `true`)? | Có |
| Q8 | Duyệt thay đổi backend B1-B4; có làm thêm B5 (ân hạn xoay token), B6 (thiết bị), B7 (thu hồi phiên không đổi mật khẩu)? | B1-B4 bắt buộc; B5 nên làm; B6-B7 để sau |
| Q9 | Ai viết chính sách riêng tư + khai báo thu thập dữ liệu cho cửa hàng (ứng dụng có dữ liệu cá nhân khách hàng)? | Chặn P8 |
| Q10 | Tab Báo cáo: ẩn hẳn hay hiện "Sắp ra mắt"? | Ẩn hẳn |
| Q11 | Có cần chính sách phiên bản tối thiểu (buộc cập nhật)? Nếu có cần header `X-App-Version` + endpoint kiểm. | Chưa |
| Q12 | Xác nhận chỉ online, không lưu khách xuống máy, không hàng đợi ghi offline. | Xác nhận |
| Q13 | Số thông báo chưa đọc làm mới 60s khi app ở foreground, chưa có badge icon/push cho đến M7: chấp nhận? | Chấp nhận |
| Q14 | CI đặt ở đâu (GitHub Actions hay nơi khác)? Repo hiện không có file CI. | GitHub Actions |
| Q15 | Đồng ý ghim web về `react 19.1.x` (đang 19.2.8) để một bản React duy nhất? Hay giữ 19.2 và chỉ dùng dedupe? | Ghim 19.1.x |
| Q16 | Tên scope package `@stnd/*` có ổn không? | Ổn |
| Q17 | Duyệt sửa `docker-compose.yml` + `RealEstateAdminApp/Dockerfile` (đổi build context về gốc repo) trên đường deploy production? | Cần duyệt riêng, làm sau khi W0-W4 xanh |

---

## 9. Thứ tự ghép pha (gợi ý cho pm-agent)

| Pha | Nội dung | Agent | Phụ thuộc | Cổng xong |
|---|---|---|---|---|
| **P0 Spike (go/no-go)** | Workspace gốc (chưa di chuyển file); Expo SDK 54 + NativeWind + Outfit + `lucide-react-native` + `reanimated`; 1 màn gọi API thật qua `crm-core` tối thiểu; kiểm Metro resolve, hai bản React, Hermes (`Intl`, `randomUUID`, `toLocaleString`), Expo Go/dev build, trùng route `customers`, `expo export` | coder-frontend, devops | — | Báo cáo spike; quyết định Q15, R5, R6 |
| **P1 Backend D6** (song song P0) | B1-B4 (+B5 nếu duyệt) | coder-backend → qa | — | Test auth mobile + web đều xanh |
| **P2 Tách `crm-core`** | W0-W4 (bảng 2.4), `configureCrmCore`, `design-tokens` + test lệch | coder-frontend → qa | P0 | Admin: test không giảm, `tsc -b`, `vite build`, e2e F1-F7 xanh |
| **P2b Docker/CI** | W5 + CI mục 5.3 | devops | P2 | `docker compose build frontend` chạy được; CI xanh |
| **P3 Nền app** | Provider, auth + SecureStore + refresh, theme/Text/UI kit (Button, Chip, Card, Input, Skeleton, BottomSheet, Toast), khung drawer/tab, CrmRoleGate, tải danh mục, banner offline | coder-frontend → qa | P1, P2 | Đăng nhập thật 3 vai trò, đăng xuất xóa cache; jest auth xanh |
| **P4 Đọc: Việc hôm nay + Khách hàng** | Danh sách vô hạn, lọc, chi tiết (chỉ đọc), Hiện SĐT/CCCD, Gọi/Zalo, chuông + thông báo | coder-frontend → qa | P3 | Maestro khói 3 vai trò |
| **P5 Ghi: khách + chăm sóc** | Tạo/sửa khách (trùng SĐT), đổi tình trạng, tiêu chí, chân dung (gộp investment), nhóm chăm sóc + đề nghị tham gia, nhật ký + ảnh + ghi chú nhanh | coder-frontend → qa | P4 | Idempotency, 409 `VERSION_CONFLICT`, ảnh ≤ 5 MB trên máy thật |
| **P6 Lịch hẹn** | Dải 7 ngày, tạo/dời/xong/hủy/mở lại/xóa, từ chi tiết khách mang khách sang | coder-frontend → qa | P4 | Khớp web; nhắc việc xuất hiện ở thông báo |
| **P7 Quản trị** | Tài khoản (tạo, sửa, đặt lại mật khẩu, khóa, vai trò, nhóm), Nhóm, Nhắc việc, Dự án xem | coder-frontend → qa | P3 | Tự đổi email/mật khẩu ⇒ đăng xuất; chỉ ADMIN thấy |
| **P8 Hardening + phát hành** | Rà bảo mật mục 4 (screen-capture, auto-hide, log, backup), QA ma trận hiển thị, EAS preview, TestFlight + Android internal | qa, devops | P4-P7, Q1, Q9 | Quality gates (doc 04 mục 10.2 phần FE) |

P5, P6, P7 độc lập sau P4 nên có thể giao song song cho nhiều agent. **Điểm rẽ:** nếu P0 cho thấy R1/R5 không giải được, quay về phương án `crm-core` dạng bản sao có kiểm tra (script đồng bộ) thay vì workspaces; khi đó chi phí bảo trì tăng nhưng không đụng Admin/Docker.

Việc ngoài M9 nhưng thiết kế đã chừa chỗ: M7 thêm `expo-notifications`, `POST /device-tokens` (đăng ký lúc đăng nhập, `DELETE` lúc đăng xuất qua `deviceTokenId` ở `/auth/logout`), cổng `NotificationPort` gọi `router.push(resolveNotificationPath(payload.data))`. Route đã trùng `deepLink` nên không phải đổi cây route. Push bắt buộc dev build.

---

## Phụ lục A. Số dòng và khả năng tách (chứng cứ)

Đếm bằng `wc -l` ngày 2026-10-28 trên `RealEstateAdminApp/src/modules/crm/`.

| Nhóm | Dòng | Tách? |
|---|---|---|
| Tổng module CRM (git ls-files) | 26.236 | — |
| `types/*` | 528 | Có (trừ phần kiểu UI web của `types/app.ts`) |
| `api/http/*` không test | 1.562 | Có (sửa `crmHttp.ts`, `careApi.ts`) |
| `api/http/*` test | 524 | Có, đi theo code |
| `api/{types,access,httpCrmApi,hooks}.ts` | 1.156 | Có (sửa `hooks.ts`) |
| `lib/` thuần (13 file + phần thuần của `contact.ts`) | 1.171 | Có |
| Luật form (5 file) | 734 | Có |
| Tổng có thể tách (không test) | ≈ 5.150 | ≈ 20% (≈ 25-30% nếu tính cả test và hook phụ) |
| `store/*` (mock + router) | 2.144 | Không |
| `api/{mockCrmApi,mockHooks,dashboard,exports,queries}.ts` | 630 | Không (mock M8) |
| `screens/**` UI | ≈ 6.400 (+ components ≈ 4.000) | Không, viết lại; port từ `.mobile.tsx` |
| Biến thể `.mobile.tsx` + components dùng ở mobile | 4.758 | Nguồn để port |

Tệp có thể kiểm tra thêm khi chuyển: `lib/changeTracking.ts` (phụ thuộc `data/personaFields.ts`, chỉ `crmReducer.ts:8` và `PersonaCards.tsx` dùng), `screens/Settings/settingsForms.ts` (285 dòng, kiểm import), `lib/nationalIdVault.ts` (mô phỏng mock, dùng `localStorage`: **không** chuyển).

## Phụ lục B. Việc cần sửa ở `RealEstateApp` hiện có

| Tệp | Việc |
|---|---|
| `app/(tabs)/*`, `index.ts` | Xóa (khung cũ, không liên quan CRM) |
| `app/_layout.tsx` | Bỏ Inter/Poppins; nạp Outfit; thêm providers (mục 3.1) |
| `app.json` | `userInterfaceStyle: automatic`, `ios.supportsTablet: false` (Q7), `android.allowBackup: false`, thêm `bundleIdentifier`/`package` (Q1), plugin `expo-secure-store`, `expo-build-properties` (cleartext chỉ dev) |
| `tailwind.config.js` | Thay màu `primary/secondary` bằng token sinh từ `@stnd/design-tokens`; `fontFamily` Outfit |
| `metro.config.js` | Giữ `withNativeWind`; thêm `resolveRequest` ghim `react`, `react-native`, `@tanstack/react-query` nếu `npm ls` báo trùng |
| `package.json` | Thêm `@stnd/crm-core`, `@stnd/design-tokens`, `@tanstack/react-query`, `axios`, `zustand`, `zod`, `react-hook-form`, `expo-secure-store`, `expo-crypto`, `expo-image-picker`, `expo-image-manipulator`, `expo-image`, `expo-screen-capture`, `expo-clipboard`, `@react-native-community/netinfo`, `@react-native-async-storage/async-storage`, `@react-native-community/datetimepicker`, `react-native-svg`, `lucide-react-native`, `@expo-google-fonts/outfit`; dev: `jest-expo`, `@testing-library/react-native`. Cài bằng `npx expo install` để đúng phiên bản SDK 54. |

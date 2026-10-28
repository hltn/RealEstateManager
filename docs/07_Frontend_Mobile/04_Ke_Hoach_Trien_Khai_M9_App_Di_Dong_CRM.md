# Kế hoạch triển khai M9: App di động CRM (Expo)

> Cập nhật lần cuối: **2026-10-28**. Người lập: pm-agent. Trạng thái: **bản kế hoạch để Oniichan duyệt**, chưa có dòng code nào.
> Thiết kế kỹ thuật (module, package, route, bảo mật, 17 câu hỏi mở Q1–Q17, rủi ro R1–R14) nằm ở [`03_Thiet_Ke_Kien_Truc_App_Di_Dong_CRM.md`](03_Thiet_Ke_Kien_Truc_App_Di_Dong_CRM.md). File này **chỉ** phân pha, giao việc, đặt cổng go/no-go và tiêu chí xong; không lặp lại thiết kế. Định dạng bám [`06_Theo_Doi_Milestone_Module_Quan_Ly_Khach_Hang.md`](../06_Module_Customer_Management/06_Theo_Doi_Milestone_Module_Quan_Ly_Khach_Hang.md).
> Ký hiệu trạng thái: `[ ]` Chưa làm · `[~]` Đang làm · `[x]` Xong. Độ lớn tương đối: **S** nhỏ · **M** vừa · **L** lớn (không quy ra giờ).
> Cờ trong bảng: **[PROD]** đụng đường deploy production · **[DUYỆT]** cần Oniichan duyệt trước khi làm.

---

## 1. Scope

**Mục tiêu nghiệp vụ:** nhân viên, quản lý, quản trị dùng CRM trên điện thoại (iOS + Android) với giao diện giống Web Admin: Việc hôm nay, Khách hàng (xem, tạo, sửa, chăm sóc), Lịch hẹn, hộp thông báo trong app, Quản trị tài khoản (ADMIN).

| In-scope | Out-of-scope (non-goals, chống scope creep) |
|---|---|
| 3 tab (Việc hôm nay · Khách hàng · Lịch hẹn) + drawer + chuông thông báo | **Push FCM, deep link từ push, đăng ký device token** (làm sau M7) |
| Chi tiết khách, tạo/sửa, chân dung (gộp màn nhu cầu BĐS), nhóm chăm sóc, nhật ký + ảnh + ghi chú nhanh, gọi/Zalo qua `phone-views` | **Báo cáo/dashboard, nhập/xuất** (chờ M8) |
| Quản trị tài khoản: tạo, sửa tên/email, đặt lại mật khẩu, khóa/mở, đổi vai trò, gán nhóm; Nhóm; Nhắc việc; Dự án và danh mục (chỉ xem, theo mặc định Q2) | **Offline**: không lưu khách xuống máy, không hàng đợi ghi (Q12) |
| Package chung `@stnd/crm-core`, `@stnd/design-tokens` (npm workspaces); UI viết lại cho React Native | **Chọn nhiều khách / thao tác hàng loạt** (Q3), Kanban, lịch tháng mini, KPI desktop |
| Sửa backend `/auth/login|refresh|logout` cho `X-Client-Type: mobile` (B1–B4) | CRUD danh mục và dự án trên mobile (Q2); khóa PIN/sinh trắc (Q6); chính sách buộc cập nhật (Q11) |
| Phát hành thử: EAS preview, TestFlight, Android internal testing | Tablet/xoay ngang (Q7); phát hiện root/jailbreak; ghim chứng chỉ; Sentry/công cụ lỗi bên thứ ba |
| CI (GitHub Actions) cho package + Admin + App | Dọn shim import web sang `@stnd/crm-core/...` (W6, sau M9); thu hồi phiên theo thiết bị (B6, B7) |
| | Đổi hành vi hay giao diện Web Admin (chỉ được sửa đúng phần tách code) |

**Phụ thuộc đã chỉnh:** M9 chỉ phụ thuộc **M5 + M6** (đã xong dev). Không phụ thuộc M7. Riêng khâu phát hành thử (M9.8) cần một backend app có thể gọi tới, xem rủi ro K4.

> Đề xuất cập nhật dòng M9 ở doc 06 (do Neptune sửa, pm-agent không sửa file ngoài phạm vi): phụ thuộc `M5, M6` (bỏ `M7`); agent `coder-frontend-agent, coder-backend-agent (D6), devops-agent → qa-agent`; ghi chú trỏ về file này; thêm các dòng M9.0–M9.8 theo mục 2.

---

## 2. Bảng milestone con

Nguyên tắc chung: coder **tự viết unit test** cho code mình viết; **qa-agent bắt buộc review code + test sau mỗi pha có coder** (bắt tautology, thiếu case biên), viết integration/E2E; pha chỉ đóng khi qa-agent đạt. Mỗi pha qua QA mới được merge vào nhánh chung.

| ID | Pha (03 mục 9) | Mục tiêu | Agent | Phụ thuộc | Độ lớn | Cờ | Trạng thái |
|---|---|---|---|---|---|---|---|
| **M9.0** | P0 Spike go/no-go | Chứng minh monorepo + Expo SDK 54 + NativeWind + `crm-core` khả thi; chốt các điểm chưa chắc (R1, R3, R5, R6, R11, R14) | coder-frontend, devops → qa (kiểm lại báo cáo) | Q15, Q16 | M | Nhánh riêng, **code spike bỏ, chỉ giữ báo cáo** | [ ] |
| **M9.1** | P1 Backend D6 | B1–B4 (+B5 nếu duyệt Q8): `/auth/*` cho mobile qua body, web giữ cookie | coder-backend → qa | **Q8** | S | **[DUYỆT]** sửa auth backend; chưa deploy (xem K4) | [ ] |
| **M9.2** | P2 Tách `crm-core` | W0–W4: workspace gốc, chuyển file có shim, `configureCrmCore`, `design-tokens` + test lệch | coder-frontend → qa | M9.0 đạt go | L | **[DUYỆT]** thay 2 lock file bằng 1; ghim `react 19.1.x` cho Admin (Q15) | [ ] |
| **M9.2b** | P2b Docker/CI | W5: đổi build context compose + Dockerfile Admin; CI GitHub Actions mục 5.3 | devops → qa | M9.2, **Q14, Q17** | M | **[PROD] [DUYỆT]** `docker-compose.yml`, `RealEstateAdminApp/Dockerfile` | [ ] |
| **M9.3** | P3 Nền app | Providers, auth + SecureStore + refresh một-lần-bay, theme/`Text`/UI kit, khung drawer/tab, `CrmRoleGate`, tải danh mục, banner offline | coder-frontend → qa | M9.1, M9.2 | L | Xóa khung 4 tab cũ của `RealEstateApp` | [ ] |
| **M9.4** | P4 Đọc | Việc hôm nay, Khách hàng (danh sách vô hạn, lọc, chi tiết chỉ đọc), Hiện SĐT/CCCD, Gọi/Zalo, chuông + Thông báo | coder-frontend → qa (+ Maestro khói) | M9.3 | L | — | [ ] |
| **M9.5** | P5 Ghi khách + chăm sóc | Tạo/sửa khách (trùng SĐT), đổi tình trạng, tiêu chí, chân dung, nhóm chăm sóc + đề nghị tham gia, nhật ký + ảnh + ghi chú nhanh | coder-frontend → qa | M9.4 | L | Ảnh phải thử trên máy thật | [ ] |
| **M9.6** | P6 Lịch hẹn | Dải 7 ngày, tạo/dời/xong/hủy/mở lại/xóa, mang khách từ chi tiết sang | coder-frontend → qa | M9.4 | M | — | [ ] |
| **M9.7** | P7 Quản trị | Tài khoản, Nhóm, Nhắc việc, Dự án (xem), tự đổi email/mật khẩu ⇒ đăng xuất | coder-frontend → qa | M9.3 (không cần M9.4) | M | Quyền chỉ ADMIN | [ ] |
| **M9.8** | P8 Hardening + phát hành | Rà bảo mật mục 4 (03), ma trận hiển thị theo vai trò, EAS preview, TestFlight + Android internal | qa, devops | M9.4–M9.7, **Q1, Q9, Q18** | M | Cửa hàng ứng dụng | [ ] |

### 2.1 Chi tiết từng pha

| ID | Phạm vi | Tiêu chí xong (đo được) | Rủi ro chính |
|---|---|---|---|
| **M9.0** | Workspace gốc (chưa chuyển file); Expo 54 + NativeWind + Outfit + `lucide-react-native` + `reanimated`; 1 màn gọi API thật qua `crm-core` tối thiểu; kiểm tra Hermes (`Intl` múi giờ, `toLocaleString('vi-VN')`, `randomUUID`) bằng chạy `dateTime.test.ts`, `customerRules.test.ts` trên thiết bị; Expo Go hay dev build; trùng route `customers`; ước lượng thời gian port thật của **1 màn** (đo R10) | Báo cáo ghi **có/không** cho từng mục: (1) `npm ls react @tanstack/react-query` một bản; (2) `expo export --platform android` thành công; (3) 1 màn `className` + animation chạy trên emulator; (4) test múi giờ/định dạng chạy đúng trên Hermes hoặc có phương án UTC+7 cố định; (5) Expo Router không báo trùng route; (6) Admin vẫn `tsc -b` + `vite build` được với workspace gốc; (7) số liệu đo port 1 màn | R1, R3, R5 (đều có phương án, xem cổng 3.1) |
| **M9.1** | B1–B4 (+B5): `X-Client-Type: mobile` ⇒ login trả `refreshToken` trong body không `Set-Cookie`; refresh/logout đọc từ body; DTO mới; cập nhật doc 05 mục 2.1 (bỏ "[Giả định D6]") và Swagger | Unit test + integration: mobile login/refresh/logout đúng; **web không bao giờ nhận `refreshToken` trong body**; tái dùng token cũ vẫn thu hồi cả họ; thiếu token ⇒ 401; toàn bộ test auth hiện có vẫn xanh; qa-agent kiểm chéo bảo mật | Làm hỏng đăng nhập của Web Admin (đang chạy thật); lộ refresh token ra JS của web |
| **M9.2** | W0–W4 (bảng 2.4 ở 03); tệp shim 1 dòng để 81 file UI không đổi import; `crm/bootstrap.ts`; `resolve.dedupe`; `design-tokens` + `tokens.test.mjs` | Admin: **số test không giảm so với baseline chụp ở W0** (ghi số vào báo cáo); `tsc -b` và `vite build` như trước (bundle lệch < 2%); Playwright F1–F7 xanh; `tsc -p packages/crm-core` bằng TS 5.9 xanh; `crm-core` không có DOM/`import.meta.env`; `configureCrmCore` fail-fast có test | Vỡ `vi.mock` theo đường dẫn tương đối (2 file); lệch React/TS; lock file |
| **M9.2b** | W5 + CI | `docker compose build frontend` chạy được từ gốc repo, ảnh sinh ra khởi động bình thường (cùng kiểm tra như trước); CI Ubuntu xanh: lint, typecheck, test, build, `npm ls`; có `.dockerignore`; backend vẫn build riêng, không đổi | **Làm sập đường deploy Admin**; chỉ merge sau khi Oniichan duyệt và đã thử build thật |
| **M9.3** | Theo mục 3.1–3.4, 2.6 của 03 | Đăng nhập thật bằng 3 vai trò ADMIN/MANAGER/STAFF; EDITOR thấy "Không có quyền"; đăng xuất xóa SecureStore + cache; jest auth xanh (refresh một-lần-bay, ghi token trước khi dùng, 401 xóa sạch); token/phông khớp web (đối chiếu ảnh chụp); không `console` | Reanimated 4 + NativeWind; Hermes; chi phí UI kit lớn hơn dự kiến |
| **M9.4** | Việc hôm nay (SectionList), Khách hàng (`useCustomerListInfinite`, khử trùng, tab đếm, lọc nâng cao), chi tiết chỉ đọc 4 tab con, SĐT/CCCD tự ẩn 30s và khi xuống nền, `usePreventScreenCapture` khi đang lộ PII, thông báo vô hạn | Maestro khói cho 3 vai trò: đăng nhập → danh sách → chi tiết → Hiện SĐT → đăng xuất; menu/tab đúng theo vai trò; số hiện ở danh sách chỉ là `phoneMasked`; test: hết giờ tự ẩn, không PII trong query cache/persist; tìm kiếm số < 6 chữ số không gọi API | Lộ PII (R8); cuộn vô hạn giật trên máy yếu |
| **M9.5** | Form khách (3 mục gập), kiểm trùng SĐT, `persona?group=`, care-team + đề nghị tham gia, nhật ký + ảnh (chọn, nén ≤ 2048px/< 5 MB, tải ngay, hủy), ghi chú nhanh bottom sheet | Bấm đúp không tạo trùng (idempotency); 409 `VERSION_CONFLICT` không mất dữ liệu đã nhập; ảnh điện thoại 8–12 MB tải được, kèm HEIC; ảnh không cache đĩa; quyền nút (`canEdit`... ) đúng theo vai trò | Upload ảnh trên máy thật; form dài + bàn phím; lệch luật form với web |
| **M9.6** | `WeekRibbon`, `useAppointments` theo khoảng, tạo với `customerId`/`projectId` chọn sẵn, menu thẻ, picker ngày/giờ | Tạo/dời/xong/hủy/mở lại/xóa khớp hành vi web; múi giờ VN đúng trên cả iOS và Android; nhắc việc do backend sinh xuất hiện ở hộp thông báo | Picker khác nền tảng; múi giờ Hermes |
| **M9.7** | Danh sách thẻ tài khoản, tạo/sửa/đặt lại mật khẩu/khóa/vai trò/nhóm; Nhóm; Nhắc việc; Dự án (xem) | Chỉ ADMIN thấy menu và vào được (kể cả gõ route trực tiếp); tự đổi email/mật khẩu ⇒ toast + đăng xuất ngay, chặn submit đúp; zod schema dùng từ `crm-core/account`; chặn thao tác với ADMIN cuối cùng hiển thị đúng lỗi backend | Tự khóa chính mình; thông báo lỗi từ backend |
| **M9.8** | Rà soát mục 4 (03): screen-capture iOS/Android, auto-hide, log không PII, `allowBackup=false`; ma trận hiển thị 3 vai trò; EAS `preview`; nộp TestFlight + Android internal; hồ sơ cửa hàng | Danh sách kiểm bảo mật (mục 4 của 03) từng dòng có kết quả; Maestro khói xanh trên bản `preview`; chạy tay iOS thật (screen-capture, tối/sáng, bàn phím); ứng dụng cài được qua TestFlight và Android internal, đăng nhập được vào backend đích; Quality Gates phần FE ở doc 04 mục 10.2 đạt | Bị cửa hàng từ chối (quyền riêng tư); throttle đăng nhập CGNAT (R9); backend đích chưa sẵn (K4) |

---

## 3. Cổng go/no-go

### 3.1 M9.0 — cổng chính (quyết định trước khi đụng Admin và Docker)

| Kết quả spike | Quyết định | Hành động |
|---|---|---|
| Cả 7 mục đạt (không cần phương án dự phòng) | **GO** workspaces | Chạy M9.2 theo kế hoạch |
| Hai bản React không dung hòa (R1) nhưng ghim `19.1.x` cho Admin chạy được | **GO có điều kiện** | Cần Oniichan xác nhận Q15 (đổi React của Admin production) và Admin e2e xanh |
| Ghim React hỏng Admin, hoặc Metro không resolve workspace (R3) sau khi thử `resolveRequest` | **NO-GO workspaces ⇒ phương án B** | `crm-core` thành **bản sao có kiểm tra** (script đồng bộ + test chống lệch) đặt trong `RealEstateApp`; **không đụng Admin, Docker, lock file**; bỏ M9.2b (W5). Chi phí bảo trì tăng, chấp nhận. Báo Oniichan trước khi đổi. |
| Hermes thiếu `Intl` múi giờ / `toLocaleString` (R6) | Không chặn | Đổi sang UTC+7 cố định trong `dateTime.ts` (test hiện có làm lưới an toàn); chi phí S |
| NativeWind + Reanimated 4 lỗi (R5) | Không chặn, nhưng **báo architect-agent** | Nếu không ghim phiên bản được, architect đề xuất phương án styling khác trước M9.3 (ngoài quyền pm) |
| Expo Go không mở SDK 54 (R11) | Không chặn | Dùng dev build (EAS hoặc Android local), tính thêm bước vào M9.3 |
| Trùng route `customers` (R14) | Không chặn | Đổi sang `crm/customer/[id]` + bảng chuyển trong `resolveNotificationPath` |

Số đo port 1 màn (R10): nếu thực tế lớn hơn ước lượng L/M ở bảng này rõ rệt, pm-agent đánh giá lại độ lớn M9.3–M9.7 và báo Oniichan trước khi vào M9.3.

### 3.2 Các cổng khác

| Cổng | Điều kiện qua | Nếu không qua |
|---|---|---|
| Trước M9.2 | M9.0 = GO; Q15, Q16 đã trả lời; baseline test Admin đã ghi | Không bắt đầu |
| Sau M9.2 (trước M9.2b/M9.3) | Admin xanh đủ mục tiêu chí M9.2 | Sửa hoặc revert; **không** đi tiếp |
| Trước M9.2b | Oniichan duyệt Q17 + Q14 chốt | Chỉ làm tiếp M9.3 trên môi trường dev; compose/Dockerfile giữ nguyên, Admin vẫn deploy từ thư mục riêng (lưu ý: sau M9.2 việc build Admin trong Docker sẽ hỏng nếu đã dùng `@stnd/crm-core`, nên **không deploy Admin production giữa M9.2 và M9.2b**) |
| Trước M9.3 | M9.1 qua QA và M9.2 xong | — |
| Trước M9.8 | M9.4–M9.7 qua QA; Q1, Q9, Q18 đã có | Dừng ở EAS preview nội bộ |

---

## 4. Thứ tự, song song, QA

```text
M9.0 ──go──► M9.2 ──► M9.2b ──────────────────────────┐ (không chặn M9.3)
 ║               │                                      │
M9.1 (song song) ┴──► M9.3 ──► M9.4 ──┬─► M9.5 ──┐      │
                              │       ├─► M9.6 ──┼──► M9.8
                              └─► M9.7 (chỉ cần M9.3) ──┘
```

| Có thể chạy song song | Điều kiện / lưu ý |
|---|---|
| M9.0 ‖ M9.1 | Độc lập hoàn toàn (spike dùng code web/app, M9.1 chỉ sửa backend) |
| M9.2b ‖ M9.3 | Devops chạy Docker/CI trong lúc coder-frontend dựng nền app; M9.3 không đụng Docker |
| M9.5 ‖ M9.6 ‖ M9.7 (và M9.7 ‖ M9.4) | Cùng nhánh riêng cho mỗi pha. **Đóng băng UI kit sau M9.3** (muốn sửa kit phải qua pha riêng) để tránh xung đột. Điểm đụng: nút "Tạo lịch hẹn" nằm ở chi tiết khách (M9.5 sở hữu màn); M9.6 chỉ cung cấp route `appointments/new` và để M9.5 gắn nút, hoặc nối ở bước tích hợp cuối |
| QA của pha N ‖ coder của pha N+1 | Được nếu pha N+1 không sửa file của pha N; **không** merge pha N+1 trước khi QA pha N đạt |

**Không song song:** M9.2 → M9.2b → (trước khi deploy Admin); M9.3 → M9.4 (M9.4 dùng kit và auth của M9.3); M9.8 sau tất cả.

**QA bắt buộc:** mỗi pha M9.1–M9.7 kết thúc bằng `qa-agent` review **code và test** của coder, viết thêm integration/E2E (Maestro cho luồng ở M9.4, M9.8; test auth ở M9.1/M9.3); phát hiện lỗi thì coder sửa rồi QA vòng 2 (như tiền lệ M0–M6). M9.0 do QA kiểm lại tính tái lập của báo cáo spike. M9.8 do qa-agent điều phối.

---

## 5. Việc Oniichan cần quyết/chuẩn bị

Mỗi câu có **mặc định đề xuất**: Oniichan chỉ cần gật hoặc ghi "khác" kèm lựa chọn.

### 5.1 (a) Chặn bắt đầu — cần trả lời trước

| Q | Câu hỏi (rút gọn) | Mặc định đề xuất | Chặn |
|---|---|---|---|
| **Q8** [DUYỆT] | Duyệt sửa backend auth cho mobile (B1–B4)? Làm thêm B5 (ân hạn xoay token), B6, B7? | **B1–B4 duyệt; B5 làm luôn; B6, B7 để sau** | M9.1, M9.3 |
| **Q15** [DUYỆT] | Ghim web về `react 19.1.x` để chỉ một bản React? | **Ghim 19.1.x** (chỉ đổi sau khi spike chứng minh Admin vẫn xanh) | M9.0 kết luận, M9.2 |
| **Q16** | Tên scope `@stnd/*` ổn không? | **Ổn** | M9.0 (tạo package) |
| **Q14** | CI đặt ở đâu? | **GitHub Actions** | M9.2b |
| **Q17** [PROD] [DUYỆT] | Duyệt sửa `docker-compose.yml` + `RealEstateAdminApp/Dockerfile` (build context về gốc repo)? | **Duyệt riêng sau khi M9.2 xanh**; Neptune xin lại lúc đó kèm kết quả `docker compose build` thử | M9.2b |

### 5.2 (b) Cần trước khi phát hành (M9.8)

| Q | Câu hỏi | Mặc định đề xuất | Chặn |
|---|---|---|---|
| **Q1** | Ai chuẩn bị Apple Developer, Google Play Console, Expo/EAS? Bundle id/package name? | **Oniichan tạo tài khoản và gửi Neptune tên bundle id** (đề xuất dạng `vn.stnd.crm`); không chặn dev, chỉ chặn TestFlight/Android internal | M9.8 |
| **Q9** | Ai viết chính sách riêng tư + khai báo thu thập dữ liệu (dữ liệu cá nhân khách)? | **Oniichan giao người có thẩm quyền pháp lý; pm-agent soạn danh mục dữ liệu app thu thập** để làm đầu vào | M9.8 |
| **Q18** (pm-agent bổ sung) | Bản app phát hành thử sẽ trỏ tới backend nào (staging hay production), và stack deploy backend (Redis, MinIO, Replica Set: M10) đã sẵn chưa? Backend có M0 trở lên chưa được deploy trước khi xong M10 | **Trỏ staging**; Neptune xếp phần deploy stack của M10 trước M9.8 | M9.8 |

### 5.3 (c) Dùng mặc định (Oniichan chỉ cần gật cả cụm)

| Q | Nội dung | Mặc định |
|---|---|---|
| Q2 | CRUD danh mục/nhóm/dự án trên mobile | Chỉ **người dùng + nhóm + nhắc việc**; danh mục và dự án chỉ xem |
| Q3 | Thao tác hàng loạt | Không (sau M9) |
| Q4 | Giao diện | Mặc định tối + công tắc ở Tài khoản |
| Q5 | Chặn chụp màn hình; sao chép SĐT | Chỉ khi đang hiện PII; cho sao chép (qua `phone-views COPY`) |
| Q6 | Khóa PIN/sinh trắc | Không |
| Q7 | Máy tính bảng | Chỉ điện thoại dọc (`supportsTablet:false`) |
| Q10 | Tab Báo cáo | Ẩn hẳn |
| Q11 | Buộc cập nhật phiên bản | Chưa làm (nếu cần, thêm sau cùng `X-App-Version`) |
| Q12 | Offline | Xác nhận chỉ online, không lưu khách xuống máy |
| Q13 | Số chưa đọc làm mới 60s, chưa badge icon/push | Chấp nhận |

---

## 6. Việc đụng production hoặc cần duyệt trước

| Việc | Pha | Vì sao | Điều kiện |
|---|---|---|---|
| Sửa `/auth/login|refresh|logout` | M9.1 | Đăng nhập Web Admin đang dùng chung code | Q8; qa-agent kiểm chéo web không nhận `refreshToken` trong body; chỉ merge vào nhánh dev; deploy theo luật M10 |
| Thay hai `package-lock.json` bằng một; thêm `package.json` gốc; ghim `react 19.1.x` | M9.0 (thử), M9.2 | Đổi cách cài và phiên bản React của Admin | Q15; làm trên nhánh riêng; baseline test; Admin e2e xanh |
| Sửa `docker-compose.yml` và `RealEstateAdminApp/Dockerfile` | M9.2b | Đường build deploy production của Admin | **Q17**; thử `docker compose build frontend`; không deploy Admin production giữa M9.2 và M9.2b |
| Bật CI mới | M9.2b | Chưa có CI; chặn merge nếu cấu hình sai | Q14 |
| Backend (auth mobile) lên staging/production | M9.8 | Phụ thuộc stack M10 | Q18 |
| Nộp TestFlight/Google Play | M9.8 | Tài khoản và pháp lý của Oniichan | Q1, Q9 |

---

## 7. Rủi ro (cho việc lập kế hoạch; rủi ro kỹ thuật chi tiết xem 03 mục 7)

| # | Rủi ro | Mức | Giảm |
|---|---|---|---|
| K1 | **Chi phí UI bị đánh giá thấp** (chỉ ~20–30% code tách được; ~70% là UI viết lại, R10 của 03) | Cao | M9.0 đo port 1 màn; M9.3–M9.5 độ lớn L; pha nhỏ, mỗi pha có QA; pm-agent đánh giá lại sau M9.0 |
| K2 | Monorepo làm vỡ Admin hoặc Docker (R1, R4 của 03) | Cao | M9.0 spike trên nhánh riêng; cổng baseline test; M9.2b cần duyệt; phương án B không đụng Admin |
| K3 | Sửa auth backend ảnh hưởng đăng nhập Web (đang chạy thật) | Cao | Chỉ thêm nhánh có `X-Client-Type: mobile`; test chéo web; QA bảo mật |
| K4 | **Phát hành thử cần backend truy cập được**, mà stack deploy gốc chưa có Redis/MinIO/Replica Set (M10) | TB-Cao | Q18; xếp phần deploy của M10 trước M9.8; dev/QA dùng backend cục bộ qua `10.0.2.2` |
| K5 | Lộ PII trên thiết bị (ảnh chụp, clipboard, bản sao lưu, log) (R8) | Cao | M9.4 làm ngay cơ chế tự ẩn + screen-capture; M9.8 rà từng dòng; không persist PII |
| K6 | Máy dev là Windows: không build iOS; kiểm iOS phụ thuộc EAS và máy thật | TB | Q1 chuẩn bị sớm; dùng EAS preview; chạy tay iOS ở M9.4 và M9.8 |
| K7 | Ảnh đính kèm phải thử trên máy thật có GPS (ghi chú M3 ở doc 06) | TB | M9.5 thử thật; phối hợp kiểm tra bật `FEATURE_CRM_ATTACHMENTS` |
| K8 | Cửa hàng ứng dụng từ chối vì thiếu chính sách riêng tư (R12) | TB | Q9 sớm; pm-agent soạn danh mục dữ liệu |
| K9 | Hai nhánh song song (M9.5/M9.6/M9.7) xung đột ở UI kit hoặc màn chi tiết khách | TB | Đóng băng UI kit; phân sở hữu file; tích hợp cuối pha |
| K10 | Rate limit đăng nhập 5/phút/IP chặn oan người dùng mạng di động (R9) | Thấp-TB | Hiện thông báo 429 rõ; theo dõi sau thử nghiệm |

---

## 8. Definition of Done của M9

| Mức | Tiêu chí | Căn cứ qa-agent |
|---|---|---|
| Từng pha | Đúng cột "Tiêu chí xong" ở mục 2.1; coder có unit test cho code mình viết; qa-agent review code **và** test, không còn blocker | Báo cáo QA từng pha |
| Admin không thoái lui | Số test không giảm so với baseline; `tsc -b`, `vite build`, Playwright F1–F7 xanh; Docker build chạy; không đổi giao diện/hành vi web | So số liệu trước/sau |
| Backend | Test auth web + mobile xanh; web không nhận `refreshToken` trong body | `auth.controller.spec`, integration |
| Bảo mật | PII không vào cache/persist/log; SĐT/CCCD tự ẩn; screen-capture bật khi lộ PII; token chỉ ở SecureStore/RAM | Danh sách kiểm mục 4 (03) |
| Phân quyền hiển thị | 3 vai trò thấy đúng menu/nút; EDITOR bị chặn; chỉ ADMIN vào Quản trị; 403/404 xử lý rõ | Maestro + test thuần `access.ts` |
| Chức năng | Mọi màn ở mục 1 (03) có mặt (trừ non-goals) và khớp hành vi Web Admin ở chức năng; lỗi tiếng Việt; có skeleton/trạng thái trống/lỗi + thử lại | Kiểm tay có ảnh chụp, Maestro khói |
| Phát hành | App cài được qua TestFlight (iOS) và Android internal testing, đăng nhập vào backend đích, luồng khói qua; không tính push/deep link | Checklist M9.8 |
| Tài liệu | Doc 03/05/06 cập nhật (bỏ "[Giả định D6]", trạng thái M9.x); ghi nhận việc để lại và lệch so với thiết kế | Neptune/pm-agent |

Dòng M9 của doc 06 chuyển `[x] Xong (dev)` khi M9.0–M9.7 đạt QA; chuyển `[x] Xong` khi M9.8 phát hành thử.

---

## 9. Bước kế tiếp đề nghị

1. Oniichan trả lời nhóm (a) mục 5.1 (mặc định: gật cả 5 câu, riêng Q17 để xin lại sau M9.2).
2. Neptune cập nhật dòng M9 ở doc 06 theo mục 1.
3. Dispatch song song **M9.0** (coder-frontend + devops) và **M9.1** (coder-backend), sau đó qa-agent review từng pha.

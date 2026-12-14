# Changelog

Bản tóm tắt thay đổi theo phiên bản, theo kiểu [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/). Phiên bản chung cho cả hệ thống (backend, web admin, mobile), đánh số semver `X.Y.Z`.

Nguồn chính và đầy đủ: [`docs/08_Quan_Ly_Phien_Ban/README.md`](docs/08_Quan_Ly_Phien_Ban/README.md). Mã `PT-NNN` là mã mục trong file kế hoạch v1.0.3.

## [1.0.7] - 2026-12-14 (đã lên production)

Số phiên bản do Oniichan chốt 2026-12-11. Backend và Web admin nâng lên 1.0.7 (mobile `RealEstateApp/` không đổi). Production lên v1.0.7 ngày 2026-12-14 qua CD (merge PR #37, chạy tay CD trên `main` run 49232980256, Oniichan duyệt ở Environment `production`): image `realestatemanager-backend:1.0.7-1ce74f0` gắn thẻ `current`, readiness `ok`. Thẻ git `v1.0.7` đặt trên commit `1ce74f0`.

### Tính năng
- Workflow chăm sóc khách (W0 đến W11): JSON Schema và validator file workflow, engine đồ thị, API upload/xem trước/công bố/lưu trữ, gán workflow và bật/tắt theo dõi hàng loạt, agent ghi bước nhắn khách và tạo lịch hẹn ở nút MEETING; màn Cài đặt workflow, sơ đồ workflow, khu chăm sóc theo workflow ở hồ sơ khách (Admin App và prototype `stnd-crm-unified`).
- Token AI theo tài khoản (A1 đến A8, B1 đến B7): token thuộc về tài khoản, đổi lấy JWT của chủ token, chính sách agent theo danh sách cho phép, audit ghi token AI đã làm thay chủ, menu Token AI trên Admin App; gỡ mô hình user dịch vụ và màn "Tài khoản AI" cũ.
- MCP `RealEstateMcp`: tool đọc, `create_care_log`, `create_reminder`, `get_customer_workflow`, `send_care_notice`, `create_care_appointment`; địa chỉ `/mcp` qua nginx. Gỡ tính năng "Đề xuất của AI".
- Lịch hẹn trả `aiSource`, khách trả `agentCare`/`workflowName`; thông báo Agent (WORKFLOW_NOTICE, AGENT_APPOINTMENT_CREATED).
- Admin App: skip link, phím tắt hàng việc trong ngày, đóng bài viết bằng Escape; khóa zoom bằng cử chỉ trên mobile.

### CI/CD và bảo mật (FR-24, FR-25, FR-29)
- GitHub Actions: `ci.yml`, `_tests.yml`, `cd.yml` (deploy staging khi push vào `claude-code`; job production cho `main` có công tắc `PROD_DEPLOY_ENABLED` và chờ duyệt), `dependabot.yml`; lint Admin (oxlint) và Backend (ESLint) thành cổng chặn.
- CD production đi qua Tailscale SSH: runner staging đăng nhập `vboxuser@100.105.172.57` bằng danh tính máy theo ACL của tailnet (rule `accept`), không dùng khóa SSH riêng; host key production ghim bằng secret `PROD_SSH_KNOWN_HOSTS`, `BatchMode=yes` để lỗi ngay nếu ACL đòi `check`. Đã chạy end-to-end thành công 2026-12-14.
- `deploy.sh` có tùy chọn `DEPLOY_KEEP_IMAGES=N` (mặc định 0 = tắt): sau deploy thành công giữ N image mới nhất mỗi vai trò, xóa thẻ release và `pre-*` của image cũ hơn, không đụng `current`, `latest` hay image đang được container dùng. CD staging đặt N=3 (đĩa staging nhỏ, đã đầy nhiều lần); production không đặt nên giữ nguyên đường lui `pre-*`.
- Vá lỗ hổng phụ thuộc bằng `npm audit fix` (Backend 69 xuống 30, Admin 21 xuống 6, prototype 5 xuống 2; không còn mức high); `@fastify/static` nâng lên 10.x kèm `overrides` cho `@nestjs/serve-static`.
- Backend: token Google Drive mặc định `select: false`; đổi 136 biến boolean theo quy ước tiền tố.

### Sửa
- Nhật ký `AGENT_NOTICE` bất biến; bản sao dữ liệu CRM hỏng không còn tự xóa nhầm bản mới nhất; "Dẫn khách xem" chọn sẵn dự án; khai `AGENT_AUTO_CARE_AVAILABLE` trong compose và `ops/verify-env.sh`.

### Còn lại của kế hoạch v1.0.7 (chưa làm)
- Gỡ staging local (FR-26); bật chặn quét bảo mật theo ngưỡng; cải thiện cấu trúc Backend/Frontend (hoãn từ v1.0.6).

## [1.0.6] - 2026-11-19 (đã lên production)

Đã nghiệm thu trên staging (T-62, 2026-11-18), deploy production 2026-11-19 (xác minh lại 2026-12-14 trên VPS: image `realestatemanager-backend:1.0.6-9a8ca59` gắn thẻ `current`, ngày tạo image khớp 2026-11-19). Mục này trước đây ghi nhầm "chưa lên production, production hiện chạy v1.0.5" — đã sửa.

Thống nhất môi trường và dọn cấu trúc (không thêm tính năng nghiệp vụ): build một lần chạy mọi nơi, dev/staging/production chỉ khác file `.env`. Chưa có thẻ git; số phiên bản Backend và Web admin đã nâng lên 1.0.6 (ứng dụng mobile `RealEstateApp/` không đổi trong đợt này).

### Hạ tầng
- Một image Backend và một image Frontend có tag cho mọi môi trường (`release.sh build`); frontend đọc cấu hình lúc chạy (`/env.js`) thay vì `VITE_*` lúc build; một `docker-compose.yml` gốc cùng override mỏng cho dev; một `.env.example` gốc và cổng kiểm `ops/verify-env.sh`.
- `deploy.sh`, `backup.sh`, `restore.sh` ở gốc repo; phần phụ trợ gom vào `ops/`, `scripts/` chỉ giữ migration.
- Đưa bản lên máy chủ bằng `release.sh send` (gói `release.tgz` kèm sha256, rồi `docker save | gzip | ssh | docker load`, rồi `deploy.sh`); máy chủ **không build và không dùng git**. `deploy.sh` chỉ còn các cờ `--no-migrate`, `--migrate`, `--plan-only`, `--help` (cờ `--no-pull` bị từ chối), promote thẻ `<version>-<commit>` thành `current`, tự trả `current` về image cũ khi lỗi trước `up`.
- Backup/restore theo thẻ image `pre-<TS>` và manifest v2 (không còn bundle/thẻ git `pre-deploy-<TS>`): `restore.sh` khôi phục DB và image về bản trước deploy, luôn kèm backup an toàn và thẻ `pre-restore-<RTS>` trước khi ghi; bỏ các cờ `--code-only`, `--use-image-tag`, `--allow-infra-change`; từ chối manifest v1. `.env.docker` đổi thành `.env` (một file, một mẫu `.env.example`).
- Tài liệu: viết lại `docs/01_Infrastructure/06_Production_Deploy.md` (quy trình phát hành, bảng cờ cũ sang mới, rollback, chính sách dọn thẻ `pre-*`) và `README.md` gốc. **v1.0.6 không có CI/CD**: Oniichan quyết (2026-11-16) chuyển toàn bộ CI/CD GitHub Actions (CI, CD, gỡ staging local, quét bảo mật) sang v1.0.7; repo chưa có `.github/workflows/`. Quy trình phát hành ở v1.0.6 là chạy tay `release.sh build` → `release.sh send` → `deploy.sh` (đã chạy trên VPS staging). Staging local (`docker-compose.staging.yml`, `ops/staging.sh`) tạm giữ trong repo nhưng không còn dùng được với `deploy.sh` mới.
- Đồng bộ Node 24.18.1; cron lưu qua `CRON_CONFIG_FILE`; đổi tên cờ thành `CRM_*_ENABLED` (VPS cập nhật `.env` theo `.env.example` trước khi deploy).

### Sửa
- Dọn file thừa ở Backend, tách `modules/news` ngang `modules/crm` ở Frontend. Riêng Web admin **giữ lại** bộ icon svg và `logo -dark.png` (tài nguyên dự phòng, không xóa); `icons/icons.test.ts` chỉ kiểm tính toàn vẹn của `index.ts`, không ép số lượng icon.

Chi tiết: `docs/01_Infrastructure/07_Thong_Nhat_Moi_Truong_Plan.md` (tài liệu nội bộ, không đưa lên repo); mục lục phiên bản: [`docs/08_Quan_Ly_Phien_Ban/README.md`](docs/08_Quan_Ly_Phien_Ban/README.md).

## [1.0.5] - 2026-11-13

Định danh khách hàng (CRM). Đã lên production ngày 2026-11-13 (commit `15770ac`, merge PR #22); production nâng thẳng từ v1.0.3 lên v1.0.5 trong một lượt deploy (cùng lượt với v1.0.4). Chưa có thẻ git.

### Thêm
- Mã khách tự sinh dạng `KH-000123` (counter riêng, có CLI bù mã cho khách cũ), tìm khách theo mã.
- Mời người vào nhóm chăm sóc không giới hạn nhóm, tối đa 10 thành viên phụ, có rate-limit; `GET /crm/care-team-invitees` tìm người để mời; `GET /crm/customer-assignees` thay `assignable-users`.
- Danh sách khách hiện Mục đích mua dưới SĐT; chấm đỏ thông báo chưa đọc trên nút ba chấm header mobile.

### Đổi
- SĐT khách không còn bắt buộc và không còn duy nhất; chỉ họ tên bắt buộc. Gỡ `phone-lookups`; ẩn danh giữ nguyên mã khách.
- Người tạo khách là người chăm sóc chính và không đổi (khóa `PRIMARY`, mã lỗi `PRIMARY_LOCKED`); gỡ `PUT care-team/primary`.
- Bỏ luồng xin tham gia nhóm chăm sóc; chia sẻ khách bằng mời. Việc hằng ngày và nhắc lịch theo mọi thành viên nhóm.
- Danh sách khách bỏ cột Hẹn.

### Hạ tầng
- Migration 010 (pre-up) và 011 (post-up) cho mã khách và bỏ unique index `phone`; runner migration chạy theo pha; migration 011 là một chiều.
- `deploy.sh`: backup code theo nhánh hiện tại; thêm `backup.sh` (chạy tay) và `restore.sh`.

Chi tiết: Plan, Architecture, Tasks "Định danh khách hàng" ở `docs/06_Module_Customer_Management/10_Dinh_Danh_Khach_Hang_Plan.md` đến `12_...`; mục lục phiên bản: [`docs/08_Quan_Ly_Phien_Ban/README.md`](docs/08_Quan_Ly_Phien_Ban/README.md).

## [1.0.4] - 2026-11-13

Web Push (VAPID) cho PWA, sửa lỗi QA và bổ sung danh mục CRM. Không có lượt deploy riêng: v1.0.4 lên production cùng lượt v1.0.5 ngày 2026-11-13 (suy ra từ manifest `deploy-pre-20261113-021647`, `DB_VERSION_BEFORE=1.0.3`). Chưa có thẻ git. Nội dung dưới đây lấy từ nhật ký commit `feat(v1.0.4)`/`feat(push)` và Plan v1.0.4; mức hoàn tất từng `FR-xx` xem file kế hoạch (chưa đối chiếu lại sau phát hành).

### Thêm
- Web Push cho web admin: đăng ký thiết bị, dispatcher và worker `push.send`, giờ yên lặng, công tắc và trang Cài đặt thông báo; bật bằng `CRM_PUSH_ENABLED` và khóa `VAPID_*`.
- Thông báo: dropdown thông báo, màn thông báo mobile tải thêm khi cuộn.
- Cài đặt CRM: tab Kết quả liên hệ, tab Thẻ (có loại thẻ `OTHER`), màn Trường chân dung và bộ lọc nâng cao theo chân dung; form Dự án chọn "loại hình" nhiều lựa chọn.
- Thumbnail ảnh chăm sóc.

### Đổi
- Tham chiếu danh mục CRM đổi từ ObjectId sang `code` (ghi song song): migration 007, 008, 009 và CLI bù code.
- Số phiên bản 1.0.4 cho ba ứng dụng.

### Sửa
- Bảo mật: che dữ liệu cá nhân trong log, chặn toán tử NoSQL, sửa race khi tạo user, siết DTO tin tức.
- Sidebar mobile đóng không còn nằm trong thứ tự phím Tab; phím Esc đóng dropdown.

Chi tiết: `docs/08_Quan_Ly_Phien_Ban/03_Ke_Hoach_v1.0.4.md` (cùng bộ Architecture, Tasks); mục lục phiên bản: [`docs/08_Quan_Ly_Phien_Ban/README.md`](docs/08_Quan_Ly_Phien_Ban/README.md).

## [1.0.3] - 2026-11-04

Sửa và bổ sung sau khi test web trên production (chủ yếu giao diện mobile), thêm PWA, tự chạy migration khi deploy.

v1.0.3 đã deploy lên production ngày 2026-11-04; thẻ git `v1.0.3` đặt trên `d2e5282`.

### Thêm
- PT-023: đủ 3/4 tiêu chí thì tự chuyển khách sang "Khách net"; hạ dưới 3/4 về "Có quan tâm" (không đè trạng thái "Bỏ"), thông báo người cùng chăm sóc.
- PT-022: nút Sửa nhật ký chăm sóc; bỏ quy tắc tác giả chỉ sửa được trong 24 giờ (bỏ mã lỗi `CARE_LOG_EDIT_WINDOW_EXPIRED`).
- PT-030: web admin thành PWA, cài được lên Màn hình chính iPhone/Android, không offline dữ liệu, có thông báo bản mới.
- PT-031: mã dự án là chữ và số viết liền, tối đa 30 ký tự; FE tự điền mã từ tên (mã cũ giữ nguyên).
- PT-019: "Dự án quan tâm" chuyển sang selectbox có ô tìm kiếm.
- PT-021: "Lịch sử thay đổi" thu gọn, chỉ tải khi bấm xem.
- PT-020, PT-028: form Ghi chú chỉ hiện khi bấm nút Ghi chú; nút này nằm ở thanh đáy trên mobile.
- PT-018: tab Thông tin bỏ SĐT, ẩn các trường chưa có dữ liệu.

### Sửa
- PT-017: mobile bỏ tên khách ở breadcrumb.
- PT-029: mobile bỏ nút "Chỉnh sửa" ở hàng tiêu đề.
- PT-024, PT-025: sidebar mobile phủ kín từ mép trên, tự đóng sau khi chọn mục, nút X sang phải.
- PT-026: form tạo lịch hẹn mobile hết icon đè chữ ở ô Giờ và Dự án.
- PT-008: tắt Swagger trên production (chỉ bật khi `NODE_ENV` thuộc `development`, `test`, `staging`, `local`).

### Hạ tầng
- PT-027: sổ phiên bản trong collection `system`; runner migration; `deploy.sh` tự baseline và tự chạy migration chờ; staging local.
- PT-001, PT-002: healthcheck cho `backend`; healthcheck `mongo` không còn mật khẩu trên dòng lệnh.
- PT-009, PT-016: cơ chế ghim digest image (biến `*_IMAGE`, script `print-image-digests.sh`) và runbook user Mongo/MinIO quyền tối thiểu (biến `MONGO_APP_*`, `S3_APP_*`).
- PT-003, PT-004, PT-007, PT-010, PT-011, PT-013: bật ảnh đính kèm CRM, rà biến `S3_BUCKET_EXPORTS`, bổ sung tài liệu triển khai, dọn dẹp sau nâng cấp, rà token tunnel, sao lưu khóa mã hóa PII ra ngoài máy chủ.
- PT-005: kiểm chứng thao tác AI qua 9Router (Cấu hình AI, tải danh sách model).
- PT-006: nới đĩa VPS để `deploy.sh` và `run-migration.sh` không bị chặn bởi ngưỡng đĩa trống 5 GB.
- Số phiên bản ba ứng dụng nâng lên 1.0.3.

### Đã bỏ
- Oniichan quyết định bỏ ngày 2026-11-02: PT-012, PT-014, PT-015.

Chi tiết: [`docs/08_Quan_Ly_Phien_Ban/01_Cap_Nhat_Sua_Doi_Bo_Sung_v1.0.3.md`](docs/08_Quan_Ly_Phien_Ban/01_Cap_Nhat_Sua_Doi_Bo_Sung_v1.0.3.md); checklist kiểm máy thật: [`docs/08_Quan_Ly_Phien_Ban/02_Checklist_Kiem_iPhone_v1.0.3.md`](docs/08_Quan_Ly_Phien_Ban/02_Checklist_Kiem_iPhone_v1.0.3.md).

## [1.0.2] - 2026-11-02

Nâng cấp production lên stack mới, kèm đợt sửa đổi CRM A-D. Thẻ git `v1.0.2` đặt trên `d0037f2` (manifest 1.0.2); production thực chạy `e6099c0` lúc 2026-11-02, manifest lúc đó còn số cũ.

### Thêm
- CRM: một người dùng có nhiều role và nhiều nhóm; thành viên nhóm; khu vực 34 tỉnh thành.
- CRM: xóa, khôi phục, xóa vĩnh viễn khách "Bỏ".
- Admin sửa tên/email và đặt lại mật khẩu tài khoản; giao diện mặc định light; ngày có lịch hẹn tô cam trong lịch tháng.

### Sửa
- Hết tràn ngang ở layout, hộp thoại cao không bị cắt đầu, chữ lỗi đạt tương phản AA.
- Migration 005 không lỗi với tài khoản thiếu `roles`/`teamIds`.

### Hạ tầng
- Mongo replica set `rs0` có xác thực, Redis, MinIO, 9Router trong compose; `deploy.sh`; migration runner thủ công (005, 006 đã chạy trên VPS).
- Nginx chỉ tin `CF-Connecting-IP` từ cloudflared; `TRUST_PROXY` cấu hình được; `NODE_ENV=production` cho backend.

Chi tiết: [`docs/06_Module_Customer_Management/09_Bo_Sung_Sua_Doi_Tinh_Nang.md`](docs/06_Module_Customer_Management/09_Bo_Sung_Sua_Doi_Tinh_Nang.md), [`docs/01_Infrastructure/06_Production_Deploy.md`](docs/01_Infrastructure/06_Production_Deploy.md).

## [1.0.1] - 2026-08-24

Nền tảng: toàn bộ tài liệu và tính năng có trước đợt sửa đổi CRM A-D (mốc thẻ git `932db04`).

### Thêm
- Auth, News, Knowledge Articles, Market Analysis, CRM giai đoạn 1.
- Hạ tầng backend (health, log request, MongoDB) và ứng dụng mobile.

Chi tiết: [`docs/08_Quan_Ly_Phien_Ban/README.md`](docs/08_Quan_Ly_Phien_Ban/README.md) (mục 2 và 4).

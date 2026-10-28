# Báo cáo M9.2b: Docker + CI (W5)

> Nhánh: **`worktree-agent-aa4d8a6ea599cb1cf`** (cắt từ `bc4ea17`, merge M9.2). Chưa push, chưa merge, không đụng `dev-m2` hay thư mục chính, không deploy.
> Commit: `120b219` (Dockerfile + compose + `.dockerignore`), `631e20f` (CI), `6583d1f` và `485a177` (chỉnh Dockerfile sau đo: bỏ `design-tokens` khỏi `--workspace`, giữ CRLF như blob gốc), cộng commit báo cáo này.
> Căn cứ: [`03`](03_Thiet_Ke_Kien_Truc_App_Di_Dong_CRM.md) W5, mục 5.3, R4; [`04`](04_Ke_Hoach_Trien_Khai_M9_App_Di_Dong_CRM.md) dòng M9.2b, Q14, Q17; [`06`](06_Bao_Cao_M9_2_Tach_Crm_Core.md).

## 0. Kết luận

**Cả 8 tiêu chí (a)-(h) đạt**, đo thật bằng Docker 28.3.2 (daemon chạy) trên Windows. Ba điều cần Oniichan biết:

1. **Đã thử build thật và chạy thật ảnh Admin**, nhưng chỉ với một backend giả (nginx trả JSON tĩnh) và KHÔNG chạy cả stack compose (không có Mongo/backend thật, không Cloudflare Tunnel). Phần "đúng như trước" được kiểm ở mức nginx + file tĩnh + proxy `/api`, không phải đăng nhập thật.
2. **Workflow CI chưa chạy trên GitHub Actions thật** (chỉ chạy khi có push/PR). Mọi bước đã chạy lại cục bộ, kể cả bản Linux (container `node:24-slim`, mục 5). **`actionlint` chưa chạy**: tôi không tải thêm công cụ ngoài; chỉ kiểm cú pháp YAML bằng gói `yaml` đã có sẵn trong repo.
3. Sau khi merge, lần `up --build frontend` đầu tiên là lúc Admin production đổi đường build. Nên gắn tag ảnh cũ trước (mục 8) để quay lại tức thì.

## 1. Cách Admin được build/khởi động TRƯỚC khi sửa (để so "như trước")

| Hạng mục | Hiện trạng ở `bc4ea17` |
|---|---|
| Service compose | `frontend`, `container_name: realestate_frontend`, `restart: unless-stopped`, `depends_on: [backend]`, mạng `realestate_net`, `ports: "80:80"` |
| Build | `context: ./RealEstateAdminApp`, `dockerfile: Dockerfile` |
| Build-arg (đều không bí mật) | `VITE_API_URL=/api/v1`, `VITE_CRM_ENABLED=${CRM_ENABLED:-false}`, `VITE_FEATURE_CRM_ATTACHMENTS=${CRM_ATTACHMENTS_ENABLED:-false}`, `VITE_CRM_MOCK_REPORTS=false`, `VITE_CRM_MOCK_IMPORT_EXPORT=false` |
| Dockerfile | `node:20-alpine` builder: `COPY package*.json` + `npm ci` + `COPY . .` + `npm run build` (`tsc -b && vite build`); runtime `nginx:1.27-alpine` chỉ chứa `dist` + `nginx.conf`, `CMD nginx -g 'daemon off;'`, `EXPOSE 80` |
| Healthcheck | **Không có** (frontend không khai `healthcheck` ở compose lẫn Dockerfile) |
| nginx | SPA fallback `try_files ... /index.html`; `/api/` proxy `http://backend:3000/api/` (`client_max_body_size 6m`, ghi đè `X-Forwarded-For`); `set_real_ip_from 10.213.77.250` (chỉ tin `CF-Connecting-IP` từ cloudflared); gzip |
| Sau M9.2 | Build hỏng (không còn lock riêng, `@stnd/crm-core` nằm ngoài context): đúng cảnh báo mục 0 của `06` |

Sau khi sửa: tất cả hàng trên giữ nguyên, trừ dòng "Build" và nội dung Dockerfile. Đã kiểm `docker compose config`: build-arg sau sửa giống hệt danh sách trên; `nginx.conf`, `container_name`, `ports`, `depends_on`, `networks` không đổi.

## 2. Việc đã làm

| File | Thay đổi |
|---|---|
| `docker-compose.yml` **[đường production]** | `frontend.build`: `context: .`, `dockerfile: RealEstateAdminApp/Dockerfile` (+2 dòng chú thích). Không đổi gì khác. |
| `RealEstateAdminApp/Dockerfile` **[đường production]** | Build từ gốc repo: COPY riêng manifest (`package.json`, `package-lock.json` gốc, `package.json` của Admin, RealEstateApp, crm-core, design-tokens) rồi `npm ci --workspace=RealEstateAdminApp --workspace=@stnd/crm-core --include-workspace-root`; sau đó mới COPY mã nguồn Admin + `packages/`; `WORKDIR /app/RealEstateAdminApp`, `npm run build`. Runtime nginx giữ nguyên, chỉ đổi đường dẫn COPY `dist` và `nginx.conf`. |
| `.dockerignore` (mới, gốc repo) | Loại `.env*`, `*.pem/*.key/*.p12/*.pfx`, `.npmrc`, `.git`, `.claude`, `.github`, `scripts`, `docs`, `RealEstateBackendApp`, `stnd-crm-unified`, `RealEstateApp/**` (trừ `package.json`), `**/node_modules`, `dist`, `RealEstateAdminApp/e2e`, `*.md`, ... |
| `.github/workflows/ci.yml` (mới) | Mục 5. |
| `scripts/ci/check-single-versions.mjs` (mới) | Chạy `npm ls --all --json react react-dom @tanstack/react-query`, duyệt toàn cây, lỗi nếu có hơn một bản hoặc `npm ls` thoát khác 0. |

`RealEstateAdminApp/.dockerignore` cũ **không còn tác dụng** khi context là gốc (Docker chỉ đọc `.dockerignore` ở gốc context); để nguyên cho ai build từ thư mục Admin (lệnh đó giờ sẽ không chạy được, đúng như ghi trong đầu Dockerfile).

### Diff cho Oniichan duyệt Q17 (chỉ hai file trên đường production)

```diff
--- a/docker-compose.yml
+++ b/docker-compose.yml
   frontend:
     build:
-      context: ./RealEstateAdminApp
-      dockerfile: Dockerfile
+      # Context = GỐC repo (từ M9.2 Admin dùng npm workspaces: một lock ở gốc + package @stnd/crm-core ở packages/).
+      # Cái gì vào context do .dockerignore Ở GỐC quyết định (loại .env, .git, docs, backend...).
+      context: .
+      dockerfile: RealEstateAdminApp/Dockerfile
       args:
```

`RealEstateAdminApp/Dockerfile`: `git diff bc4ea17 HEAD -- RealEstateAdminApp/Dockerfile` (39 dòng; phần mã thật: thay `COPY package*.json ./ + RUN npm ci + COPY . .` bằng 5 dòng COPY manifest + 1 dòng `RUN npm ci ... --workspace...` + `COPY RealEstateAdminApp/` + `COPY packages/` + `WORKDIR`; hai dòng COPY ở stage nginx đổi đường dẫn nguồn). Đã giữ CRLF như file gốc nên diff chỉ có dòng thật sự đổi.

## 3. Số đo trước/sau (Docker build, máy Windows, mạng thật)

"Trước" = Dockerfile cũ ở commit `4835707` (còn lock riêng, build được), build từ thư mục Admin; "sau" = Dockerfile mới qua `docker compose build frontend` từ gốc.

| Số đo | Trước (`4835707`) | Sau (`M9.2b`) |
|---|---|---|
| Build lạnh (`--no-cache`, base image có sẵn) | **2 phút 00 s** (`npm ci` 61 s, 360 gói; build 53 s) | **1 phút 38 s** (`npm ci` 54 s, 433 gói; build 39 s). Lần lạnh đầu tiên chạy 2 phút 31 s (`npm ci` 103 s, dao động mạng) |
| Build lại sau khi chỉ đổi mã nguồn | không đo | **38,6 s**, lớp `npm ci` CACHED (đã thử thêm một file giả rồi xoá) |
| Context gửi lên daemon | (thư mục Admin) | **2,88 MB** (tách riêng 532 tệp: Admin `src` 433, `packages/` 79, 1 `package-lock.json`...) |
| Kích thước ảnh | 76 MB (`docker images`), nội dung 21.413.414 B | **75,9 MB**, nội dung 21.413.734 B (đổi +320 B, chỉ là `dist` + `nginx.conf`) |
| JS trong `assets/` | 1.409.372 B, 100 asset | **1.404.564 B** (−0,34%), 101 asset |
| CSS | 185.301 B | **184.791 B** (khớp số M9.2 mục 2; chênh `.prose` đã nêu ở D6 của `06`) |

Lưu ý khi so thời gian: lần đo "trước" đầu tiên (1 phút 04 s) dùng lại cache lớp `npm ci` nên không có giá trị; số lạnh 2 phút 00 s là số đo lại bằng `--no-cache`. Dao động mạng lớn (`npm ci` sau: 54 s, 57 s, 103 s ở các lần khác nhau).

**Bundle trong ảnh so với `vite build` cục bộ.** Build cục bộ trên Windows với CÙNG biến `VITE_*` như ảnh: JS **1.404.564 B** (bằng đúng ảnh), CSS **184.791 B**, 101 asset; so sánh nội dung 101 tệp sau khi chuẩn hoá tên băm: **0 tệp khác**. Tên băm của các chunk khác nhau (băm phụ thuộc đường dẫn `/app/...` so với `D:\...`), nên không so tên tệp được. Con số "~1.404 KB" của M9.2 (1.404.168 B, build mặc định không truyền biến) lệch +396 B so với 1.404.564 B: tôi đã tách nguyên nhân phần lớn (build cục bộ KHÔNG đặt `VITE_API_URL=/api/v1` sẽ nhúng `http://localhost:3000/api/v1`; JS cục bộ mặc định 1.404.434 B), nhưng không truy được hết 266 B còn lại so với số M9.2; không phải do Docker.

Ghi chú về lệnh cục bộ: Git Bash trên Windows tự đổi `/api/v1` thành `C:/Program Files/Git/api/v1` trong biến môi trường (lần đo đầu của tôi bị lệch 40 B vì vậy). Đặt `MSYS_NO_PATHCONV=1` khi build tay trên máy Windows. Docker không bị ảnh hưởng.

## 4. Chạy ảnh và kiểm tra phục vụ

Cách chạy: mạng Docker riêng `stnd-m92b-net` (đã xóa), container giả `backend` (nginx 1.27 trả `{"stub":"backend-ok"}` trên cổng 3000, alias mạng `backend`), ảnh Admin publish `127.0.0.1:18080` (tránh dev; không đụng cổng 80, 27017, 6379, 9000). Dùng ảnh gắn tag riêng `stnd-admin:m9-2b-test`. Không dùng `docker compose up` vì `depends_on: backend` sẽ kéo cả Mongo/Redis/MinIO.

| Kiểm tra | Kết quả |
|---|---|
| `GET /` | 200 `text/html`, 712 B, `index.html` trỏ đúng `/assets/index-C-ScEz42.js` |
| Asset JS (`/assets/index-C-ScEz42.js`) | 200 `application/javascript`, 827.157 B; gzip 274.442 B |
| Asset CSS | 200 `text/css` |
| Route SPA sâu (`/zz/deep/route`) | 200 `text/html` (fallback `index.html`) |
| Asset không tồn tại (`/assets/nope.js`) | 200 `text/html` (cũng fallback, hành vi cũ của `try_files`, không phải lỗi mới) |
| `/api/v1/health` qua nginx | 200, tới backend giả; `X-Forwarded-For` gửi kèm bị **ghi đè bằng IP nguồn thật** (`172.20.0.1`), `CF-Connecting-IP` giả bị bỏ qua (đúng thiết kế `set_real_ip_from`) |
| Body 5 MB / 7 MB tới `/api/` | 200 / **413** (giới hạn `6m` còn nguyên) |
| `nginx -t` trong container | thành công (trong mạng có `backend`) |
| Khởi động | `Up`, không lỗi log, `CMD nginx -g 'daemon off;'`, `EXPOSE 80` như cũ |

Không kiểm được: đăng nhập và luồng CRM thật (cần backend thật), đường Cloudflare Tunnel thật (IP tĩnh `10.213.77.250`), cổng 80 thật, healthcheck (compose không có healthcheck cho frontend từ trước), build bằng builder cũ không phải BuildKit.

**Phát hiện cũ, không phải do thay đổi này:** nginx **không khởi động** nếu hostname `backend` không phân giải được (`host not found in upstream`, tôi đã gặp khi chạy ảnh trơ trọi). Trong compose không sao vì `depends_on`, nhưng `docker run` ảnh Admin riêng lẻ cần mạng có alias `backend`.

## 5. Ảnh có sạch không (tiêu chí c)

Liệt kê hệ tệp ảnh (`docker export | tar -t`, 2.317 mục): **không có** `node_modules`, `RealEstateApp`, `expo`, `react-native`, `nativewind`, `package.json`, `package-lock.json`, `.env*`, `*.key`, `*.map`, mã `src`, `crm-core`, `design-tokens`. Các mục `.pem` duy nhất là 149 chứng chỉ CA hệ thống của ảnh `nginx:1.27-alpine`. `usr/share/nginx/html` có 107 mục: `index.html`, `50x.html` (của nginx), `favicon.svg`, `icons.svg`, `assets/` 101 tệp. Layer do tôi thêm chỉ có hai: `dist` (1,91 MB) và `nginx.conf` (20 kB).

Cách làm: stage builder đã **không cài** Expo/RN (npm chỉ cài cây của `RealEstateAdminApp` + `@stnd/crm-core`; 433 gói so với 1.131 gói của cả workspace); stage runtime chỉ copy `dist`.

**`.dockerignore` (tiêu chí d).** Thử bằng canary: tạo `.env`, `RealEstateAdminApp/.env.local`, `packages/crm-core/.env.production`, `deploy-canary.pem`, `RealEstateApp/App.tsx`, rồi build một Dockerfile chỉ `COPY . /ctx` và liệt kê: **cả 5 file canary không vào context** (chỉ `RealEstateApp/package.json` còn lại, đúng ý). Đã xoá canary. Build-arg `VITE_*` đều không bí mật (không đổi so với trước).

## 6. CI (tiêu chí e)

`.github/workflows/ci.yml`, kích hoạt `pull_request` và `push` lên `main`, `dev-m2`. `permissions: contents: read`, không secret, `concurrency` hủy lượt cũ, Ubuntu 24.04, `timeout-minutes`. Action ghim SHA commit của tag chính thức (đã tra qua API công khai của GitHub): `actions/checkout@3d3c42e5...` (v7.0.1), `actions/setup-node@949feb24...` (v7.1.0), `persist-credentials: false`, cache npm theo `package-lock.json`, Node theo `RealEstateAdminApp/.nvmrc` (24.15.0).

Job `verify` (mỗi bước đối chiếu lệnh tôi đã chạy):

| Bước CI | Đã chạy cục bộ (Windows, cây `npm ci` sạch từ lock gốc) | Đã chạy trên Linux glibc (`node:24-slim`, bản copy của HEAD) |
|---|---|---|
| `npm ci` (gốc) | 1.131 gói, 2 phút 40 s | 1.131 gói, 2 phút |
| `npm ls react react-dom @tanstack/react-query` + `check-single-versions.mjs` | exit 0; `react@19.1.0`, `react-dom@19.1.0`, `@tanstack/react-query@5.101.4`, mỗi gói một bản | đạt |
| Lint Admin (`oxlint`) | exit 0 (có cảnh báo `only-export-components`, cũ) | đạt |
| Lint crm-core (`oxlint -c RealEstateAdminApp/.oxlintrc.json packages/crm-core/src`) | exit 0 (có cảnh báo `no-loss-of-precision` trong test, cũ) | đạt |
| `tsc -b` (Admin) | exit 0 | đạt |
| `typecheck:e2e` (Admin) | exit 0 | đạt |
| `tsc -p` crm-core (mã + test) | exit 0 | đạt |
| `tsc -p` crm-core bằng **TypeScript 5.9.3** | exit 0 (đã xác nhận `tsc -v` = 5.9.3) | đạt |
| `vitest` Admin | 56 file, **480** test xanh | 480 xanh |
| `vitest` crm-core | 21 file, **222** test xanh | 222 xanh |
| `node --test` design-tokens | **12** xanh | 12 xanh |
| `npm run tokens:check` | "khớp index.css" | đạt |
| `vite build` Admin (`tsc -b && vite build`) | thành công, 101 asset | đạt |

Job `docker-admin` (thêm so với danh sách, rẻ và bắt đúng rủi ro R4): `docker build -f RealEstateAdminApp/Dockerfile .` với build-arg giống compose, rồi `docker create` + `docker export | tar -t` để kiểm có `index.html` + asset JS và **không** có `node_modules`/`RealEstateApp`/`.env*`. Lệnh kiểm đã chạy cục bộ trên ảnh test: đạt (cũng thử với dữ liệu giả có lỗi: regex bắt đúng). Không chạy container trong CI vì nginx cần host `backend`.

Điều tôi sửa khi tự đối chiếu: `npx --package=typescript@5.9.3 tsc` **vẫn chạy tsc 6.0.3 cục bộ** (đã đo), nên bước TS 5.9 cài riêng ra thư mục tạm rồi gọi thẳng `typescript/bin/tsc`; ban đầu cũng có `nginx -t` trong CI nhưng sẽ lỗi vì không có `backend`, đã bỏ.

**Hợp lệ của workflow:** YAML parse không lỗi (gói `yaml`), 2 job, 18 bước, quyền `contents: read`. `actionlint` **chưa chạy** (không tải thêm công cụ). Chưa chạy trên Actions thật, nên chưa biết: cache Actions, tên nhãn `ubuntu-24.04` còn hợp lệ, runner thật có bước nào chậm hơn 30 phút không.

Chưa có trong CI (đúng phạm vi M9.2b; làm cùng M9.3+): jest + `tsc` của `RealEstateApp`, `expo export`, `npx expo install --check`, test backend (lock riêng ngoài workspaces).

## 7. Backend không đổi (tiêu chí f)

`git diff --stat bc4ea17 HEAD` chỉ có 5 file: `.dockerignore`, `.github/workflows/ci.yml`, `RealEstateAdminApp/Dockerfile`, `docker-compose.yml`, `scripts/ci/check-single-versions.mjs`. `git diff bc4ea17 HEAD -- RealEstateBackendApp` rỗng (0 byte). Service `backend` vẫn `context: ./RealEstateBackendApp` + `.dockerignore` riêng của nó (không bị `.dockerignore` gốc ảnh hưởng).

## 8. Rollback (tiêu chí h)

- Mã: `git revert -m 1 <merge-commit-của-M9.2b>` (hoặc `git checkout bc4ea17 -- docker-compose.yml RealEstateAdminApp/Dockerfile`). Lưu ý: quay về trạng thái đó thì Admin lại **không build được** (đúng tình trạng sau M9.2); rollback thật cho production là giữ ảnh cũ.
- Vận hành (khuyến nghị làm TRƯỚC lần `up --build frontend` đầu tiên): `docker tag <project>-frontend:latest <project>-frontend:pre-m9-2b`; nếu lỗi: `docker tag <project>-frontend:pre-m9-2b <project>-frontend:latest && docker compose --env-file .env.docker up -d --no-build frontend`. (`<project>` = tên thư mục dự án compose, xem `docker images`.)
- Không có dữ liệu bị đụng: frontend không có volume; tên project compose và mạng không đổi.

## 9. Dọn dẹp và những gì còn lại

Đã xóa đúng thứ tôi tạo: container `stnd-m92b-admin`, `stnd-m92b-stub`; mạng `stnd-m92b-net`; ảnh `stnd-admin:m9-2b-test`, `stnd-admin:m9-2b-old`, `stnd-m92b-test-frontend`, `stnd-m92b-ci`, `stnd-m92b-ctx`; tệp `.env.docker` giả (giá trị thử, gitignore) trong worktree. Container Mongo/Redis/MinIO dev vẫn `Up (healthy)`, không đụng. Không dùng `docker system prune`. **Còn lại:** cache BuildKit và các lớp base (`node:20-alpine`, nginx) do build để lại; tệp tạm `m92b_*` trong thư mục `%TEMP%`; `node_modules` trong worktree (gitignore).

## 10. Điểm cần quyết hoặc lưu ý cho Oniichan

1. **Q17:** duyệt hai file trên đường production (mục 2). Đề xuất: merge, rồi tag ảnh cũ (mục 8), `up -d --build frontend`, kiểm đăng nhập thật một lần.
2. Dockerfile vẫn dùng `node:20-alpine` (giữ như trước) trong khi `.nvmrc` Admin là 24.15.0 và CI dùng Node 24. `npm` in 35 dòng `EBADENGINE` về devDependencies (jsdom, `@testing-library/jest-dom`, `concurrently` đòi Node 22+); **số dòng này y hệt bản cũ**, build không bị ảnh hưởng. Muốn thống nhất thì đổi base sang `node:24-alpine` ở một lần riêng (chưa làm vì nằm trên đường production).
3. `RealEstateAdminApp/.dockerignore` cũ nay vô hiệu (mục 2). Có thể xóa sau khi quyết định.
4. `docs/01_Infrastructure/06_Production_Deploy.md` không nhắc context build của frontend; lệnh `up --build frontend` không đổi nên không phải sửa.
5. Lock sinh trên Windows; `npm ci` đã chạy được trên Linux glibc (node:24-slim) và musl (node:20-alpine, tập con Admin). Chưa chạy trên runner Ubuntu thật của GitHub.

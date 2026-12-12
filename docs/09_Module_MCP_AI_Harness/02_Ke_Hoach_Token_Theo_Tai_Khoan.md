# Kế hoạch: token AI thuộc về tài khoản (thay "tài khoản AI" riêng)

Ngày lập: 2026-12-04 · Cập nhật 2026-12-08 (làm giao diện trước, xem nhóm đầu việc) · Trạng thái: **bản kế hoạch, chưa có mã** (Oniichan còn bổ sung kế hoạch, chưa bắt đầu làm) · Chờ Oniichan duyệt mục 6 (câu hỏi cần quyết).

## 1. Mục tiêu

Một tài khoản CRM tự quản lý nhiều token AI của riêng mình: thêm, sửa, xóa, bật/tắt. AI agent ngoài kết nối qua MCP bằng token đó thì **chạy với danh tính và quyền của chính tài khoản chủ token**, và mọi dấu vết (audit, nhật ký, đề xuất) ghi tên chủ token kèm nguồn AI.

Thay đổi nhỏ nhất đạt mục tiêu: **đổi chủ sở hữu của credential từ "user dịch vụ riêng" sang "user thật"**. MCP server và luồng đổi token `rem_...` lấy JWT ngắn hạn giữ nguyên.

## 2. Hiện trạng (đã đọc code)

| Phần | Hiện tại | File |
|---|---|---|
| Credential | gắn `serviceUserId`, mỗi credential tạo kèm 1 user dịch vụ (`isServiceAccount`) có role/nhóm riêng | `agent-credentials.service.ts`, `schemas/agent-credential.schema.ts` |
| Trạng thái | `ACTIVE` / `REVOKED` (một chiều, không xóa) | `agent-credential.constants.ts` |
| Đổi token | `exchangeAgentToken` tìm credential, nạp user dịch vụ, ký JWT có `agentCredentialId` + `agentScopes` | `auth.service.ts:223` |
| Chặn scope | `JwtAuthGuard` ép `x-client-type: ai`, `isAgentRequestAllowed` chặn route ghi ngoài scope; GET chỉ cần `READ` | `jwt-auth.guard.ts`, `agent-scope-policy.ts` |
| API quản lý | `/agent-credentials` chỉ Admin: list/create/rotate/revoke | `agent-credentials.controller.ts` |
| Giao diện | màn riêng "Tài khoản AI" (`/agent-credentials`, chỉ Admin) ở sidebar | `AgentCredentialsScreen.tsx`, `App.tsx:192`, `AppSidebar.tsx:130` |
| Menu cá nhân | `UserDropdown` có "Cài đặt thông báo" → `/notification-settings` | `components/header/UserDropdown.tsx:92` |
| Quản lý tài khoản | `UserManagementScreen` mỗi dòng có Sửa / Khóa | `screens/UserManagementScreen.tsx:406` |

## 3. Thiết kế đích

### 3.1 Dữ liệu (tương thích ngược, theo luật schema)

`AgentCredential`:
- Thêm `ownerId` (ObjectId → User, index). Đây là chủ token và là danh tính khi AI chạy.
- Trạng thái đổi thành `ACTIVE` / `DISABLED` (bật/tắt, đảo ngược được). Thêm `deletedAt` (xóa mềm). `revokedAt` bỏ khỏi luồng mới.
- Giữ `tokenHash` (`select:false`, unique), `tokenPrefix`, `scopes`, `expiresAt`, `rateLimit`, `lastUsedAt/Ip`, `name`, `description`.
- `serviceUserId` giữ tạm làm trường lịch sử (không dùng nữa), xóa ở bước dọn cuối.
- Ràng buộc: tối đa N token chưa xóa mỗi tài khoản (đề xuất N = 10), tên không trùng trong cùng chủ.

### 3.2 Quyền = quyền của chủ token ∩ scope của token

- `exchangeAgentToken` nạp **chủ token** từ DB (đang ACTIVE, chưa xóa, không phải `isServiceAccount`), lấy role hiện tại của chủ (không lấy role cũ lưu ở credential), ký JWT `sub = ownerId`, `roles` của chủ, kèm `agentCredentialId`, `agentScopes`.
- Phạm vi dữ liệu theo nhóm áp dụng y như chủ token vì mọi service CRM đã dựa trên `jwt.sub`.
- Scope (`READ`, `WRITE_CARE_LOG`, `PROPOSE`) chỉ **thu hẹp** thêm, không bao giờ nới quá quyền chủ. File 03 thêm scope `WRITE_APPOINTMENT` (agent tạo lịch hẹn ở bước hẹn gặp của workflow); màn Token AI phải liệt kê scope này, mặc định không chọn.
- Chủ bị khóa/xóa, đổi role, token bị tắt/xóa/hết hạn: không đổi được token nữa. JWT đã cấp còn sống tối đa `AGENT_ACCESS_EXPIRES_IN` (10 phút), giữ nguyên hành vi hiện tại.

### 3.3 Chặn token AI chạm vào chỗ không thuộc MCP (rủi ro mới)

Trước đây user dịch vụ chỉ là MANAGER/STAFF nên không với tới route Admin. Nay chủ token có thể là Admin, và GET chỉ cần `READ`, nên token AI của Admin sẽ đọc được `/users`, audit log, v.v. Cách xử lý:
- Chính sách agent đổi từ "mọi GET" sang **danh sách route cho phép** (bảng như `AGENT_WRITE_ROUTES`), lấy từ bề mặt MCP đang dùng (`RealEstateMcp/scripts/verify-surface.mjs`, `openapi.snapshot.json`).
- Cấm cứng với JWT agent: route quản lý token (`/me/agent-tokens*`, `/users/:id/agent-tokens*`), `/auth/*`, quản lý user/team, (luồng đề xuất AI đã bỏ, xem nhóm E).
- Có test khóa: mỗi route Admin-only phải bị từ chối với JWT agent (mở rộng `admin-only-non-crm.audit.spec.ts`).

### 3.4 Audit và dấu vết

- Audit vẫn ghi actor = chủ token, nguồn = `AI` (guard đã ép). Thêm `agentCredentialId` và tên token vào bản ghi audit (trường mới, mặc định `null`) để biết **token nào** làm.
- Hiển thị nhật ký: "Tên chủ (qua AI: tên token)". Bản ghi AI cũ do user dịch vụ tạo vẫn hiển thị như cũ.
- Hạn mức gọi đã khóa theo `agentCredentialId`, giữ nguyên.
- Quản lý token cũng ghi audit: `AGENT_CREDENTIAL_CREATED/UPDATED/ENABLED/DISABLED/DELETED/ROTATED` (không bao giờ ghi token hay hash).

### 3.5 API

| Route | Ai gọi | Việc |
|---|---|---|
| `GET /me/agent-tokens` | chủ tài khoản | danh sách `{ data, meta }` (chỉ tiền tố) |
| `POST /me/agent-tokens` | chủ | tạo, token hiện một lần; `Idempotency-Key`; transaction credential + audit |
| `PATCH /me/agent-tokens/:id` | chủ | sửa tên, mô tả, scope, hạn dùng, hạn mức |
| `POST /me/agent-tokens/:id/rotate` | chủ | xoay token (giữ) |
| `POST /me/agent-tokens/:id/enable` · `/disable` | chủ | bật/tắt |
| `DELETE /me/agent-tokens/:id` | chủ | xóa mềm |
| `/users/:userId/agent-tokens` (cùng bộ trên) | **Admin** | quản lý token của tài khoản khác; audit ghi rõ Admin thao tác |

Một service duy nhất nhận `ownerId`; hai controller mỏng (`me`, `admin`) cùng gọi. Chỉ chủ token (hoặc Admin) thấy/sửa token đó; token người khác trả 404, không 403, để không dò được. Lỗi ném `BusinessException` + `ErrorCode`.

### 3.6 Giao diện (Admin App)

- **Menu cá nhân góc phải trên**: thêm mục **"Token AI"** ngay dưới "Cài đặt thông báo" (`UserDropdown.tsx`), đến `/account/ai-tokens`. Hiện cho tài khoản có vai trò CRM (cùng điều kiện với "Cài đặt thông báo").
- **Màn quản lý token** dùng chung một component `AiTokenManager` nhận `userId` hoặc `me`: bảng token (tên, tiền tố, scope, hạn, lần dùng gần nhất, trạng thái), nút Thêm / Sửa / Xoay / Bật-Tắt / Xóa, hộp thoại hiện token một lần kèm nút sao chép. React Query (không `useEffect`), Skeleton khi tải, Optimistic UI cho bật/tắt.
- **Quản lý tài khoản (Admin)**: mỗi dòng `UserManagementScreen` thêm nút **"Token AI"** → `/users/:id/ai-tokens` dùng cùng component, có tiêu đề "Token của {tên}".
- **Bỏ** màn "Tài khoản AI" riêng và mục sidebar (`/agent-credentials`). Nếu sau này Admin cần xem tổng thể, thêm cột/bộ lọc ở trang này, không dựng màn mới.
- Đồng bộ sang prototype `stnd-crm-unified` (màn, route, mock handler).
- `isServiceAccount` trong `UserManagementScreen` (huy hiệu) giữ đến khi hết user dịch vụ cũ.

## 4. Đầu việc

Mỗi việc kết thúc bằng một kiểm chứng; làm tuần tự, commit cục bộ theo từng nhóm.

**Thứ tự mới (Oniichan, 2026-12-08): làm giao diện trước.** Màn của file này (Token AI ở menu cá nhân, Token AI trong Quản lý tài khoản, gỡ "Tài khoản AI" và "Đề xuất của AI") nằm trong **Đợt UI U6** của file 03, làm trên prototype `stnd-crm-unified` với dữ liệu giả để Oniichan duyệt **trước khi** làm nhóm E, A. Sau khi duyệt: E rồi A (backend), rồi B chuyển giao diện từ prototype sang Admin App và nối API thật (B7 chỉ còn là đồng bộ ngược nếu Oniichan chỉnh).

**A. Backend nền (làm trước, FE phụ thuộc)**
- A1. Schema `AgentCredential`: thêm `ownerId`, `deletedAt`, trạng thái `DISABLED`; index `{ownerId, deletedAt}`. Kiểm: test schema/integration tạo được, dữ liệu cũ vẫn đọc được.
- A2. Viết lại `AgentCredentialsService` nhận `ownerId`: list/create/update/rotate/enable/disable/delete, bỏ tạo user dịch vụ và việc thêm `managerIds`. Transaction + audit + giới hạn N token + tên không trùng. Kiểm: integration spec mới (thay `agent-credentials.integration.spec.ts`).
- A3. Hai controller `me` và `admin` (Admin đọc role theo DB như `AdminOnly`), DTO mới, `Idempotency-Key` khi tạo, Swagger. Kiểm: spec controller, token người khác → 404.
- A4. `exchangeAgentToken`: dùng chủ token (ACTIVE, chưa xóa, role hiện tại), từ chối chung một thông báo. Kiểm: `auth.service.spec.ts` (chủ bị khóa, đổi role, token tắt/xóa/hết hạn).
- A5. Chính sách agent: danh sách GET cho phép + cấm cứng route quản trị/token (mục 3.3). Kiểm: `agent-scope-policy.spec.ts`, `jwt-auth.guard.spec.ts`, `admin-only-non-crm.audit.spec.ts`.
- A6. Audit: thêm `agentCredentialId` + tên token vào bản ghi, mã hành động mới. Kiểm: integration CRM (`crm-ai-reminders`) khẳng định actor = chủ, nguồn AI, có credentialId.
- A7. (Bỏ: không còn luồng đề xuất AI, xem nhóm E.)
- A8. Di chuyển dữ liệu (mục 6, câu 1): script có `--dry-run`, chạy được lặp lại, chạy cả bước deploy 10/20/90 theo quy ước nâng DB.

**B. Admin App**
- B1. API client + type + hook React Query cho `/me/agent-tokens` và `/users/:id/agent-tokens`.
- B2. Component `AiTokenManager` (bảng, hộp thoại tạo/sửa, hiện token một lần, Skeleton, Optimistic UI) + test vitest.
- B3. Mục "Token AI" ở `UserDropdown` + route `/account/ai-tokens` (guard theo vai trò CRM).
- B4. Nút "Token AI" ở `UserManagementScreen` + route `/users/:id/ai-tokens` (Admin).
- B5. Xóa `AgentCredentialsScreen`, route `agent-credentials`, mục sidebar, API/type cũ (migrate caller rồi xóa trong cùng đợt).
- B6. Hiển thị "qua AI: tên token" ở nhật ký/audit.
- B7. Đồng bộ toàn bộ B1–B6 sang `stnd-crm-unified` (màn, route, mock `agentCredentials.ts`).

**E. Gỡ tính năng "Đề xuất của AI" (quyết định 2026-12-04: không thuộc thiết kế của Oniichan; làm TRƯỚC nhóm A để A không phải xử lý nó)**
- E1. Backend: xóa module `crm/agent-proposals` (service, controller, schema, DTO, mapper, constants, errors, payload util + 4 spec), `crm-agent-proposals.integration.spec.ts`, đăng ký ở `crm.module.ts`. Xóa các mã chỉ đề xuất dùng: `AGENT_PROPOSAL_*` (error-codes), `PROPOSAL_*` + `AGENT_PROPOSAL` (crm-audit.constants), `AI_PROPOSAL_CREATE` (rate limit). Gỡ route `POST /crm/agent-proposals` khỏi `agent-scope-policy.ts` (và spec). **Giữ** scope `PROPOSE` vì còn dùng cho nhắc việc AI (`POST /crm/reminders`); không đổi tên để khỏi vỡ token/tài liệu (cân nhắc đổi tên ở đợt khác).
- E2. Trả lại các hook do tính năng này thêm vào dịch vụ lõi (tham số nối `proposalId` vào audit, `CustomerCriteriaService` export...): `appointments-write.service.ts`, `appointments.service.ts`, `customer-criteria.service.ts`, `customer-status-change.service.ts`, `customers.module.ts`, `backend-structure.audit.spec.ts`.
- E3. MCP: bỏ 3 tool `propose_*` và `list_proposals`, `propose-tools.test.ts`, cập nhật `registry.test.ts`, `execute.test.ts`, `verify-surface.mjs`, `openapi.snapshot.json`, mô tả `package.json`; sửa README (mục "Tool đề xuất"), skill `realestate-crm-care`, doc `01_Ke_Hoach_MCP_Server.md`.
- E4. Admin App + `stnd-crm-unified`: xóa `AgentProposalsScreen`, `PendingProposalsBadge`, `PendingProposalsNotice`, `agentProposals.api`, type `agentProposal`, `agentProposalText`, mock handler, e2e `agent-proposals.spec.ts`; bỏ route/mục sidebar/huy hiệu/thông báo ở chi tiết khách.
- E5. Dữ liệu: collection `agent_proposals` chỉ có ở dev (production chưa deploy), bỏ mặc kệ hoặc drop tay trên dev; không cần migration.
- **Trạng thái nhóm E: ĐÃ LÀM (2026-12-09).** Backend + MCP gỡ bằng `git revert -n 4698532` (tự gộp sạch, các file chung không bị sửa sau đó ngoài README/skill/doc, sửa tay), Admin App bằng `git apply -R` phần `RealEstateAdminApp` của `2667d3b`; prototype đã gỡ từ U6 (grep sạch). `verify-surface.mjs` chưa chạy trên backend thật vì cần Docker (Redis + MinIO), chỉ kiểm cú pháp; `registry.test.ts` vẫn khóa bề mặt (21 tool). Collection `agent_proposals` ở dev để nguyên (E5).
- Cách làm nhanh (đã dò, chưa chạy): ngoài README/skill/docs, mọi file backend + MCP chưa bị sửa kể từ commit `4698532`, và mọi file Admin/prototype chưa bị sửa từ `2667d3b`, nên có thể khôi phục các file dùng chung về bản trước hai commit đó thay vì sửa tay, rồi xóa phần mới. Kiểm bằng: jest `src/common`, test MCP + `verify-surface`, tsc + vitest Admin/prototype, rồi `verify-realestate-admin`.

**C. MCP và tài liệu**
- C1. `RealEstateMcp`: không đổi logic token (phần gỡ đề xuất ở E3). Cập nhật `README.md`, `openapi.snapshot.json`, `verify-surface.mjs` (chạy lại, bề mặt không được mất tool). Lưu ý cây làm việc hiện có sửa dở ở `RealEstateMcp/README.md`, `Dockerfile`, `.dockerignore`: gộp, không ghi đè.
- C2. Cập nhật skill `realestate-crm-care` và tài liệu `01_Ke_Hoach_MCP_Server.md` (mô hình mới, quyền = chủ token ∩ scope).
- C3. Hướng dẫn người dùng: tạo token ở đâu, scope nghĩa là gì, xoay/tắt khi lộ.

**D. Kiểm chứng và dọn**
- D1. Chạy `verify-realestate-admin` (stack e2e cô lập): đăng nhập, tạo token ở menu cá nhân, đổi token qua API bằng token đó, gọi một route CRM, kiểm audit hiện đúng chủ + nguồn AI, tắt token rồi đổi lại bị từ chối; Admin vào token của người khác. Viết lại `e2e/specs/agent-credentials.spec.ts`.
- D2. Lint + test BE/FE/MCP đủ bộ trước commit; `/deslop` trước commit.
- D3. Dọn: bỏ trường `serviceUserId`, bỏ nhánh `isServiceAccount` khi không còn user dịch vụ (đợt riêng, sau khi D1 đạt).

## 5. Ngoài phạm vi

`RealEstateApp` (cấm đụng); đổi cơ chế JWT/đăng nhập thường; thêm scope mới; giai đoạn 2 Zalo; ghi/restore production.

## 6. Quyết định đã chốt (Oniichan, 2026-12-04)

1. **Production chưa deploy tính năng MCP/token AI** nên không có token nào ngoài dev. Không di chuyển dữ liệu: tắt credential cũ trên dev, tạo lại bằng mô hình mới. Việc A8 thu gọn còn một script dev nhỏ (có `--dry-run`) đánh dấu credential cũ là xóa mềm; không cần bước di chuyển ở chuỗi deploy.
2. **Tối đa 10 token chưa xóa mỗi tài khoản.**
3. **Vai trò có token**: mọi tài khoản có vai trò CRM (Admin/Manager/Staff). Admin xem/sửa token của người khác, Manager thì không.
4. **Bỏ hẳn màn "Tài khoản AI" tổng thể.** Không dựng màn xem tất cả token; Admin vào từng tài khoản.

Vì production chưa có credential cũ, bước D3 (bỏ `serviceUserId`, nhánh `isServiceAccount`) có thể làm ngay trong cùng đợt thay vì đợt riêng, sau khi D1 đạt.

## 7. Rủi ro chính

- Token của Admin mạnh hơn nhiều so với user dịch vụ cũ: giảm bằng mục 3.3 (danh sách route cho phép) và test khóa.
- Đổi role/khóa chủ token có hiệu lực chậm tối đa 10 phút (JWT đã cấp): giữ hành vi hiện tại, ghi rõ trong tài liệu.
- Mất ngữ cảnh "AI nào làm": giảm bằng `agentCredentialId` + tên token trong audit.

## 8. Kết quả kiểm chứng cuối (2026-12-09)

- [x] D1 `verify-realestate-admin`: cả bộ e2e 113/113 trên stack cô lập, gồm `f1-auth` 12, `agent-credentials` 4, `workflow-care` 7 (ca WF-07 mới: token có `WRITE_APPOINTMENT` -> lịch hẹn có nhãn "Tạo bởi AI" + thông báo), commit `f004899`.
- [x] D2 bảo mật: token agent không với tới route quản trị/token/`/crm/workflows`: unit `agent-scope-policy.spec.ts`, integration "JWT agent không tự quản lý token" (403 `AGENT_SCOPE_DENIED`) và e2e WF-07 (401/403/404 trên 4 route, chạy thật). Chủ token bị hạ khỏi vai trò CRM thì lần đổi kế tiếp bị 401 cùng thông điệp chung: test mới `1ee5e9a`. JWT đã cấp trước khi đổi vai trò vẫn sống tối đa 10 phút (đúng mục 7, không đổi).
- [x] C1, C2 MCP: `npm test` 125/125, lint sạch, `verify:e2e` đạt toàn bộ; README (24 tool, scope gồm `WRITE_APPOINTMENT`, token thuộc tài khoản) và skill `realestate-crm-care` đã đúng, không cần sửa; `openapi.snapshot.json` chỉ giữ method + path + tên query nên không đổi khi thêm `aiSource`/`workflowName`.
- [ ] D1 phần production: chưa làm, chờ Oniichan (không có token AI nào ngoài dev, xem mục 6.1).

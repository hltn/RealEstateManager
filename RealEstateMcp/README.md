# RealEstateMcp

MCP server (Model Context Protocol) cho phép AI harness (Dify, Claude Code) **đọc** dữ liệu CRM của Real Estate Manager
thông qua REST API của `RealEstateBackendApp`. Hiện có 20 tool đọc (gồm `list_proposals`) và **năm tool ghi**: `create_care_log`
(ghi một dòng nhật ký chăm sóc cho khách), `create_reminder` (nhắc một nhân viên về một khách, không ghi gì lên khách) và ba tool
**đề xuất** `propose_customer_status_change`, `propose_customer_criteria_change`, `propose_appointment` (AI chỉ tạo đề xuất,
nhân viên xác nhận thì khách hay lịch hẹn mới đổi). Không có DELETE, PUT, PATCH, và không có tool xác nhận/từ chối đề xuất.

Gói này là anh em với `RealEstateBackendApp`, không đụng vào backend hay `RealEstateApp`. Nó chỉ là một client của
backend: mọi quyền hạn vẫn do backend quyết định theo user dịch vụ của Agent credential.

## Cách hoạt động

```
AI harness --MCP--> RealEstateMcp --HTTP + JWT ngắn hạn--> Backend (/api/v1)
   (token rem_...)       |  đổi rem_... lấy JWT (cache, làm mới trước 30 giây)
                         |  luôn gửi X-Client-Type: ai (audit ghi nguồn AI)
                         '--> lọc đầu ra (sanitize) trước khi trả cho AI
```

- Mỗi người dùng/harness có **một Agent credential riêng** (`POST /api/v1/agent-credentials`, chỉ Admin). Token dạng
  `rem_...` hiện đúng một lần lúc tạo. Không có token dùng chung toàn cục.
- Tool khai báo trong một bảng duy nhất `src/tools.ts` (tên, mô tả, scope, GET, đường dẫn, tham số zod). Một hàm thực thi
  chung `src/execute.ts` chạy mọi tool. Tool viết tay, không sinh tự động từ OpenAPI.
- Tool đọc cần scope `READ`, `create_care_log` cần `WRITE_CARE_LOG`, `create_reminder` và `propose_*` cần `PROPOSE`; credential thiếu scope thì tool trả lỗi
  `MCP_SCOPE_DENIED` mà không gọi backend.

## Danh sách tool (25: 20 đọc + 5 ghi)

| Nhóm | Tool | Route backend |
|---|---|---|
| Khách hàng | `list_customers`, `count_customers`, `get_customer` | `/crm/customers`, `/crm/customers/list-counts`, `/crm/customers/:id` |
| | `get_customer_persona`, `get_customer_history`, `get_care_team` | `/crm/customers/:id/persona`, `/histories`, `/care-team` |
| | `list_customer_assignees` | `/crm/customer-assignees` |
| Nhật ký chăm sóc | `list_care_logs` | `/crm/customers/:id/care-logs` |
| Lịch hẹn, việc | `list_appointments`, `get_appointment`, `get_daily_tasks`, `get_daily_tasks_summary` | `/crm/appointments`, `/crm/appointments/:id`, `/crm/daily-tasks`, `/crm/daily-tasks/summary` |
| Đề xuất | `list_proposals` (đọc lại các đề xuất của AI và trạng thái) | `/crm/agent-proposals` |
| Dự án | `list_projects`, `get_project` | `/crm/projects`, `/crm/projects/:id` |
| Danh mục | `list_areas`, `list_lead_sources`, `list_customer_statuses`, `list_contact_results`, `list_tags` | `/crm/areas`, `/crm/lead-sources`, `/crm/customer-statuses`, `/crm/contact-results`, `/crm/tags` |
| **Ghi** | `create_care_log` (scope `WRITE_CARE_LOG`) | `POST /crm/customers/:id/care-logs` |
| **Ghi** | `create_reminder` (scope `PROPOSE`) | `POST /crm/reminders` |
| **Đề xuất** | `propose_customer_status_change`, `propose_customer_criteria_change`, `propose_appointment` (scope `PROPOSE`) | `POST /crm/agent-proposals` |

## Tool ghi `create_care_log`

Ghi một dòng nhật ký chăm sóc cho khách. Tham số: `id` (khách), `content` (1-5000 ký tự, bắt buộc), `contactChannel`
(bắt buộc), `occurredAt` (ISO, tùy chọn), `contactResultCode` (tùy chọn), `idempotencyKey` (tùy chọn). Mô tả tool dặn
mô hình: ghi rõ trong `content` đây là **bước nào của quy trình chăm sóc** và **nhân viên nào** liên quan, **không đưa
mật khẩu, token hay bí mật**, và nhật ký **không sửa, không xóa được** nên phải viết đúng ngay lần đầu. Nội dung chứa
chuỗi giống token `rem_...` hoặc JWT bị chặn trước khi gọi backend.

**Ai là tác giả.** Nhật ký ghi tác giả là **user dịch vụ của credential** (hiện tên `serviceUserDisplayName`), và dòng
audit `CARE_LOG_CREATED` có nguồn `AI`, actor là user dịch vụ đó. Tác giả do backend lấy từ JWT, AI không tự khai
được. Nguồn `AI` chỉ gán cho JWT của Agent credential: đăng nhập web thường mà gửi `X-Client-Type: ai` vẫn bị ghi là `WEB`.

**Chống ghi trùng (idempotency).** Mọi lần gọi đều gửi header `X-Idempotency-Key`:
- Không truyền `idempotencyKey`: MCP tự sinh một UUID cho mỗi lần gọi tool; mọi lần retry bên trong lần gọi đó dùng lại
  đúng khóa này, nên rớt mạng giữa chừng không tạo hai bản ghi.
- Truyền `idempotencyKey` (8-100 ký tự `A-Za-z0-9._:-`): giữ nguyên. Harness nên truyền khóa riêng cho mỗi ý định ghi
  và dùng lại đúng khóa đó khi tự thử lại. Cùng khóa, cùng khách, cùng user dịch vụ thì backend trả lại kết quả đã ghi
  (coi là thành công), không tạo bản mới.
- Backend nhớ kết quả **5 phút** và chỉ nhớ lần thành công. Sau 5 phút cùng khóa sẽ ghi bản mới. Nếu một lời gọi cùng
  khóa đang chạy dở, backend trả 409 `IDEMPOTENCY_IN_PROGRESS`: hãy gọi lại sau với đúng khóa đó.
- Tool trả kết quả lỗi thì khóa tự sinh không được trả về; muốn thử lại an toàn sau lỗi mạng hoặc 5xx, harness hãy tự
  truyền `idempotencyKey` ngay từ đầu.

**Cần Admin thiết lập gì để AI ghi được** (đã kiểm chứng trên stack e2e):
1. Tạo credential với `scopes: ["READ", "WRITE_CARE_LOG"]` (`READ` cần để đọc lại nhật ký bằng `list_care_logs`).
   Credential chỉ có `WRITE_CARE_LOG` ghi được nhưng không đọc được gì.
2. User dịch vụ phải **nằm trong phạm vi của khách** theo luật CRM: là Quản lý của nhóm của khách (có trong `managerIds`
   của nhóm), **hoặc** nằm trong care team của khách (`POST /api/v1/crm/customers/:id/care-team/members`), **hoặc** là
   người tạo khách. Chỉ khai `teamIds` (làm thành viên nhóm) là **chưa đủ**: backend trả 404 `CUSTOMER_NOT_FOUND`.
   STAFF hay MANAGER ngoài phạm vi đều nhận 404 này và MCP chuyển nguyên lỗi.
3. Backend tự ép scope (claim `agentScopes` trong JWT, bảng `agent-scope-policy.ts`): gọi thẳng REST bằng JWT thiếu scope cũng bị 403 `AGENT_SCOPE_DENIED`.

## Tool ghi `create_reminder`

Giai đoạn 1 của chăm sóc khách bằng AI: AI chỉ **nhắc nhân viên**. Tool tạo một nhắc việc gửi cho **một** nhân viên về
một khách vào giờ `remindAt`; **không** tạo nhật ký chăm sóc, **không** sửa khách, **không** nhắn tin cho khách. Tham số:
`customerId`, `assigneeUserId`, `message` (1-300 ký tự, một dòng văn bản thuần, chứa token bị chặn), `remindAt` (ISO 8601 UTC,
ở tương lai, không quá 90 ngày), `idempotencyKey` (tùy chọn, cùng ngữ nghĩa như `create_care_log`).

- Cần scope `PROPOSE`; **không cần** `READ`. Backend tự chặn theo scope: JWT không có `PROPOSE` gọi `POST /crm/reminders`
  nhận 403 `AGENT_SCOPE_DENIED`, và JWT chỉ có `PROPOSE` không gọi được route nào khác.
- Người nhận phải thuộc care team của khách (hoặc là Quản lý nhóm chủ), đang hoạt động, không phải tài khoản dịch vụ;
  nếu không backend trả 400 `USER_NOT_ASSIGNABLE`. User dịch vụ phải thấy được khách (như `create_care_log`), nếu không là 404.
- Nhắc đi qua đường nhắc việc sẵn có: khi đến giờ, bộ gửi nhắc ghi thông báo cho người nhận qua `NotificationDispatcher`;
  nội dung thông báo ghi rõ nguồn AI (tên user dịch vụ). Bản ghi nhắc có `source: AI`, `createdById`, `createdByName`, và audit
  `REMINDER_CREATED` có nguồn `AI`.
- Giới hạn: tối đa 3 nhắc AI đang chờ cho cùng (khách, người nhận) (409 `AI_REMINDER_LIMIT_EXCEEDED`); tối đa 20 yêu cầu mỗi
  giờ cho mỗi credential (429 `RATE_LIMITED`).

## Tool đề xuất `propose_*` và `list_proposals`

Giai đoạn 3: AI **đề xuất**, **nhân viên thật xác nhận**. Ba tool `propose_customer_status_change` (đổi tình trạng khách),
`propose_customer_criteria_change` (cập nhật tiêu chí nhu cầu, động lực, tài chính, thời điểm) và `propose_appointment` (tạo lịch
hẹn) đều gọi cùng một route `POST /crm/agent-proposals`. Chúng **chỉ ghi một bản đề xuất ở trạng thái `PENDING`**: khách và lịch
hẹn **không đổi** cho tới khi một nhân viên bấm xác nhận trong Admin App (`POST /crm/agent-proposals/:id/confirm`, chỉ nhận JWT
của người dùng). **MCP không có tool xác nhận hay từ chối**, và backend cũng chặn JWT Agent gọi hai route đó (403 `AGENT_SCOPE_DENIED`).

Tham số chung: `customerId`, `reason` (1-500 ký tự, lý do để nhân viên duyệt, chứa token bị chặn), `idempotencyKey` (tùy chọn, như `create_care_log`).
Mỗi tool nhận đầu vào **phẳng**; MCP tự gói thành `{ kind, customerId, payload, reason }` cho backend (AI không tự đặt `kind`):
- `propose_customer_status_change`: `statusCode`, `version` (version khách AI vừa đọc qua `get_customer`).
- `propose_customer_criteria_change`: `version` và ít nhất một trong `demand`, `motivation`, `finance`, `timing` (`{ isDone, description }`).
- `propose_appointment`: `type` (`SITE_VISIT`, `MEETING`, `DEPOSIT_CONTRACT`, `CALLBACK`, `OTHER`), `startAt` (ISO 8601), tùy chọn `endAt`, `title`, `location`, `note`, `assigneeIds`, `projectCode`.
- `list_proposals` (scope `READ`): lọc `status`, `kind`, `customerId`, `page`, `limit`; để AI biết đề xuất nào đang chờ, đã duyệt, bị từ chối, hết hạn hay lỗi.

Quy tắc phía backend (MCP chuyển nguyên lỗi): cần scope `PROPOSE` (JWT thiếu scope gọi thẳng REST nhận 403 `AGENT_SCOPE_DENIED`);
user dịch vụ phải thấy được khách (nếu không 404 `CUSTOMER_NOT_FOUND`); payload sai 400 `VALIDATION_FAILED`; version cũ 409
`VERSION_CONFLICT`; tối đa 3 đề xuất đang chờ cho cùng (khách, loại) (409 `AGENT_PROPOSAL_LIMIT_EXCEEDED`); tối đa 20 yêu cầu mỗi giờ cho
mỗi credential (429 `RATE_LIMITED`). Đề xuất hết hạn sau 7 ngày. Khi nhân viên xác nhận, backend dùng **quyền của nhân viên đó**
(lịch hẹn có người tạo là người xác nhận); nếu lúc đó khách đã đổi và không còn hợp lệ, đề xuất chuyển `FAILED` kèm mã lỗi.
Hợp đồng đầy đủ cho Admin App nằm ở `docs/09_Module_MCP_AI_Harness/01_Ke_Hoach_MCP_Server.md`.

## Biến môi trường

| Biến | Chế độ | Ý nghĩa | Mặc định |
|---|---|---|---|
| `AGENT_TOKEN` | stdio | Token `rem_...` của credential (bắt buộc) | không có |
| `BACKEND_URL` | cả hai | URL gốc API của backend | `http://localhost:3100/api/v1` |
| `BACKEND_TIMEOUT_MS` | cả hai | Timeout mỗi lời gọi backend | `10000` |
| `MCP_HTTP_HOST` | http | Địa chỉ lắng nghe | `127.0.0.1` |
| `MCP_HTTP_PORT` | http | Cổng lắng nghe | `3200` |

Chế độ HTTP không đọc `AGENT_TOKEN`: token lấy từ header `Authorization: Bearer rem_...` của từng request.

## Chạy

```bash
npm install
npm run build

# stdio (Claude Code chạy như tiến trình con)
AGENT_TOKEN=rem_xxx BACKEND_URL=http://localhost:3100/api/v1 npm run start:stdio

# Streamable HTTP không trạng thái, endpoint POST http://127.0.0.1:3200/mcp, kiểm tra sống tại GET /healthz
BACKEND_URL=http://localhost:3100/api/v1 npm run start:http
```

Lệnh khác: `npm test` (vitest, chạy offline), `npm run lint` (eslint + tsc), `npm run sync:openapi`,
`npm run verify:e2e` (xem phần Kiểm chứng).

## Cấp credential cho AI

1. Admin đăng nhập, gọi `POST /api/v1/agent-credentials` với `name`, `serviceUserDisplayName`, `role` (`STAFF` hoặc
   `MANAGER`), `teamIds`, `scopes` (`["READ"]` cho AI chỉ đọc, thêm `"WRITE_CARE_LOG"` để cho phép ghi nhật ký, `"PROPOSE"` để cho phép nhắc việc và đề xuất). Lưu `token` trả về ngay, sẽ không xem lại được.
2. Quyền dữ liệu của AI đúng bằng quyền của user dịch vụ đó. Lưu ý đã gặp khi chạy thật: `role: MANAGER` cùng `teamIds`
   chỉ làm user dịch vụ thành **thành viên** nhóm. Muốn AI thấy khách của cả nhóm, Admin phải thêm user dịch vụ
   (`serviceUserId` trong response) vào `managerIds` của nhóm (`PATCH /api/v1/teams/:id`, gửi đủ danh sách Quản lý). Nếu
   không, `list_customers` trả danh sách rỗng.
3. Thu hồi: `POST /api/v1/agent-credentials/:id/revoke`. Lần đổi token kế tiếp bị 401. JWT đã cấp trước đó còn sống tối
   đa `AGENT_ACCESS_EXPIRES_IN` của backend (mặc định 10 phút).

## Nối vào harness
Skill hướng dẫn AI dùng bộ tool này (chọn tool, quy tắc, xử lý lỗi, quy trình mẫu): `skills/realestate-crm-care/SKILL.md`.
Với Claude Code chép thư mục đó vào `~/.claude/skills/` hoặc `.claude/skills/` của dự án dùng AI; với Dify dán nội dung vào system prompt của agent.

**Claude Code** (stdio), thêm vào `.mcp.json` hoặc `claude mcp add`:

```json
{
  "mcpServers": {
    "real-estate": {
      "command": "node",
      "args": ["D:/Jobs/RealEstateManager/RealEstateMcp/dist/stdio.js"],
      "env": {
        "AGENT_TOKEN": "rem_...",
        "BACKEND_URL": "http://localhost:3100/api/v1"
      }
    }
  }
}
```

Không commit file `.mcp.json` có token thật.

**Dify** (Streamable HTTP): thêm MCP server với URL `http://<máy chạy http.js>:3200/mcp` và header
`Authorization: Bearer rem_...`. Mặc định server chỉ bind `127.0.0.1`; nếu Dify nằm ở máy khác phải đặt
`MCP_HTTP_HOST` và tự đặt lớp TLS/mạng riêng phía trước, vì token đi trong header. Gói này đã kiểm chứng giao thức bằng
SDK client chính thức; chưa thử với giao diện Dify thật (xem phần chưa kiểm chứng trong báo cáo).

### Địa chỉ công khai dạng `https://<domain>/mcp` (dev và production giống nhau)

AI không gọi cổng 3200 trực tiếp: `/mcp` nằm cùng domain với web admin và đi qua lớp proxy sẵn có.

| Môi trường | Đường đi |
|---|---|
| Production/staging | Cloudflare → `cloudflared` → nginx của `frontend` (`location = /mcp`, biến `MCP_UPSTREAM`, mặc định `http://mcp:3200`) → service `mcp` (compose profile `mcp`) → `backend:3000/api/v1` |
| Dev | Cloudflare → `cloudflared` → Vite (proxy `^/mcp$` sang `localhost:3200`) → `node dist/http.js` trên máy host → `localhost:3000/api/v1` |

- Production: dựng image `docker build -t realestatemanager-mcp:current RealEstateMcp`, rồi `docker compose --profile mcp up -d mcp`. Không có profile `mcp` thì nginx vẫn chạy, `/mcp` trả 502.
- Nginx tắt buffer cho `/mcp` (luồng SSE), body tối đa 1 MB, timeout đọc 300 giây. Cổng 3200 không publish ra host.
- Token vẫn nằm trong header `Authorization` của từng request; nginx chỉ chuyển tiếp, backend vẫn tự kiểm scope.
- Chưa có trong chuỗi phát hành (`release.sh`, `deploy.sh`): image `mcp` hiện phải dựng tay trên máy chủ.

## Quy tắc an toàn

- Kiểu `ToolDef` chỉ cho hai dạng: tool đọc (`GET` + `READ`) và tool ghi (`POST` + `WRITE_CARE_LOG` hoặc `PROPOSE` + `idempotent: true`).
  DELETE/PUT/PATCH không biểu diễn được (test `@ts-expect-error` khóa), và tool ghi mới phải được thêm vào danh sách cho
  phép trong `test/registry.test.ts` thì test mới qua.
- Annotation MCP: tool đọc `readOnlyHint: true`; `create_care_log`, `create_reminder` và ba tool `propose_*` `readOnlyHint: false,
  destructiveHint: false, idempotentHint: true`.
- Không có tool nào cho: xác nhận hay từ chối đề xuất (người duyệt phải là nhân viên thật), DELETE, sửa/xóa nhật ký, xem số điện thoại đầy đủ (`phone-views`; cũng không có `reveal_customer_phone`: lộ số điện thoại không thu hồi được và AI không cần số đầy đủ để đề xuất), CCCD, đồng ý dữ liệu, tạo khách, workflow,
  tin tức, cấu hình, xuất bản, user, nhóm, auth.
- Bộ lọc đầu ra (`src/sanitize.ts`, danh sách cấm `DENIED_KEY_PATTERNS`): bỏ các khóa password, secret, token,
  tokenHash, tokenPrefix, accessToken, refreshToken, authorization, cookie, nationalId/CCCD, trường mã hóa; bỏ mọi
  giá trị điện thoại đầy đủ (chỉ giữ dạng che như `0912 ••• 001`); che chuỗi `rem_...` và JWT lẫn trong văn bản; giới
  hạn `limit` tối đa 50 và kích thước đầu ra khoảng 60.000 ký tự.
- Token không bao giờ vào log hay thông điệp lỗi; lỗi mạng chỉ trả mã chung, không chuyển tiếp thông điệp của `fetch`.
- Gọi backend có timeout 10 giây; GET được retry (rớt mạng, 5xx, 429), tối đa 3 lần với backoff tăng dần có jitter; POST
  chỉ retry trong đúng các trường hợp đó và luôn dùng lại cùng `X-Idempotency-Key`; lỗi 4xx không bao giờ retry (kể
  cả 409 `IDEMPOTENCY_IN_PROGRESS`: lỗi này trả về cho harness); 401 thì đổi token lại đúng một lần.
- **Chỉ trỏ vào stack e2e hoặc staging. Không trỏ vào production** khi chưa được chủ dự án cho phép từng việc.

## Giới hạn đã biết

- Dedupe 5 phút của backend: harness retry sau thời gian đó sẽ ghi trùng.

## Kiểm chứng

- `npm test`: sanitizer, registry (không DELETE, mọi route có trong `openapi.snapshot.json`), client backend (scope, 401
  đổi lại một lần, retry, ánh xạ lỗi, token không lộ), giao thức MCP qua `InMemoryTransport`, HTTP.
- `openapi.snapshot.json` sinh từ backend e2e thật bằng `npm run sync:openapi` (cần backend chạy với
  `CRM_SWAGGER_ENABLED=true`, JSON ở `/api/v1/docs-json`). Khi backend đổi route/query, chạy lại và xem diff.
- `npm run verify:e2e`: dựng stack e2e cô lập của Admin App (Mongo tạm, Redis db 15, bucket e2e-*, backend :3100 có bật
  Swagger), cập nhật snapshot, tạo credential thật, chạy MCP qua stdio và HTTP, kiểm credential bị thu hồi, thiếu scope,
  không lộ phone đầy đủ, rồi dọn stack. Phần ghi chứng minh: (1) credential `READ`+`WRITE_CARE_LOG` tạo nhật ký hiện
  trong `list_care_logs` với tác giả là user dịch vụ; (2) cùng khóa hai lần chỉ ra một bản ghi trong Mongo; (3) thiếu
  `WRITE_CARE_LOG` bị chặn, không bản ghi nào; (4) audit `CARE_LOG_CREATED` nguồn `AI`, actor là user dịch vụ; (5) Admin
  hay STAFF đăng nhập web gửi `X-Client-Type: ai` bị ghi `WEB`; (6) user dịch vụ ngoài phạm vi khách nhận 404 chuyển nguyên. Cần Docker + Redis + MinIO dev đã chạy
  (`bash .claude/skills/verify-realestate-admin/scripts/infra-up.sh`) và đã `npm run build`.

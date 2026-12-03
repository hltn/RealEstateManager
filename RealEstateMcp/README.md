# RealEstateMcp

MCP server (Model Context Protocol) cho phép AI harness (Dify, Claude Code) **đọc** dữ liệu CRM của Real Estate Manager
thông qua REST API của `RealEstateBackendApp`. Đợt 1: chỉ đọc (21 tool), không có tool ghi, không có DELETE.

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
- Tool cần scope `READ`; credential thiếu scope thì tool trả lỗi `MCP_SCOPE_DENIED` mà không gọi backend.

## Danh sách tool (21)

| Nhóm | Tool | Route backend |
|---|---|---|
| Khách hàng | `list_customers`, `count_customers`, `get_customer` | `/crm/customers`, `/crm/customers/list-counts`, `/crm/customers/:id` |
| | `get_customer_persona`, `get_customer_history`, `get_care_team` | `/crm/customers/:id/persona`, `/histories`, `/care-team` |
| | `list_customer_assignees` | `/crm/customer-assignees` |
| Nhật ký chăm sóc | `list_care_logs` | `/crm/customers/:id/care-logs` |
| Lịch hẹn, việc | `list_appointments`, `get_appointment`, `get_daily_tasks`, `get_daily_tasks_summary` | `/crm/appointments`, `/crm/appointments/:id`, `/crm/daily-tasks`, `/crm/daily-tasks/summary` |
| Dự án | `list_projects`, `get_project` | `/crm/projects`, `/crm/projects/:id` |
| Danh mục | `list_areas`, `list_lead_sources`, `list_customer_statuses`, `list_contact_results`, `list_tags` | `/crm/areas`, `/crm/lead-sources`, `/crm/customer-statuses`, `/crm/contact-results`, `/crm/tags` |
| Kiến thức | `list_knowledge_articles`, `get_knowledge_article` | `/knowledge-articles`, `/knowledge-articles/:id` (xem lưu ý bên dưới) |

Lưu ý: backend đang để hai route kiến thức là `@AdminOnly`, nên user dịch vụ STAFF/MANAGER nhận 403
(`INSUFFICIENT_ROLE`) cho hai tool này cho tới khi backend mở quyền đọc.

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
   `MANAGER`), `teamIds`, `scopes: ["READ"]`. Lưu `token` trả về ngay, sẽ không xem lại được.
2. Quyền dữ liệu của AI đúng bằng quyền của user dịch vụ đó. Lưu ý đã gặp khi chạy thật: `role: MANAGER` cùng `teamIds`
   chỉ làm user dịch vụ thành **thành viên** nhóm. Muốn AI thấy khách của cả nhóm, Admin phải thêm user dịch vụ
   (`serviceUserId` trong response) vào `managerIds` của nhóm (`PATCH /api/v1/teams/:id`, gửi đủ danh sách Quản lý). Nếu
   không, `list_customers` trả danh sách rỗng.
3. Thu hồi: `POST /api/v1/agent-credentials/:id/revoke`. Lần đổi token kế tiếp bị 401. JWT đã cấp trước đó còn sống tối
   đa `AGENT_ACCESS_EXPIRES_IN` của backend (mặc định 10 phút).

## Nối vào harness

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

## Quy tắc an toàn

- Chỉ đọc: kiểu `ToolDef` chỉ cho `method: 'GET'` và `scope: 'READ'`; test khóa việc này (và khóa các vùng cấm).
- Không có tool nào cho: DELETE, xem số điện thoại đầy đủ (`phone-views`), CCCD, đồng ý dữ liệu, tạo khách, workflow,
  tin tức, cấu hình, xuất bản, user, nhóm, auth.
- Bộ lọc đầu ra (`src/sanitize.ts`, danh sách cấm `DENIED_KEY_PATTERNS`): bỏ các khóa password, secret, token,
  tokenHash, tokenPrefix, accessToken, refreshToken, authorization, cookie, nationalId/CCCD, trường mã hóa; bỏ mọi
  giá trị điện thoại đầy đủ (chỉ giữ dạng che như `0912 ••• 001`); che chuỗi `rem_...` và JWT lẫn trong văn bản; giới
  hạn `limit` tối đa 50 và kích thước đầu ra khoảng 60.000 ký tự.
- Token không bao giờ vào log hay thông điệp lỗi; lỗi mạng chỉ trả mã chung, không chuyển tiếp thông điệp của `fetch`.
- Gọi backend có timeout 10 giây; chỉ GET được retry (rớt mạng, 5xx, 429), tối đa 3 lần với backoff tăng dần có jitter;
  lỗi 4xx không retry; 401 thì đổi token lại đúng một lần.
- **Chỉ trỏ vào stack e2e hoặc staging. Không trỏ vào production** khi chưa được chủ dự án cho phép từng việc.

## Kiểm chứng

- `npm test`: sanitizer, registry (không DELETE, mọi route có trong `openapi.snapshot.json`), client backend (scope, 401
  đổi lại một lần, retry, ánh xạ lỗi, token không lộ), giao thức MCP qua `InMemoryTransport`, HTTP.
- `openapi.snapshot.json` sinh từ backend e2e thật bằng `npm run sync:openapi` (cần backend chạy với
  `CRM_SWAGGER_ENABLED=true`, JSON ở `/api/v1/docs-json`). Khi backend đổi route/query, chạy lại và xem diff.
- `npm run verify:e2e`: dựng stack e2e cô lập của Admin App (Mongo tạm, Redis db 15, bucket e2e-*, backend :3100 có bật
  Swagger), cập nhật snapshot, tạo credential thật, chạy MCP qua stdio và HTTP, kiểm credential bị thu hồi, thiếu scope,
  không lộ phone đầy đủ, rồi dọn stack. Cần Docker + Redis + MinIO dev đã chạy
  (`bash .claude/skills/verify-realestate-admin/scripts/infra-up.sh`) và đã `npm run build`.

# Kế hoạch MCP Server cho Real Estate Manager (AI harness)

> **Trạng thái:** bản kế hoạch, chưa có mã. Soạn ngày 2026-12-02 sau khi Oniichan duyệt hướng đi.
> **Mục tiêu:** cho nhiều AI harness (Dify, Claude Code…) truy cập dữ liệu CRM và hỗ trợ chăm sóc khách qua một MCP server, mà vẫn giữ nguyên mọi luật của backend.

## 1. Kiến trúc

```
Harness (Dify / Claude Code / ...)
        │  MCP (Streamable HTTP, thêm stdio cho dùng cục bộ)
        ▼
RealEstateMcp  (package riêng, mỏng, danh sách tool viết tay)
        │  REST + JWT ngắn hạn của user dịch vụ
        ▼
RealEstateBackendApp  (phân quyền, audit, idempotency, soft delete)
        ▼
Mongo / Redis
```

Nguyên tắc:

1. MCP gọi REST của backend, **không chạm Mongo**. Luật phân quyền nhóm, audit, transaction, `X-Idempotency-Key` tự áp dụng.
2. Danh sách tool **viết tay**, không sinh tự động từ OpenAPI (sinh tự động sẽ lộ các route nguy hiểm).
3. MCP chỉ kiểm tra dữ liệu ở biên của nó (tham số tool). Lỗi backend (`ErrorCode`) được chuyển nguyên.
4. Chỉ trỏ tới stack e2e hoặc staging. Không ghi vào production nếu chưa có lệnh rõ từng việc.
5. Không đụng `RealEstateApp`.

## 2. Xác thực: Agent credential

Mô hình theo Application Passwords của WordPress, bổ sung phạm vi và hạn dùng.

**Backend giữ thực thể `AgentCredential`:**

| Trường | Ý nghĩa |
|---|---|
| `name`, `description` | Ví dụ "Dify chăm sóc" |
| `serviceUserId` | Mỗi AI một user dịch vụ riêng, tên hiển thị riêng (ví dụ "Trợ lý AI - Dify") |
| `tokenHash`, `tokenPrefix` | Token dạng `rem_...`, hiện đúng một lần, chỉ lưu băm (`select: false`) |
| `scopes` | Theo nhóm tool: đọc, ghi nhật ký, đề xuất |
| `status`, `expiresAt`, `revokedAt` | Bật/tắt, hạn dùng, thu hồi |
| `lastUsedAt`, `lastUsedIp`, `createdBy` | Truy vết |
| `rateLimit` | Giới hạn gọi riêng từng AI |

**Luồng:** Admin tạo credential trong Admin App và nhận token một lần. Harness gửi token tới MCP. MCP đổi token lấy JWT ngắn hạn của đúng user dịch vụ qua endpoint mới của backend (`POST auth/agent-tokens/exchange`). MCP chỉ cho gọi tool nằm trong `scopes`. Backend vẫn áp vai trò và phạm vi nhóm như với mọi user. Thu hồi hoặc hết hạn thì lần đổi token tiếp theo bị từ chối.

**Quản lý (Admin App):** danh sách, tạo, xoay vòng, thu hồi, xem lần dùng cuối. Chỉ Admin, có audit, màn tải có Skeleton, React Query. Đồng bộ giao diện sang prototype `stnd-crm-unified`.

**Phạm vi đợt 1:** chia theo nhóm tool. Backend tự chặn theo scope: `scopes` nằm trong claim `agentScopes` của JWT, và `JwtAuthGuard` đối chiếu từng request với bảng duy nhất `RealEstateBackendApp/src/common/guards/agent-scope-policy.ts` (GET cần `READ`; route ghi chỉ khi bảng liệt kê cho scope đó; còn lại 403 `AGENT_SCOPE_DENIED`). JWT agent cấp trước khi có claim bị coi là không có scope.

## 3. Lịch sử và audit hiển thị ai

Hiện trạng đã xác minh trong mã:

- Nhật ký chăm sóc lấy `authorId` và `authorName` từ người đang đăng nhập, tên được chép lúc ghi.
- Audit (`crm_audit_logs`) lưu `actorId`, `actorName`, `actorRole` và `source` thuộc `WEB / MOBILE / IMPORT / SYSTEM`.
- Header `X-Client-Type` hiện chỉ phân biệt `mobile` với còn lại là web.

Quyết định:

1. Mỗi AI một user dịch vụ, nên lịch sử hiện đúng danh tính AI đó. Đặt tên đúng từ đầu vì tên được chép lúc ghi.
2. Thêm giá trị nguồn **`AI`** vào enum `source` (tương thích ngược) và cho `X-Client-Type: ai` ánh xạ sang đó. Admin App hiện nhãn "AI".
3. Nội dung nhật ký do AI ghi nêu rõ bước workflow và nhân viên liên quan.
4. Nhật ký do AI ghi không bị nhân viên sửa (luật "chỉ sửa nhật ký của mình"). Đây là hành vi mong muốn.

## 4. Danh sách tool

### Đợt 1: chỉ đọc

| Tool | Route backend |
|---|---|
| `list_customers`, `count_customers` | `GET crm/customers`, `GET crm/customers/list-counts` |
| `get_customer` | `GET crm/customers/:id` |
| `get_customer_persona` | `GET crm/customers/:id/persona` |
| `list_care_logs` | `GET crm/customers/:id/care-logs` |
| `get_customer_history` | `GET crm/customers/:id/histories` |
| `get_care_team` | `GET crm/customers/:id/care-team` |
| `list_customer_assignees` | `GET crm/customer-assignees` |
| `list_appointments`, `get_appointment` | `GET crm/appointments`, `GET crm/appointments/:id` |
| `get_daily_tasks`, `get_daily_tasks_summary` | `GET crm/daily-tasks`, `GET crm/daily-tasks/summary` |
| `list_projects`, `get_project` | `GET crm/projects`, `GET crm/projects/:id` |
| `list_areas`, `list_lead_sources`, `list_customer_statuses`, `list_contact_results`, `list_tags` | `GET` của 5 catalog |

Danh sách khách chỉ trả `phoneMasked`. Tool đọc không được lộ số đầy đủ.

### Đợt 2: ghi an toàn (tự gắn `X-Idempotency-Key`, có audit)

| Tool | Route backend |
|---|---|
| `create_care_log` | `POST crm/customers/:id/care-logs` |

### Đợt 3: AI đề xuất, nhân viên xác nhận (đã làm)

AI **không bao giờ tự đổi** khách hay lịch hẹn. Mỗi tool dưới đây chỉ ghi một bản **đề xuất** (`AgentProposal`, trạng thái `PENDING`) vào `POST crm/agent-proposals`; khi một nhân viên thật bấm xác nhận trong Admin App, backend mới áp thay đổi, bằng **quyền của chính nhân viên đó**. MCP **không có** tool xác nhận hay từ chối.

| Tool | Scope | Route backend |
|---|---|---|
| `create_reminder` (đã làm) | `PROPOSE` | `POST crm/reminders`: nhắc **một nhân viên** về một khách; không tạo nhật ký, không sửa khách |
| `propose_customer_status_change` | `PROPOSE` | `POST crm/agent-proposals` với `kind=CUSTOMER_STATUS`; khi xác nhận chạy đường `PATCH crm/customers/:id/status` |
| `propose_customer_criteria_change` | `PROPOSE` | `POST crm/agent-proposals` với `kind=CUSTOMER_CRITERIA`; khi xác nhận chạy đường `PATCH crm/customers/:id/criteria` |
| `propose_appointment` | `PROPOSE` | `POST crm/agent-proposals` với `kind=APPOINTMENT`; khi xác nhận chạy đường `POST crm/appointments` |
| `list_proposals` | `READ` | `GET crm/agent-proposals`: để AI biết đề xuất nào đang chờ, đã duyệt, bị từ chối, hết hạn hay lỗi |

Quyết định chính:

- Ba tool `propose_*` nhận đầu vào **phẳng** (LLM chỉ điền trường của việc mình đề xuất); MCP gói thành `{ kind, customerId, payload, reason }`. AI không tự đặt `kind`. Mô tả tool nói rõ "CHỈ TẠO ĐỀ XUẤT, KHÔNG tự đổi khách hay lịch hẹn, nhân viên xác nhận".
- Lịch hẹn do **người xác nhận** làm người tạo. Đây là lý do chọn đề xuất thay vì tạo trực tiếp: lịch hẹn chỉ người tạo hoặc Admin được sửa, đổi trạng thái, xóa; lịch do AI tạo thì nhân viên không sửa được. Nay lịch thuộc về nhân viên.
- `reveal_customer_phone` **không** làm (xem "Không đưa vào MCP"). Đổi tình trạng và tiêu chí không đi `PATCH` trực tiếp từ AI nữa (không có tool `update_customer_*`).
- Giới hạn: tối đa 3 đề xuất đang chờ cho mỗi cặp (khách, loại) (409 `AGENT_PROPOSAL_LIMIT_EXCEEDED`), 20 yêu cầu tạo mỗi giờ cho mỗi credential (429 `RATE_LIMITED`), đề xuất hết hạn sau 7 ngày (tính lúc đọc, không cần job quét).

#### Hợp đồng API cho Admin App (màn "Đề xuất của AI")

Mọi route dưới tiền tố `/api/v1`; thành công trả `{ data }` (danh sách trả `{ data, meta: { total, page, limit, totalPages } }`); lỗi theo `BusinessException`: `{ errorCode, message, details? }`. Vai trò CRM (Admin, Manager, Staff); EDITOR nhận 403. Phạm vi: người gọi chỉ thấy đề xuất của khách họ được thấy (ngoài phạm vi hoặc không tồn tại đều trả 404 `RESOURCE_NOT_FOUND`, không lộ sự tồn tại).

| Route | Ai gọi | Thân / query | Kết quả |
|---|---|---|---|
| `POST /crm/agent-proposals` | **Chỉ JWT Agent** có scope `PROPOSE` (người dùng thường: 403 `INSUFFICIENT_ROLE`; credential thiếu scope: 403 `AGENT_SCOPE_DENIED`). Hỗ trợ `X-Idempotency-Key` | `{ kind, customerId, payload, reason }` | 201 `{ data: Proposal }` trạng thái `PENDING`. Lỗi: 400 `VALIDATION_FAILED` (trường `payload.*`), 404 `CUSTOMER_NOT_FOUND`, 409 `VERSION_CONFLICT`, 409 `AGENT_PROPOSAL_LIMIT_EXCEEDED`, 429 `RATE_LIMITED` |
| `GET /crm/agent-proposals` | Người dùng hoặc Agent có `READ` | query: `status`, `kind`, `customerId`, `page`, `limit` | `{ data: Proposal[], meta }`. `status=PENDING` chỉ gồm đề xuất còn hạn; `status=EXPIRED` gồm cả đề xuất quá hạn chưa ai chạm tới |
| `GET /crm/agent-proposals/:id` | như trên | không | `{ data: Proposal }`; 404 nếu ngoài phạm vi |
| `POST /crm/agent-proposals/:id/confirm` | **Chỉ JWT người dùng** (JWT Agent: 403 `AGENT_SCOPE_DENIED`). Nên gửi header `X-Client-Type: web` cho audit | không | 200 `{ data: Proposal }` trạng thái `CONFIRMED`, `resultRef` trỏ thực thể đã đổi. Xác nhận lại đề xuất đã `CONFIRMED` trả 200 kết quả cũ, **không** thực thi lần hai. Lỗi: 409 `AGENT_PROPOSAL_EXPIRED`, 409 `AGENT_PROPOSAL_NOT_PENDING` (đã `REJECTED`/`FAILED`), 404 (ngoài phạm vi). Nếu việc thực thi vi phạm luật lúc đó (vd 409 `VERSION_CONFLICT`, 400 lịch đã quá giờ) thì **trả đúng lỗi gốc** và đề xuất chuyển `FAILED` |
| `POST /crm/agent-proposals/:id/reject` | **Chỉ JWT người dùng** | `{ reason? }` (tối đa 500 ký tự, văn bản thuần) | 200 `{ data: Proposal }` trạng thái `REJECTED`. Từ chối lại là no-op; 409 `AGENT_PROPOSAL_EXPIRED` / `AGENT_PROPOSAL_NOT_PENDING` |

`payload` theo `kind` (trường lạ bị từ chối):

| `kind` | `payload` | Ghi chú |
|---|---|---|
| `CUSTOMER_STATUS` | `{ statusCode, version }` | `version` là version khách lúc AI đọc; dùng nguyên cho kiểm tra xung đột lúc xác nhận |
| `CUSTOMER_CRITERIA` | `{ version, demand?, motivation?, finance?, timing? }`, mỗi tiêu chí `{ isDone?, description? }` | Cần ít nhất một tiêu chí |
| `APPOINTMENT` | `{ type, startAt, endAt?, title?, location?, note?, assigneeIds?, projectCode? }` | `type`: `SITE_VISIT`, `MEETING`, `DEPOSIT_CONTRACT`, `CALLBACK`, `OTHER`; người tạo lịch là người xác nhận |

`Proposal` (phản hồi):

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `id`, `kind`, `customerId`, `customerName` | string | Tên khách, không kèm SĐT |
| `payload` | object | Như bảng trên |
| `summary` | string | Một dòng mô tả thay đổi, do backend sinh: màn hình không cần tự dịch `payload` |
| `reason` | string | Lý do AI đưa ra, hiển thị nguyên văn cho nhân viên |
| `status` | `PENDING` / `CONFIRMED` / `REJECTED` / `EXPIRED` / `FAILED` | Trạng thái **hiệu lực**: `PENDING` quá `expiresAt` được trả là `EXPIRED` |
| `proposedBy` | `{ id, displayName }` | User dịch vụ của credential |
| `createdAt`, `expiresAt` | ISO 8601 | Hạn xử lý = 7 ngày sau `createdAt` |
| `decidedBy`, `decidedAt`, `decisionReason` | nullable | Người xác nhận/từ chối, lúc nào, lý do (từ chối) |
| `failureCode`, `failureMessage` | nullable | Chỉ khi `FAILED`: mã lỗi nghiệp vụ gốc để hiện cho nhân viên |
| `resultRef` | `{ entityType: CUSTOMER / APPOINTMENT, entityId }` hoặc null | Thực thể đã đổi/tạo khi `CONFIRMED` |

Lưu ý khi gọi `confirm` (không có thân): đừng gửi `Content-Type: application/json` kèm thân rỗng, Fastify trả 400. Không đặt header đó, hoặc gửi thân `{}`.

Gợi ý hành vi màn hình: nút Xác nhận/Từ chối chỉ hiện khi `status=PENDING`; gặp `FAILED` hiện `failureMessage` và hướng dẫn nhân viên tự làm trên màn khách (đề xuất không xác nhận lại được); `VERSION_CONFLICT` khi xác nhận nghĩa là khách đã bị sửa sau khi AI đề xuất. Người chăm sóc chính của khách nhận một thông báo (qua `NotificationDispatcher`) khi có đề xuất mới.

Mọi thao tác ghi audit (`PROPOSAL_CREATED` nguồn `AI`; `PROPOSAL_CONFIRMED`, `PROPOSAL_REJECTED`, `PROPOSAL_FAILED` do người). Khi xác nhận, dòng audit của khách (`STATUS_CHANGED`, `CRITERIA_UPDATED`, lịch hẹn) do **người xác nhận** làm và kèm `proposalId`. Bản ghi đề xuất tự xóa sau 180 ngày; dấu vết lâu dài nằm ở audit.

### Workflow chăm sóc nằm ngoài phạm vi

Việc quản lý, upload và chạy workflow chăm sóc do hệ thống bên ngoài đảm nhiệm (ở phía harness). Backend và MCP **không có** endpoint hay tool nào về workflow (không `care-workflows/*`, không màn quản lý workflow cho Admin). Harness tự xác định khách nào đến bước nào bằng các tool đọc ở đợt 1 (`list_customers`, `list_care_logs`, `get_daily_tasks`…).

Quyết định về nhắc nhân viên (giai đoạn 1: AI chỉ nhắc): thêm `POST crm/reminders` (body chỉ `customerId`, `assigneeUserId`, `message`, `remindAt`) và scope `PROPOSE` chỉ mở đúng route này. Nhắc dùng lại schema và đường quét/gửi của `reminders` (loại `CUSTOM`, nguồn `AI`), việc gửi vẫn đi qua `NotificationDispatcher`. Người nhận phải thuộc care team của khách (hoặc là Quản lý nhóm chủ), đang hoạt động, không phải tài khoản dịch vụ; tối đa 3 nhắc AI đang chờ cho mỗi cặp (khách, người nhận) và 20 yêu cầu mỗi giờ cho mỗi credential.

### Không đưa vào MCP

- Mọi `DELETE` và vòng đời khách (xóa, khôi phục, ẩn danh), `bulk-operations`.
- `reveal_customer_phone` (`POST crm/customers/:id/phone-views`): không làm. Lộ số điện thoại đầy đủ cho LLM bên ngoài không thu hồi được, và AI không cần số đầy đủ để nhắc, đề xuất hay soạn nội dung (harness gửi tin qua backend, số nằm ở backend). Nếu sau này cần, phải là quyết định riêng của chủ dự án kèm audit `PHONE_VIEWED` và hạn mức.
- Xác nhận/từ chối đề xuất (`/crm/agent-proposals/:id/confirm|reject`): người duyệt phải là nhân viên thật; backend chặn JWT Agent (403 `AGENT_SCOPE_DENIED`), MCP không có tool tương ứng.
- `create_customer`: theo luật v1.0.5 người tạo thành người chăm sóc chính và không đổi được, nên AI không được là người tạo.
- Dữ liệu nhạy cảm: CCCD (`national-id`), `data-consent`.
- `config/*` của knowledge-articles (khóa WordPress và AI), `crm/settings` ghi, toàn bộ `news-manager` (tin tức, phân tích thị trường; chưa làm gì ở phần này), `knowledge-articles` (backend chỉ cho Admin đọc, chưa nằm trong luồng chăm sóc khách; mở lại khi cần).
- `publish*` (đăng ra ngoài, để sau và có duyệt), `users`, `teams`, `auth`, `google-drive`, `external-logs`, `push-subscriptions`, `notifications`.

## 5. Vướng mắc đã biết

1. **Quyền ghi theo phạm vi:** nhân viên chỉ ghi với khách thuộc nhóm chăm sóc của mình, quản lý theo nhóm. User dịch vụ cần một cách gán phạm vi (vai trò hẹp riêng hoặc gắn nhóm). Chốt ở đợt 2.
2. **Phân biệt user dịch vụ với nhân viên thật** trong danh sách người dùng và báo cáo: cần cờ đánh dấu.
3. **Dữ liệu khách đi ra LLM bên ngoài:** tool chỉ trả trường cần thiết, che trường nhạy cảm.
4. **Prompt injection:** nội dung do khách nhập là dữ liệu không đáng tin. Tool của AI không có quyền xóa hay đổi người phụ trách.
5. **Dify có hỗ trợ xác thực MCP kiểu header token và Streamable HTTP hay không:** chưa kiểm tra, cần đối chiếu với bản Dify cài.

## 6. Lộ trình

| Bước | Việc | Kiểm chứng |
|---|---|---|
| 1 | Backend: `AgentCredential`, endpoint đổi token, nguồn `AI`, test | Test đơn vị và tích hợp |
| 2 | Package `RealEstateMcp`: client HTTP (đổi token, làm mới, timeout, retry có backoff, map lỗi), tool đợt 1 | MCP Inspector, test khóa ba điều kiện dưới |
| 3 | Admin App: màn quản lý credential, đồng bộ `stnd-crm-unified` | Skill `verify-realestate-admin` |
| 4 | Đợt 2: `create_care_log` với `X-Idempotency-Key` | Gọi hai lần, chỉ một bản ghi |
| 5 | Đợt 3: tạo nhắc (`POST crm/reminders`) và luồng đề xuất rồi xác nhận (`crm/agent-proposals`, tool `propose_*`, `list_proposals`) | Chạy thử trên stack e2e (`verify-e2e.mjs`) |
| 5b | Admin App: màn "Đề xuất của AI" (danh sách, xác nhận, từ chối) theo hợp đồng ở mục 4, đồng bộ `stnd-crm-unified` | Skill `verify-realestate-admin` |
| 6 | Giai đoạn 2 chăm sóc: kênh Zalo ở backend qua `NotificationDispatcher` | Tài liệu riêng |

Trạng thái (2026-12-03): bước 1 xong (`f8de017`), bước 2 xong (`RealEstateMcp/`), bước 3 xong (`9851fdd`), bước 4 xong (`create_care_log`), bước 5 xong: endpoint tạo nhắc (`POST crm/reminders`, tool `create_reminder`) và luồng đề xuất rồi xác nhận (backend `crm/agent-proposals`, 4 tool MCP: `propose_customer_status_change`, `propose_customer_criteria_change`, `propose_appointment`, `list_proposals`; tổng 25 tool). Bước 5b (màn Admin App) chưa làm; hợp đồng API nằm ở mục 4. Bước 6 mới có bản thiết kế.

**Ba điều test khóa ở bước 2:** không tool nào ánh xạ tới `DELETE`, mọi tool ánh xạ tới route có thật trong Swagger, kết quả không lộ trường `select: false` hay số điện thoại đầy đủ.

## 7. Liên quan

- Vai trò harness: Dify là điều phối (kích hoạt hằng ngày, giữ và chạy workflow chăm sóc, quyết định, soạn nội dung); backend giữ dữ liệu khách và thực thi có kiểm soát (gửi Zalo, tạo nhắc, audit).
- Giai đoạn 1 của chăm sóc chỉ nhắc nhân viên (dùng lại `reminders` và `NotificationDispatcher`); giai đoạn 2 mới tự động.
- OpenMausBot (nếu dùng) chỉ là lớp trợ lý bên ngoài, cắm qua MCP quyền hẹp, không làm trung tâm chăm sóc khách.

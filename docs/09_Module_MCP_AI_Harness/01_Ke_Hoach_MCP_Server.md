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
| `scopes` | Theo nhóm tool: đọc, ghi nhật ký, nhắc việc (`PROPOSE`) |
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

### Đợt 3: nhắc nhân viên (không còn luồng "đề xuất rồi xác nhận")

AI **không bao giờ tự đổi** khách hay lịch hẹn, và cũng không có luồng "AI đề xuất, nhân viên xác nhận". Quyết định của Oniichan (2026-12-04): tính năng "Đề xuất của AI" (`crm/agent-proposals`, tool `propose_*`, `list_proposals`, màn Admin App) không thuộc thiết kế và đã được gỡ hẳn (2026-12-09). Muốn đổi tình trạng, tiêu chí hay đặt lịch, AI nhắc nhân viên và nhân viên tự làm.

| Tool | Route backend |
|---|---|
| `create_reminder` (scope `PROPOSE`, đã làm) | `POST crm/reminders`: nhắc **một nhân viên** về một khách; không tạo nhật ký, không sửa khách |

Scope `PROPOSE` giữ nguyên tên cho nhắc việc (đổi tên sau, để khỏi vỡ token và tài liệu).

### Workflow chăm sóc nằm ngoài phạm vi

Việc quản lý, upload và chạy workflow chăm sóc do hệ thống bên ngoài đảm nhiệm (ở phía harness). Backend và MCP **không có** endpoint hay tool nào về workflow (không `care-workflows/*`, không màn quản lý workflow cho Admin). Harness tự xác định khách nào đến bước nào bằng các tool đọc ở đợt 1 (`list_customers`, `list_care_logs`, `get_daily_tasks`…).

Quyết định về nhắc nhân viên (giai đoạn 1: AI chỉ nhắc): thêm `POST crm/reminders` (body chỉ `customerId`, `assigneeUserId`, `message`, `remindAt`) và scope `PROPOSE` chỉ mở đúng route này. Nhắc dùng lại schema và đường quét/gửi của `reminders` (loại `CUSTOM`, nguồn `AI`), việc gửi vẫn đi qua `NotificationDispatcher`. Người nhận phải thuộc care team của khách (hoặc là Quản lý nhóm chủ), đang hoạt động, không phải tài khoản dịch vụ; tối đa 3 nhắc AI đang chờ cho mỗi cặp (khách, người nhận) và 20 yêu cầu mỗi giờ cho mỗi credential.

### Không đưa vào MCP

- Mọi `DELETE` và vòng đời khách (xóa, khôi phục, ẩn danh), `bulk-operations`.
- Đổi tình trạng, đổi tiêu chí, tạo lịch hẹn: không có tool. AI chỉ nhắc nhân viên (`create_reminder`); luồng "đề xuất rồi xác nhận" đã bị gỡ.
- `reveal_customer_phone` (`POST crm/customers/:id/phone-views`): không làm. Lộ số điện thoại đầy đủ cho LLM bên ngoài không thu hồi được, và AI không cần số đầy đủ.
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
| 5 | Đợt 3: endpoint tạo nhắc (`POST crm/reminders`, tool `create_reminder`); luồng đề xuất rồi xác nhận đã làm rồi gỡ (2026-12-09) | Chạy thử trên stack e2e |
| 6 | Giai đoạn 2 chăm sóc: kênh Zalo ở backend qua `NotificationDispatcher` | Tài liệu riêng |

Trạng thái (2026-12-09): bước 1 xong (`f8de017`), bước 2 xong (`RealEstateMcp/`, 19 tool đọc), bước 3 xong (`9851fdd`), bước 4 xong (`create_care_log`), bước 5 xong: endpoint tạo nhắc (`POST crm/reminders`, scope `PROPOSE`, tool `create_reminder`); tổng 21 tool (19 đọc + 2 ghi). Luồng đề xuất rồi xác nhận đã bị gỡ theo quyết định ở trên. Bước 6 mới có bản thiết kế.

**Ba điều test khóa ở bước 2:** không tool nào ánh xạ tới `DELETE`, mọi tool ánh xạ tới route có thật trong Swagger, kết quả không lộ trường `select: false` hay số điện thoại đầy đủ.

## 7. Liên quan

- Vai trò harness: Dify là điều phối (kích hoạt hằng ngày, giữ và chạy workflow chăm sóc, quyết định, soạn nội dung); backend giữ dữ liệu khách và thực thi có kiểm soát (gửi Zalo, tạo nhắc, audit).
- Giai đoạn 1 của chăm sóc chỉ nhắc nhân viên (dùng lại `reminders` và `NotificationDispatcher`); giai đoạn 2 mới tự động.
- OpenMausBot (nếu dùng) chỉ là lớp trợ lý bên ngoài, cắm qua MCP quyền hẹp, không làm trung tâm chăm sóc khách.

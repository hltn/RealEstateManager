# Giai đoạn 2: chăm sóc khách tự động qua Zalo

> **Phiên bản tài liệu:** v1.0.6
> **Trạng thái:** bản thiết kế, chưa có mã. Soạn ngày 2026-12-03, nối tiếp bước 6 của lộ trình ở [`01_Ke_Hoach_MCP_Server.md`](01_Ke_Hoach_MCP_Server.md).
> **Mục tiêu:** AI soạn và (khi đủ tin cậy) tự gửi tin Zalo cho khách theo workflow chăm sóc, mà mọi lần gửi vẫn đi qua một cổng duy nhất của backend, có đồng ý của khách, có người duyệt ở giai đoạn đầu, có audit và hiện trong nhật ký chăm sóc.

Quy ước nhãn: **(đã xác minh trong mã)** là đối chiếu với mã nguồn repo; **(Zalo, nguồn chính thức)** là trang `oa.zalo.me` (hiệu lực từ 2026-01-01); **(Zalo, cộng đồng)** là câu trả lời của nhân viên Zalo hoặc nhà phát triển trên `developers.zalo.me/community`, chưa thấy trong tài liệu chính thức; **chưa kiểm chứng** là chưa tìm được nguồn đáng tin.

## 1. Mục tiêu và ranh giới

| | Giai đoạn 1 (đã xong) | Giai đoạn 2 (tài liệu này) |
|---|---|---|
| Người nhận | Nhân viên | **Khách hàng** |
| AI làm gì | Tạo nhắc (`create_reminder`, scope `PROPOSE`) | Soạn nháp tin Zalo, rồi tự gửi theo từng mẫu |
| Ai gửi | `NotificationDispatcher` (in-app, push) | `NotificationDispatcher` (thêm kênh Zalo) |
| Rủi ro | Nhân viên nhận nhắc thừa | **Nhắn nhầm, nhắn khi khách không đồng ý, spam, lộ dữ liệu ra ngoài** |

Quy tắc phân vai, giữ nguyên từ `01_Ke_Hoach_MCP_Server.md` mục 7:

1. **Dify/harness giữ workflow**: khách nào đến bước nào, soạn gì, khi nào. Backend và MCP không có khái niệm workflow.
2. **Backend giữ việc gửi**: đồng ý, giờ yên lặng, hạn mức, mẫu được duyệt, retry, audit. Harness không bao giờ gọi Zalo trực tiếp và không giữ token Zalo.
3. AI chỉ **đề nghị** gửi. Backend là bên **quyết định** có gửi hay không, nên mọi luật an toàn nằm ở backend, không nằm trong prompt.

Không làm ở giai đoạn 2: broadcast hàng loạt, nhận và tự trả lời hội thoại tự do của khách bằng AI, gửi file/ảnh, SMS, gọi thoại. Tin khách nhắn tới chỉ được lưu và hiển thị cho nhân viên.

## 2. Ràng buộc của Zalo

| Điều | Nội dung | Nhãn |
|---|---|---|
| Tin Tư vấn | Chỉ để phản hồi/tư vấn khi khách yêu cầu. Điều kiện: khách đã tương tác với OA và không chặn OA. Qua OpenAPI gửi được trong **7 ngày** kể từ tương tác cuối (OA Manager: 365 ngày). Trong **48 giờ** kể từ tương tác cuối thì miễn phí; ngoài 48 giờ tính phí theo bảng giá | Zalo, nguồn chính thức |
| Tương tác được tính | Khách nhắn tin, gọi thoại, bình luận, bấm menu/CTA/widget, tương tác chatbot. "Quan tâm OA" và bấm "Nhắn tin" chỉ cho phép gửi lời chào | Zalo, nguồn chính thức |
| Tin Broadcast | Chỉ gửi qua OA Manager (web), không qua OpenAPI. Có hạn mức theo gói OA; khung giờ 6h00 đến 19h59 | Zalo, nguồn chính thức |
| ZBS Template (Giao dịch, Hậu mãi) | Gửi theo mẫu đã duyệt, qua UID hoặc qua số điện thoại. Mẫu đăng ký qua ZBS Account hoặc OpenAPI, từ 2026-01-01 dùng chung cho cả hai đường gửi | Zalo, nguồn chính thức |
| Chính sách chống làm phiền | Hệ thống tự hạn chế luồng gửi có dấu hiệu gây phiền; hạn mức tin truyền thông mà một người nhận được trong tháng do nền tảng quy định | Zalo, nguồn chính thức |
| Quota ZNS | Quota ngày theo loại tin, OA mới ở mốc 20.000; báo cáo xấu quá 2% quota ngày thì bị hạ mức; quota hậu mãi tháng bằng 1/6 tổng ZNS giao dịch + CSKH gửi thành công hai tháng trước | Zalo, cộng đồng (bên thứ ba, có thể đã cũ) |
| Thời gian duyệt mẫu | Một nguồn cũ ghi khoảng 7 ngày làm việc | **chưa kiểm chứng** |
| Phí từng loại tin | Bảng giá nằm ở trang riêng của Zalo, chưa đọc được | **chưa kiểm chứng** |
| Token OA | Access token sống khoảng **25 giờ**; refresh token khoảng **3 tháng**, **dùng một lần** (mỗi lần làm mới nhận cặp mới, cặp cũ chết, lỗi `-14020` khi dùng lại). Mỗi cặp (OA, App) chỉ có **một** cặp token tại một thời điểm. Endpoint làm mới `https://oauth.zaloapp.com/v4/oa/access_token` | Zalo, cộng đồng |
| Chữ ký webhook | Header `X-ZEvent-Signature` = `sha256(appId + data + timeStamp + OAsecretKey)`, `data` là thân JSON thô. Nhiều người báo lệch vì parse lại JSON | Zalo, cộng đồng |
| Idempotency khi gửi | Chưa thấy API gửi nào nhận khóa chống gửi lặp | **chưa kiểm chứng** |
| Mã UID | UID là định danh của khách **riêng cho từng OA** | Zalo, nguồn chính thức |
| Cách khách đi từ SĐT sang UID | Có thể gửi ZBS Template qua SĐT; còn cách gắn UID với hồ sơ khách (tham số theo link, webhook `follow`) chưa kiểm chứng chi tiết | **chưa kiểm chứng** |

Hệ quả thiết kế:

- Tin chủ động ngoài cửa sổ tương tác phải là **ZBS Template đã duyệt**, không có văn bản tự do. Tin Tư vấn (văn bản tự do) chỉ dùng khi **cửa sổ còn mở** (khách vừa nhắn), tính từ `lastInboundAt` lưu ở backend. Dùng khung **48 giờ** làm giới hạn miễn phí; không dùng khung 7 ngày để tránh phát sinh phí.
- Refresh token dùng một lần và chỉ có một cặp cho mỗi (OA, App) nên **chỉ một tiến trình được làm mới tại một thời điểm**, và cặp mới phải được lưu bền **trước khi** dùng.
- Lỗi chữ ký phổ biến, nên xác minh bằng mock có chữ ký giống thật rồi mới đối chiếu với OA thật ở bước staging.

## 3. Kiến trúc

```
Dify ──MCP──▶ RealEstateMcp ──REST + JWT agent──▶ Backend
                                                    │ POST crm/customers/:id/zalo-drafts  (PROPOSE)
Admin App (nhân viên duyệt) ──REST──────────────────┤ POST crm/zalo/outbox/:id/approve
                                                    ▼
                                    NotificationDispatcher (modules/notifications)
                                    ├─ kênh in-app + push (hiện có)
                                    └─ kênh Zalo (mới): ghi zalo_outbox ─afterCommit─▶ queue `zalo`
                                                                                       │ worker: kiểm lại luật lúc gửi
                                                                                       ▼
                                                                          ZaloProvider (Noop | Mock | Real)
Zalo ──webhook──▶ POST webhooks/zalo (xác thực chữ ký) ──▶ trạng thái gửi, tin khách nhắn, follow/unfollow
```

### 3.1 Một cổng gửi, không đường tắt

Hiện trạng **(đã xác minh trong mã)**: `NotificationDispatcher.dispatch` nhận `NotificationRequest` với `recipientIds` là **user nhân viên**, ghi `notifications` bằng upsert theo `(userId, dedupeKey)`, xếp job `push.send` sau commit (`registerAfterCommit`). `notification-architecture.spec.ts` cấm file ngoài `modules/notifications` ghi vào model `Notification`. Nhà cung cấp push là một interface (`PUSH_PROVIDER`, `NoopPushProvider` khi cờ tắt).

Quyết định:

1. Thêm vào **chính lớp** `NotificationDispatcher` một phương thức `dispatchToCustomer(request, session?)`. Người nhận là khách, nên không nhét vào `recipientIds` (kiểu user). Mã Zalo đặt ở `modules/notifications/zalo/`, song song với `push/`.
2. Mở rộng test kiến trúc: model `ZaloOutbox`, `CustomerZaloLink`, `ZaloOaConnection` chỉ được inject trong `modules/notifications` (và danh sách ngoại lệ xóa/ẩn danh hóa tường minh); không nơi nào ngoài module gọi `ZaloProvider`.
3. `ZaloProvider` là interface như `PushProvider`: `NoopZaloProvider` (cờ tắt), `MockZaloProvider` (trỏ về mock server, dùng cho e2e), `OpenApiZaloProvider` (Zalo thật). Chọn một lần lúc khởi động; base URL đọc từ cấu hình để e2e/staging/production không lẫn.
4. Cờ mới `FeatureFlag.CRM_ZALO` (`CRM_ZALO_ENABLED`, mặc định tắt). Cờ giao diện `CRM_FEATURE_ZALO_ZNS` đã có trong `.env.example` là cờ khác (giao diện), không dùng lại.

### 3.2 Outbox, retry, idempotency

- `zalo_outbox` là sổ cái gửi tin: một dòng cho mỗi tin. Ghi cùng transaction với thay đổi nghiệp vụ (`withTransaction`), job chỉ được xếp **sau commit**; Redis chết thì job quét xếp lại, giống `push.sweep`.
- Queue `zalo` riêng, 5 lần thử, backoff mũ gốc 5 giây có jitter, giới hạn tốc độ worker, `jobId = zalo-<outboxId>` (cùng khuôn `PUSH_JOB_OPTIONS`, `pushSendJobId`).
- Ba lớp chống lặp:
  1. HTTP: mọi POST của AI mang `X-Idempotency-Key`, bọc bằng `runCrmIdempotent` (khóa gắn theo user dịch vụ + route).
  2. Dữ liệu: `dedupeKey` duy nhất trên outbox (ví dụ `workflowRunId:stepId:customerId`). AI gửi lại cùng bước thì không tạo dòng thứ hai.
  3. Hàng đợi: `jobId` theo outboxId.
- **Khác push, tin gửi cho khách là tối đa một lần.** Push chấp nhận gửi lặp khi retry; tin cho khách thì không. Vì chưa có khóa chống lặp phía Zalo (chưa kiểm chứng), worker ghi `SENDING` kèm số lần thử **trước** khi gọi Zalo. Chỉ retry khi Zalo trả lỗi rõ ràng chưa gửi (4xx khoảng quota/token, 5xx trước khi nhận, lỗi kết nối trước khi gửi). Khi timeout hoặc mất kết nối sau khi gửi (kết quả không rõ), đặt `UNKNOWN`: chờ webhook trạng thái trong 15 phút; không có thì `FAILED_UNCERTAIN`, báo nhân viên phụ trách, **không tự gửi lại**.
- Mỗi lần thử, worker **kiểm lại toàn bộ luật** (mục 4, 5) bằng dữ liệu mới, không tin trạng thái lúc xếp job: khách vừa rút đồng ý, kill switch vừa bật, mẫu vừa bị khóa thì tin bị hủy.

### 3.3 Webhook nhận sự kiện

- Route công khai `POST /webhooks/zalo`, là ngoại lệ có chủ đích khỏi xác thực JWT; thêm test khóa để route này là route duy nhất như vậy. App hiện **chưa bật `rawBody`** (đã xác minh trong `main.ts`, Fastify) nên cần bật cho riêng route này, vì chữ ký tính trên thân thô.
- Thứ tự: kiểm kích thước thân, tính chữ ký trên thân thô và so **thời gian không đổi**, kiểm `timestamp` lệch quá 5 phút thì bỏ, kiểm trùng sự kiện (khóa theo mã sự kiện/mã tin, lưu `zalo_inbound` có unique), **trả 200 ngay**, xử lý trong queue. Sai chữ ký trả 401 và không ghi nội dung vào log.
- Sự kiện cần: trạng thái gửi/nhận tin, khách nhắn tin tới (cập nhật `lastInboundAt`, nhận diện từ khóa hủy), `follow`, `unfollow`. Tên và dạng dữ liệu từng sự kiện lấy từ mock rồi đối chiếu OA thật: **chưa kiểm chứng**.
- Giới hạn tốc độ theo IP cho route; danh sách IP của Zalo để lọc thêm: **chưa kiểm chứng**.

### 3.4 Token và bí mật

- Thực thể `zalo_oa_connections` (một dòng cho OA): `oaId`, `accessTokenCipher`, `refreshTokenCipher`, `accessExpiresAt`, `refreshExpiresAt`, `status` (`ACTIVE`, `NEEDS_REAUTH`, `DISABLED`). Token mã hóa bằng `PiiCryptoService` (AES-256-GCM, đã có), trường nhạy cảm đặt `select: false`, chỉ nạp bằng `.select('+field')` trong provider. `App Secret` và `OA Secret Key` nằm ở biến môi trường, không vào DB.
- **Làm mới một người duy nhất**: khóa Redis (`SET NX` có TTL) quanh cả đoạn "gọi làm mới, lưu cặp mới". Lưu cặp mới thành công mới nhả khóa. Job lặp làm mới trước hạn (mỗi 12 giờ, chỉnh được) và làm mới theo nhu cầu khi gặp lỗi token hết hạn (mã lỗi cụ thể: **chưa kiểm chứng**). Mọi gọi ngoài có timeout, retry có backoff (luật chung của repo).
- Làm mới thất bại hoặc refresh token hết hạn: `NEEDS_REAUTH`, công tắc gửi tự động tự tắt, `notifyAdmins` báo Quản trị (loại thông báo mới `ZALO_CONNECTION_LOST`, chỉ thêm giá trị vào enum). Cấp quyền lại do Admin làm trên Admin App.
- Không bao giờ ghi vào log: token, `OA Secret Key`, nội dung tin, SĐT, UID đầy đủ. Log chỉ có `outboxId`, `customerId`, mã trạng thái, mã lỗi.

## 4. Đồng ý, tuân thủ, ánh xạ khách sang Zalo

**Hiện trạng đồng ý (đã xác minh trong mã):** không có module `data-consent` riêng; `dataConsent` là trường con của khách (`status`: `UNKNOWN`, `GRANTED`, `WITHDRAWN`; `method` có giá trị `ZALO`; `recordedBy`, `recordedAt`, `note`), sửa bằng `PUT crm/customers/:id/data-consent`, có audit `DATA_CONSENT_UPDATED`. Đó là đồng ý xử lý dữ liệu cá nhân nói chung, và tool MCP không được đụng tới nó (`01_Ke_Hoach_MCP_Server.md` mục 4).

Quyết định:

1. **Hai điều kiện cùng phải đúng lúc gửi**: `dataConsent.status = GRANTED` **và** khách đã bật nhận tin Zalo (`customer_zalo_links.optInAt` có giá trị, `optOutAt` rỗng). Tách riêng vì đồng ý dữ liệu chung chưa phải đồng ý nhận tin nhắn chăm sóc qua kênh này. Quy định pháp lý áp dụng (Nghị định 13/2023/NĐ-CP và luật bảo vệ dữ liệu cá nhân mới): **chưa kiểm chứng chi tiết**, cần Oniichan xác nhận với người phụ trách pháp lý.
2. **Bật nhận tin** chỉ qua hành động của khách: bấm quan tâm OA, hoặc nhắn một từ khóa xác nhận; hoặc nhân viên ghi nhận việc khách đồng ý trực tiếp (có audit, ghi `method`). AI **không** tự ghi đồng ý.
3. **Rút lại**: khách nhắn từ khóa hủy (danh sách cấu hình được, ví dụ `HUY`, `STOP`), hoặc `unfollow`, hoặc nhân viên đặt `dataConsent = WITHDRAWN`. Kết quả ngay: `optOutAt` được đặt, mọi tin `QUEUED`/`HELD`/`PENDING_APPROVAL` của khách bị hủy, có audit `ZALO_OPT_OUT`. Nhân viên **không** bật lại thay khách. Vì luật kiểm lại lúc gửi, không có cửa sổ lệch.
4. **Giờ yên lặng**: cấu hình ở hệ thống, mặc định 20:00 đến 08:00 giờ Việt Nam (đề xuất, Oniichan chốt). Tái dùng `isInQuietHours`/`toVnHHmm` của `notification-preference.rules.ts`. Tin rơi vào giờ này **được hoãn** đến khung giờ mở, không bị bỏ; quá 24 giờ thì `EXPIRED`.
5. **Hạn mức tần suất** (đề xuất, Oniichan chốt): tối đa 1 tin AI mỗi khách mỗi ngày và 3 tin mỗi tuần; tối đa N tin mỗi giờ cho mỗi credential (dùng `CrmRateLimitService`, như bucket `AI_REMINDER_CREATE`); ngân sách ngày cho cả OA thấp hơn quota Zalo.
6. **Mẫu**: bảng `zalo_templates` do Admin quản lý. Chỉ mẫu `APPROVED` (đã duyệt bên Zalo) mới gửi được ngoài cửa sổ 48 giờ. Mỗi mẫu có danh sách tham số kiểu cố định (tên khách, tên nhân viên, giờ hẹn), AI chỉ điền tham số, không viết lại câu.
7. **Ánh xạ khách sang UID** (`customer_zalo_links`): khách đã có SĐT chuẩn hóa, UID chỉ có sau khi khách tương tác với OA, nên liên kết **do khách khởi động** (nhân viên gửi link/mã OA, khách quan tâm hoặc nhắn mã) rồi backend ghép bằng mã một lần. Không ghép tự động theo tên hay theo SĐT tự khai. Một UID chỉ gắn với một khách (unique `(oaId, oaUid)`); gắn trùng thì chặn và báo nhân viên. Khách bị ẩn danh hóa hoặc xóa thì xóa liên kết và hủy tin chờ (nối vào `customer-purge`/`customer-scheduling-anonymizer` như `notifications` đang làm). Cách tạo mã/link gắn khách trong OA: **chưa kiểm chứng**.

## 5. Mô hình an toàn cho tin do AI khởi tạo

```
AI soạn ──▶ DRAFT (PENDING_APPROVAL) ──nhân viên duyệt/sửa/từ chối──▶ QUEUED ──worker──▶ SENT
                │ (chế độ AUTO, mẫu cho phép, credential có SEND_ZALO, mọi cổng đạt)
                └────────────────────────────────────────────────────▶ QUEUED
```

1. **Giai đoạn 2a, chỉ chế độ duyệt**: mọi tin của AI là nháp. Nhân viên phụ trách (hoặc Quản lý nhóm) thấy hàng đợi trên Admin App, xem nội dung sẽ gửi đúng như khách nhận, có thể sửa văn bản (nếu mẫu cho văn bản tự do trong cửa sổ), duyệt hoặc từ chối. Route duyệt/từ chối **không nằm** trong `agent-scope-policy.ts`, nên AI không tự duyệt nháp của chính mình (mặc định từ chối của bảng đảm bảo).
2. **Giai đoạn 2b, chế độ tự động theo từng mẫu**: mẫu có cờ `autoSend` do Admin bật, và credential có scope mới **`SEND_ZALO`**. Thêm vào `AgentScope` (enum chỉ thêm) và bảng `AGENT_WRITE_ROUTES`: `[AgentScope.SEND_ZALO]: [{ method: 'POST', path: '/crm/customers/:id/zalo-messages' }]`. Do `Record<AgentScope, ...>` buộc khai báo, quên một dòng thì không build được. Scope không kèm quyền GET, giống `PROPOSE`.
3. Dù có `SEND_ZALO`, backend vẫn là bên quyết: thiếu một trong các cổng (đồng ý, liên kết, mẫu duyệt, cửa sổ, tần suất, giờ yên lặng, công tắc) thì tin thành nháp hoặc bị từ chối với mã lỗi rõ ràng. Mặc định mẫu mới là `autoSend = false`.
4. **Công tắc dừng khẩn cấp, ba tầng**: (a) cờ môi trường `CRM_ZALO_ENABLED` (đổi cần tạo lại container, giống cờ push); (b) công tắc lúc chạy trong cài đặt CRM, Admin bật/tắt tức thì, worker đọc ở **mỗi lần thử**, tin đang chờ chuyển `HELD` (tiếp tục được, quá 24 giờ thì `EXPIRED`); (c) thu hồi credential hoặc gỡ scope (cơ chế có sẵn). Thêm công tắc theo mẫu. Tự ngắt khi tỉ lệ lỗi hoặc cảnh báo chất lượng của Zalo vượt ngưỡng (ngưỡng chốt khi làm).
5. **Audit và nhật ký chăm sóc**:
   - Thêm `CrmAuditEntityType.ZALO_MESSAGE` và hành động `ZALO_MESSAGE_DRAFTED/APPROVED/REJECTED/SENT/FAILED`, `ZALO_OPT_OUT`; `source = AI` qua `X-Client-Type: ai` như đã có ở `resolveClientSource`. Audit không chứa nội dung tin hay SĐT.
   - **Mỗi tin `SENT` ghi một nhật ký chăm sóc** (`contactChannel = ZALO`, giá trị có sẵn), cùng transaction với việc chuyển outbox sang `SENT` (`withTransaction`, hai collection). Nội dung nhật ký nêu mẫu, "AI soạn", người duyệt (nếu có). Tác giả là người duyệt, nếu tự động thì là user dịch vụ AI. `CareLogSource` hiện chỉ có `MANUAL`, `IMPORT`, `SYSTEM` (đã xác minh), đề xuất thêm `AI` (chỉ thêm giá trị, tương thích ngược) để lọc được trên Admin App.
   - Tin khách nhắn tới hiển thị cho nhân viên trong màn khách, **không** tự thành nhật ký (tránh nhồi nhật ký); nhân viên bấm "ghi nhật ký" khi cần.
6. **Tin khách nhắn tới là dữ liệu không đáng tin** (prompt injection, `01_Ke_Hoach_MCP_Server.md` mục 5.4): tool đọc đánh dấu `untrusted`, cắt độ dài, bỏ ký tự điều khiển. AI không có quyền nào có thể bị lợi dụng để gửi sang khách khác: tool chỉ nhận `customerId` và mẫu, không nhận UID hay số điện thoại.
7. Nội dung nháp của AI đi qua `sanitize` ở MCP (không token/khóa) và bị chặn nếu chứa số điện thoại đầy đủ hay CCCD; backend kiểm lại độc lập.

## 6. Bổ sung cho MCP

Cùng khuôn registry hiện có (`RealEstateMcp/src/tools.ts`): viết tay, `scope`, `path`, `pathParams`, `idempotent: true` cho mọi tool ghi, kiểu `WriteToolDef` chỉ cho `POST`. Phải **mở rộng kiểu** `scope` của `WriteToolDef` thêm `'SEND_ZALO'`, và cập nhật 3 test khóa (không `DELETE`, route có thật trong Swagger, không lộ trường `select: false`).

| Tool | Scope | Route backend | Ghi chú |
|---|---|---|---|
| `propose_zalo_message` (2a) | `PROPOSE` | `POST crm/customers/:id/zalo-drafts` | Luôn tạo nháp, không bao giờ gửi. Thân: `templateCode`, `params`, tùy chọn `freeText` (chỉ khi cửa sổ mở), `dedupeKey` |
| `send_zalo_message` (2b) | `SEND_ZALO` | `POST crm/customers/:id/zalo-messages` | Thân như trên. Kết quả là `QUEUED` hoặc `PENDING_APPROVAL` tùy luật; trả mã lỗi `ZALO_*` nếu bị chặn |
| `list_zalo_messages` | `READ` | `GET crm/customers/:id/zalo-messages` | Cả hai chiều. `meta` có `linked`, `optedIn`, `windowOpenUntil`, `quotaLeftToday`; **không trả UID** |

Không có tool duyệt, hủy, bật đồng ý, đổi mẫu, ghép UID, hay đọc token. Mọi POST mang `X-Idempotency-Key` do harness cấp (khuôn `idempotencyKey` của `create_care_log`). Hai route POST của AI dùng `runCrmIdempotent` và `CrmRateLimitService` theo credential. Mô tả tool nói rõ: tool này nhắn tới **khách thật**, chỉ dùng mẫu đã có, không bịa nội dung, không gửi khi `list_zalo_messages` báo chưa đồng ý.

Route cho nhân viên và Admin (JWT user, không có trong bảng scope của agent nên agent bị 403 `AGENT_SCOPE_DENIED`): `GET crm/zalo/outbox`, `POST crm/zalo/outbox/:id/approve` và `/reject` (Idempotency-Key), `PUT crm/zalo/settings` (công tắc, giờ yên lặng, hạn mức; Admin), `CRUD crm/zalo/templates` (Admin), `POST zalo/oa/connect` và callback cấp quyền (Admin), `POST crm/customers/:id/zalo-link` (nhân viên tạo mã/link ghép).

## 7. Mô hình dữ liệu, mã lỗi, quan sát

**Collection mới (chỉ thêm, tương thích ngược; không đổi nghĩa trường cũ):**

| Collection | Trường chính |
|---|---|
| `zalo_oa_connections` | `oaId`, `accessTokenCipher` và `refreshTokenCipher` (`select: false`), `accessExpiresAt`, `refreshExpiresAt`, `status`, `lastRefreshAt` |
| `customer_zalo_links` | `customerId`, `oaId`, `oaUid`, `optInAt`, `optInMethod`, `optOutAt`, `followState`, `lastInboundAt`, unique `(oaId, oaUid)` |
| `zalo_templates` | `code`, `zaloTemplateId`, `kind` (`CS_FREE_TEXT`, `ZBS_TRANSACTION`, `ZBS_PROMO`), `params`, `status`, `autoSend`, `maxPerCustomerPerDay` |
| `zalo_outbox` | `customerId`, `templateCode`, `params`, `body` đã dựng, `status`, `origin {source, credentialId, approvedBy}`, `dedupeKey` (unique), `providerMessageId`, `attempts`, `errorCode`, `scheduledAt`, `careLogId` |
| `zalo_inbound` | `eventId` (unique), `customerId`, `type`, `textClipped`, `receivedAt` (TTL) |

Outbox là sổ cái nên **không xóa cứng**; tin bị hủy giữ trạng thái `CANCELED`/`EXPIRED` (soft delete theo luật chung). Nội dung `body` và `zalo_inbound.textClipped` bị xóa khi khách bị ẩn danh hóa.

**Mã lỗi mới** (`ErrorCode`, chỉ thêm; lỗi ném bằng `BusinessException`):

| Mã | HTTP | Khi nào |
|---|---|---|
| `ZALO_NOT_CONNECTED` | 503 | OA chưa kết nối hoặc `NEEDS_REAUTH` |
| `ZALO_SEND_DISABLED` | 503 | Công tắc dừng đang bật |
| `ZALO_CUSTOMER_NOT_LINKED` | 409 | Khách chưa có UID |
| `ZALO_CONSENT_REQUIRED` | 409 | Thiếu `dataConsent GRANTED` hoặc chưa bật nhận tin |
| `ZALO_OPTED_OUT` | 409 | Khách đã hủy |
| `ZALO_WINDOW_CLOSED` | 409 | Gửi văn bản tự do ngoài cửa sổ 48 giờ |
| `ZALO_TEMPLATE_NOT_APPROVED` | 409 | Mẫu chưa duyệt hoặc bị khóa |
| `ZALO_FREQUENCY_CAP` | 429 | Vượt hạn mức khách/credential/OA |
| `ZALO_DRAFT_NOT_PENDING` | 409 | Duyệt hoặc từ chối nháp đã xử lý |

Lỗi từ Zalo (quota, token, chặn) được chuyển thành mã nội bộ trong outbox (`errorCode`), không lộ nguyên văn lỗi của Zalo ra API.

**Quan sát:** log có cấu trúc (`outboxId`, `customerId`, trạng thái, mã lỗi); bộ đếm gửi/lỗi/hủy theo mẫu và theo lý do hủy; độ tuổi của dòng `PENDING_APPROVAL` cũ nhất; số dòng `UNKNOWN`/`FAILED_UNCERTAIN`; hạn token còn lại. Admin App có màn "Hàng đợi Zalo" (Skeleton, React Query) và cảnh báo `notifyAdmins` khi mất kết nối, tỉ lệ lỗi cao, hoặc có dòng `FAILED_UNCERTAIN`. Đổi giao diện Admin phải đồng bộ sang prototype `stnd-crm-unified`.

## 8. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Nhắn nhầm khách hoặc nội dung sai, không thu hồi được | Giai đoạn 2a bắt buộc duyệt; mẫu cố định, AI chỉ điền tham số; ghép UID do khách khởi động |
| Gửi lặp do timeout không rõ kết quả | Tối đa một lần, trạng thái `UNKNOWN`, không tự gửi lại |
| Nhắn khi khách không đồng ý hoặc đã hủy | Hai điều kiện đồng ý, kiểm lại lúc gửi, hủy tức thì khi rút lại |
| Zalo hạ quota hoặc khóa OA vì báo cáo xấu | Hạn mức tần suất chặt, tự ngắt khi lỗi, bắt đầu bằng ít khách |
| Mất kết nối do làm mới token sai (refresh một lần, một cặp mỗi OA) | Khóa một người làm mới, lưu cặp mới trước khi dùng, cảnh báo Admin |
| Prompt injection từ tin khách nhắn | Dữ liệu `untrusted`, AI không có quyền ngoài mẫu, không nhận UID |
| Chi phí tăng ngoài dự kiến | Chỉ dùng cửa sổ 48 giờ cho văn bản tự do, ngân sách ngày cho OA, theo dõi số tin theo loại |
| Vướng quy định về dữ liệu cá nhân và quảng cáo | Chưa kiểm chứng; cần xác nhận trước khi lên production |

## 9. Lộ trình triển khai

Mọi bước chạy trên **stack e2e cô lập** (backend :3100, Mongo tạm, Redis db 15) với **mock Zalo server**; mock giả lập: gửi tin (thành công, lỗi quota, lỗi token, timeout sau khi nhận), làm mới token **dùng một lần** (cặp cũ chết), webhook có chữ ký đúng và sai, trùng sự kiện. Không dùng OA thật và không đụng production ở bất kỳ bước nào trước bước 10.

| Bước | Việc | Kiểm chứng |
|---|---|---|
| 0 | Oniichan trả lời các quyết định ở mục 10 (tối thiểu: ai sở hữu OA, đăng ký OA doanh nghiệp) | Có văn bản trả lời |
| 1 | Mock Zalo server + `ZaloProvider` (Noop, Mock) + cờ `CRM_ZALO` | Cờ tắt thì không gọi gì; test khóa không có đường gọi Zalo ngoài `modules/notifications` |
| 2 | Dữ liệu: `customer_zalo_links`, `zalo_templates`, luật đồng ý, hủy, giờ yên lặng, hạn mức (hàm thuần) | Test đơn vị từng luật; hủy tức thì; khách bị ẩn danh hóa thì hết liên kết |
| 3 | `dispatchToCustomer` + `zalo_outbox` + worker + retry + sweep | Test khóa kiến trúc mở rộng; kill giữa chừng và mock timeout: **không bao giờ hai tin**; gửi lại cùng `dedupeKey` ra một dòng |
| 4 | Webhook: chữ ký, kiểm lặp, `lastInboundAt`, từ khóa hủy, `follow`/`unfollow` | Chữ ký sai bị 401; cùng sự kiện hai lần chỉ xử lý một lần; nhắn `HUY` thì tin chờ bị hủy |
| 5 | Token: mã hóa, làm mới một người, `NEEDS_REAUTH` | Hai instance cùng làm mới chỉ một cặp mới được ghi; làm mới hỏng thì công tắc tự tắt và Admin được báo; log không có token |
| 6 | Admin App: hàng đợi duyệt, mẫu, công tắc, ghép UID; đồng bộ `stnd-crm-unified` | Skill `verify-realestate-admin` chạy luồng nháp, sửa, duyệt, từ chối, kill switch |
| 7 | Scope `PROPOSE` cho `crm/customers/:id/zalo-drafts`; MCP `propose_zalo_message` và `list_zalo_messages` | Ba test khóa MCP; AI gọi route duyệt bị 403; gọi hai lần cùng key chỉ một nháp; mỗi tin `SENT` có đúng một nhật ký và một audit nguồn `AI` |
| 8 | Chạy thử toàn tuyến với Dify trên e2e (một workflow mẫu, mock) | Một vòng đủ: nháp, duyệt, gửi mock, webhook trạng thái, nhật ký, rút đồng ý |
| 9 | Staging với OA thử và tài khoản Zalo của nhân viên (không khách thật); đối chiếu chữ ký, token, sự kiện với Zalo thật | Bảng đối chiếu mock và thực tế; sửa mock theo thực tế; đo thời gian duyệt mẫu, chi phí thật |
| 10 | Production giai đoạn 2a (chỉ duyệt) cho một nhóm nhỏ: **cần lệnh riêng của Oniichan** | Theo dõi tỉ lệ nháp bị từ chối, lỗi, báo cáo xấu; sau đủ dữ liệu mới bàn 2b |
| 11 | Giai đoạn 2b: scope `SEND_ZALO`, `autoSend` từng mẫu, bắt đầu bằng một mẫu rủi ro thấp | Route `zalo-messages` chỉ nằm trong bảng scope; test tự động: thiếu bất kỳ cổng nào thì không tự gửi |

## 10. Quyết định cần Oniichan

1. **Ai sở hữu OA** và tài khoản quản trị (công ty STND hay cá nhân), và đã có OA doanh nghiệp đã xác thực chưa. Gửi mẫu cần OA doanh nghiệp (điều kiện chi tiết: chưa kiểm chứng).
2. **Chi phí**: ngân sách mỗi tháng và mỗi tin (tin Tư vấn ngoài 48 giờ, ZBS Template giao dịch/hậu mãi); cần đọc bảng giá chính thức của Zalo.
3. **Thời gian duyệt mẫu** và ai soạn, ai nộp mẫu (nguồn cũ ghi khoảng 7 ngày làm việc, chưa kiểm chứng). Workflow đầu tiên dùng mẫu nào.
4. **Đồng ý của khách**: khách bật nhận tin Zalo bằng cách nào (quan tâm OA, nhắn mã, hay nhân viên ghi nhận trực tiếp), và có cần xác nhận pháp lý trước khi lên production.
5. **Giờ yên lặng** (đề xuất 20:00 đến 08:00) và **hạn mức tần suất** (đề xuất 1 tin/khách/ngày, 3 tin/khách/tuần).
6. **Ai duyệt nháp** ở giai đoạn 2a: người chăm sóc chính, bất kỳ người trong nhóm chăm sóc, hay Quản lý nhóm; và quy tắc khi nháp không được duyệt trong 24 giờ (đề xuất: hết hạn, không tự gửi).
7. **Điều kiện chuyển sang tự động (2b)**: bao nhiêu nháp liên tiếp được duyệt không sửa thì cho một mẫu bật `autoSend`.
8. **Thêm `AI` vào `CareLogSource`** để lọc nhật ký do AI gửi (đề xuất: đồng ý).
9. **Phạm vi dữ liệu**: chấp nhận tin khách nhắn tới được lưu (cắt độ dài, TTL) để hiển thị cho nhân viên, hay chỉ lưu trạng thái gửi.

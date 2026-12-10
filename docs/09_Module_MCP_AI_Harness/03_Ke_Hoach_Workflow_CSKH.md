# Kế hoạch: workflow chăm sóc khách hàng (CSKH) cho AI agent

Ngày lập: 2026-12-04 · Cập nhật 2026-12-07 · Trạng thái: **bản kế hoạch, chưa có mã** · Oniichan đã chốt mục 7. **Đầu vào upload chỉ là JSON chuẩn hóa, không nhận HTML (mục 7 điểm 15).** **Làm giao diện trước, trên prototype `stnd-crm-unified` với dữ liệu giả, để Oniichan duyệt (mục 5, điểm 16).** Chế độ tự động chờ Zalo, v1 chỉ làm biến chờ (điểm 11).
Phụ thuộc: [02 Token theo tài khoản](02_Ke_Hoach_Token_Theo_Tai_Khoan.md) (AI chạy với danh tính và quyền của chủ token) và nhóm E của file 02 (gỡ "Đề xuất của AI").

## 1. Mục tiêu

Nhân viên upload một mẫu workflow CSKH (**workflow riêng của từng tài khoản**, không dùng chung). Đầu vào là **file JSON chuẩn hóa** (không nhận HTML); hệ thống kiểm tra chặt rồi lưu các bước và điều kiện linh hoạt trong DB. Nhân viên gán workflow cho khách và bật "cho phép agent chăm sóc". **AI agent ngoài chỉ được làm nghiệp vụ chăm sóc trên khách đã bật, theo đúng workflow của khách đó**, và chỉ thấy khách mà tài khoản chủ token truy cập được. Agent có **hai chế độ chăm**: (1) **thông báo** (mặc định): agent soạn "giờ nào, nhắn khách nội dung gì" và gửi thông báo cho người chăm sóc để nhân viên tự nhắn; (2) **tự động** (**chờ Zalo, v1 chỉ có biến chờ**): agent tự nhắn khách qua kênh của nó và không gửi thông báo. Cả hai đều ghi vào lịch sử để biết khách đang ở bước nào và nội dung đã gửi/đề xuất là gì. Chỉ **người chăm chính** của khách bật watch, chọn workflow và chế độ tự động. Tiến độ hiện trên cây sơ đồ ở màn khách.

Cách hiểu của Neptune ở mục "điều kiện (có mã)": mỗi bước và mỗi điều kiện đều có **mã định danh** (vd `B2`, `B2.C1`), dùng để liên kết lịch sử chăm sóc về đúng node. Điều kiện chỉ là lời + thời gian, không phải mã chạy được (3.2).

## 2. Kết quả đọc mẫu (Oniichan gửi 2026-12-04)

Mẫu đã chép vào `samples/workflow-simona-heights-nha-dau-tu.html` (69 KB). Từ 2026-12-07 mẫu này **không còn là đầu vào của hệ thống**; nó chỉ là nguồn để chuyển sang JSON chuẩn (làm file mẫu và "đáp án vàng" ở W0) và cho biết JSON chuẩn phải chứa được những gì.

**Cấu trúc của mẫu (JSON chuẩn phải chứa được)**
- Một trang HTML tự chứa (Tailwind CDN + CSS + JS nội tuyến), do AI sinh ra. Không có dữ liệu dạng JSON thuần.
- **Dữ liệu chi tiết** nằm trong một hằng JS `const D = { ... }` gồm **54 mục** khóa theo mã (`ketban`, `b1`, `lienlac`, `T1`..`T13`, `G1`..`G4`, `1A`..`1D`, `th1`..`th3`, `xemnha`, `nuoiduong`, `dung`...). Mỗi mục có: `e` giai đoạn, `h` tiêu đề, `g` mục tiêu, `s` danh sách bước, `m` mẫu câu (có mã `Z1`, `Z1a`, `Z2`... và chỗ trống `[tên]` điền theo từng khách), `t` lưu ý, `q` tình huống, `n` bước kế tiếp (chỉ có ở lộ trình 30 ngày).
- **Sơ đồ** nằm ở phần HTML: loại node suy ra từ class (`node` việc cần làm, `node-call` cuộc gọi, `node-decide` rẽ nhánh, `node-good` kết quả mong muốn, `node-end` dừng/đóng, `stop` mốc theo ngày `N0..N30`, `stop-rest` ngày nghỉ không liên hệ, `row` bước con theo ngày, `sub` nhóm nhánh 1A..1D).
- **Cạnh (đường đi) không được khai báo rõ.** Chúng nằm ở thứ tự trong trang, nhãn mũi tên ("trong 15 phút", "vẫn không", "Có/Không", "Nóng, Ấm"), trường `n`, và các khối `move` ("Khách không tương tác bắt đầu đọc tin → Trường hợp 2").
- Có lỗi dữ liệu thật: **14 phần tử trùng `id="rest"`**, nên không thể tin `id` làm mã node cho mọi trường hợp.
- Điều kiện chủ yếu là **phản ứng của khách** ("đọc không trả lời", "3 tin chỉ xem", "hủy hẹn") và **thời gian** ("trong 15 phút", "ngày 4"), không tra được từ dữ liệu CRM.

**Hệ quả cho thiết kế (sau quyết định dùng JSON chuẩn)**
1. **Không có bộ đọc HTML, không suy luận cạnh, không đoán `MEETING`.** Đường đi (cạnh), loại node, bước hẹn gặp đều do **file JSON khai báo rõ**. Người/AI chuyển đổi chịu trách nhiệm đọc mẫu và nối cạnh; hệ thống chỉ kiểm tra và hiển thị để nhân viên xem lại trước khi công bố.
2. Vì vậy các lỗi của mẫu HTML (14 `id="rest"` trùng, cạnh nằm ngầm trong nhãn mũi tên) **không chạm tới backend**: JSON có mã trùng bị từ chối kèm vị trí lỗi.
3. Bộ đánh giá điều kiện tự động (`expr`) **bỏ khỏi v1**: điều kiện là lời + thời gian, do agent/nhân viên xét và báo mã đã chọn.

## 3. Thiết kế đích

### 3.1 Dữ liệu (số bước không cố định, tương thích ngược)

Workflow là **đồ thị lưu trong một tài liệu**, không phải bảng cố định theo số bước.

`care_workflows` (đầu mục, một dòng mỗi workflow): `name`, `description`, `ownerId` (chỉ chủ thấy và dùng), `status` (`DRAFT`/`ACTIVE`/`ARCHIVED`), `currentVersion`, `source` `{ fileName, sha256 }` (không lưu file gốc, nội dung đã nằm trong version), `warnings[]` (cảnh báo kiểm tra, không chặn). Chỉ lưu trữ, **không xóa**.

`care_workflow_versions` (**bất biến** sau khi công bố, **không bao giờ xóa**, mỗi lần upload lại sinh version mới): `workflowId`, `version`, `startNode`, `nodes[]`, `edges[]`, `status` (`DRAFT` xem trước / `PUBLISHED`).
- Node: `code` (**do file JSON đặt**, bắt buộc, duy nhất trong version, **không sửa được sau upload**; version mới thì file mới, link cũ vẫn đúng vì luôn kèm version), `title`, `kind` (`TASK`/`CALL`/`DECISION`/`GOAL`/`END`/`REST`/`MEETING` bước hẹn gặp khách), `stage` (giai đoạn), `goal`, `steps[]` (việc cần làm), `templates[]` (`{ code, text, placeholders[] }`, vd `Z1`, chỗ `[tên]` do agent điền theo khách), `notes`, `situations[]`, `dayOffset?` (mốc ngày), `channel?`. Trường lạ trong file bị từ chối (không có ô `meta` giữ rác).
- Edge: `from`, `to`, `label`, `order`, `condition?` `{ code, text, afterMinutes?, afterDays? }`. Cạnh luôn khai báo rõ nên **bỏ trường `confidence`**.
- Giới hạn: tối đa 200 node, 500 edge, file 2 MB (chặn ở boundary).

Khách hàng (thêm trường có mặc định): `agentCare: { enabled: false, workflowId: null, version: null, autoSend: false }`. Mặc định không watch, không tự động. Có index để lọc nhanh khách đang watch.

Tài khoản nhân viên (thêm trường mặc định `false`): `agentAutoCare` = "cho phép agent tự chăm **mọi khách đang watch** của tôi". **Chế độ hiệu lực** của một khách do backend tính mỗi request: `AUTO` khi khách đang watch **và** (`agentCare.autoSend` **hoặc** `agentAutoCare` của người chăm chính); còn lại là `NOTIFY`. Chế độ chỉ phụ thuộc khách và người chăm chính, không phụ thuộc token gọi (token nào được phép gọi do 3.3 quyết).

**Biến chờ Zalo (v1):** hai trường `agentCare.autoSend` và `agentAutoCare` vẫn có trong schema (mặc định `false`, dữ liệu sau này không phải đổi), nhưng backend tính chế độ hiệu lực qua **một cờ cấu hình duy nhất** `AGENT_AUTO_CARE_AVAILABLE` (mặc định `false`, đặt trong một hàm `isAutoCareAvailable()` để sau này thay bằng "có kết nối Zalo"). Cờ tắt thì `effectiveMode` **luôn là `NOTIFY`** dù hai trường có được bật. Cờ này cũng là chỗ duy nhất cần đổi khi có Zalo.

`customer_workflow_progress` (một dòng mỗi lần gán): `customerId`, `workflowId`, `version`, `assignedBy`, `visited[]` (`{ nodeCode, at, kind: REMINDER|CARE_MESSAGE|APPOINTMENT, delivery: NOTIFIED|SENT_BY_AGENT|NONE, scheduledAt?, appointmentId?, text, conditionCode?, careLogId, byCredentialId }`), `endedAt`, `endedReason` (`REPLACED`/`DISABLED`/`PRIMARY_CHANGED`). Mỗi lần agent ghi nhận một bước chăm (gửi thông báo hoặc tự nhắn khách) ở một node thì thêm một mục `visited`; node hiện tại = mục cuối. Đổi workflow = đóng dòng cũ và mở dòng mới, dòng cũ **giữ nguyên để tra cứu** (khách đang chạy bản nào, đến node nào).

Nhật ký chăm sóc: thêm nguồn `CareLogSource.AGENT_NOTICE` và trường mặc định `null` `workflowRef: { workflowId, version, nodeCode }`. Backend **tự ghi** một dòng nhật ký này mỗi khi agent gửi thông tin (không phải AI viết tự do), ghi rõ bước, cách gửi và **nguyên văn nội dung**, vd "[B3] Agent đã nhắn khách: ..." (tự động) hoặc "[B3] Agent nhắc nhân viên nhắn khách lúc 09:00 ngày 12/12: ..." (thông báo). **Dòng này không được tính là lần liên hệ khách**: phải kiểm các chỗ dùng ngày chăm sóc gần nhất (khách "lâu chưa chăm", nhắc `STALE_CUSTOMER`...) và loại nguồn này ra.

Khách gắn với **version cụ thể**, nên upload lại workflow không làm hỏng tiến độ đang chạy. Màn khách hiện "đang chạy bản v2, có bản mới v3" và nút chuyển (chuyển = đóng tiến độ cũ, mở mới ở node đầu).

### 3.2 Nhập liệu: JSON chuẩn hóa (không nhận HTML)

**Định dạng** `care-workflow` `schemaVersion: 1`, một file `.json` (UTF-8, tối đa 2 MB):

```json
{
  "schemaVersion": 1,
  "name": "Chăm sóc nhà đầu tư Simona Heights",
  "description": "…",
  "startNode": "N02",
  "nodes": [
    { "code": "N02", "title": "Kết bạn Zalo", "kind": "TASK", "stage": "Mở đầu",
      "goal": "…", "steps": ["…"], "notes": "…", "situations": ["…"],
      "templates": [ { "code": "Z1", "text": "Chào [tên], …", "placeholders": ["tên"] } ],
      "dayOffset": 0, "channel": "ZALO" },
    { "code": "N29", "title": "Hẹn xem nhà", "kind": "MEETING" }
  ],
  "edges": [
    { "from": "N02", "to": "N29", "label": "Khách đồng ý",
      "condition": { "code": "N02#dongy", "text": "Khách trả lời đồng ý", "afterMinutes": 15 } }
  ]
}
```

**Kiểm tra (chặn, trả 422 kèm danh sách lỗi có đường dẫn JSON như `/nodes/3/code`)**: đúng `schemaVersion`; có `startNode` và trỏ tới node có thật; `nodes[].code` khớp `^[A-Za-z0-9._-]{1,40}$` và duy nhất; `kind` thuộc danh sách; mọi `edges[].from/to` trỏ tới node có thật; `condition.code` duy nhất (thiếu thì backend sinh `<from>.C<n>`); độ dài từng trường, tối đa 200 node, 500 cạnh; trường lạ và khóa `__proto__`/`constructor` bị từ chối. **Cảnh báo (không chặn, lưu ở `warnings[]`, hiện ở màn xem trước)**: node không tới được từ `startNode`; không có node `END`/`GOAL`; node `MEETING` không có cạnh ra. Đồ thị **được phép có vòng** (vòng nhắc lại), engine không giả định đồ thị là cây.

**Chuẩn hóa dữ liệu từ nguồn khác (HTML, Word, tài liệu bất kỳ)**: ngoài hệ thống. Người dùng nhờ AI của họ (hoặc làm tay) chuyển sang JSON theo schema. Để việc đó đáng tin, CRM cung cấp ngay trên màn upload ba thứ: (1) **JSON Schema** tải về (`care-workflow.schema.json`, cùng file backend dùng để kiểm tra, một nguồn duy nhất), (2) **prompt hướng dẫn AI chuyển đổi** (nút "Sao chép", nội dung: đọc nguồn, đặt mã ổn định, khai báo cạnh rõ, đánh dấu `MEETING`, không bịa bước, báo chỗ không chắc), (3) **file mẫu** (đáp án vàng chuyển từ mẫu Simona).

**Upload**: `@fastify/multipart` có sẵn. File không phải JSON (đuôi, MIME, hoặc nội dung không parse được) bị từ chối `415 WORKFLOW_FORMAT_UNSUPPORTED` kèm gợi ý "chuyển sang JSON theo hướng dẫn". Kiểm tra chạy **đồng bộ** (file ≤ 2 MB, chỉ `JSON.parse` + kiểm schema, không gọi ngoài) nên **không cần Background Job**: thành công trả `201` + bản **xem trước** (`DRAFT`), thất bại trả `422` + danh sách lỗi.

**Xem trước rồi công bố**: màn xem trước chỉ đọc (cây sơ đồ + danh sách node + cảnh báo). Muốn sửa thì **sửa file JSON rồi upload lại** (ra bản xem trước mới), không có trình sửa nháp trong CRM. Bấm "Công bố" mới khóa thành version bất biến. Không bao giờ tự công bố.

**An toàn**: chỉ `JSON.parse` dữ liệu, không thực thi gì; mọi chuỗi được cắt ký tự điều khiển, **không bao giờ hiển thị thô** (UI luôn escape); không lưu file gốc; giới hạn kích thước chặn ở boundary.

Không dùng LLM trong backend. Điều kiện: lưu lời (`text`) kèm thời gian (`afterMinutes/afterDays`) nếu có. Engine **không tự đánh giá** điều kiện; agent/nhân viên xét và báo `conditionCode` khi đi tiếp, backend chỉ kiểm cạnh đó có tồn tại từ node hiện tại.

### 3.3 Chặn quyền agent và ai được chỉnh

- **Chỉ người chăm chính** (`primaryAssigneeId`) của khách được: bật/tắt watch, chọn/đổi workflow, bật/tắt tự động của khách đó. Admin, Manager, người chăm phụ không được (đọc thì được). Giao diện ẩn/khóa nút kèm lời giải thích. Đây thay cho "quyền sửa khách" ở quyết định cũ.
- **Agent chỉ chăm được khách khi token thuộc chủ workflow đang chạy của khách** (chính là người chăm chính, vì chỉ người đó gán workflow). Token của người chăm phụ, Manager, Admin **không ghi nhận bước chăm và không tạo lịch hẹn** cho khách đó dù khách nằm trong phạm vi xem của họ: bị từ chối 403 `AGENT_NOT_WORKFLOW_OWNER`. Họ vẫn đọc được khách và workflow (chỉ đọc) và vẫn nhận thông báo do agent của người chăm chính gửi. `get_customer_workflow` trả thêm `canAct` (true khi token thuộc chủ workflow) để agent biết sớm và bỏ qua khách `canAct=false` khi lọc `agentCare=true`.
- **Khi người chăm chính đổi** (chuyển chăm sóc): watch và `autoSend` tự tắt, tiến độ đóng với `PRIMARY_CHANGED`, vì workflow là của người cũ. Người mới tự gán workflow của mình. Làm trong cùng transaction với việc đổi nhóm chăm sóc (`care-team.service.ts`).
- **Lọc khách đang watch bằng tham số** (không ép ngầm): thêm `agentCare=true|false` vào API danh sách và đếm khách (`GET /crm/customers`, `.../count`), vào MCP `list_customers`/`count_customers`, và vào **bộ lọc trên giao diện**. Quyền xem khách của AI vẫn do phạm vi tài khoản chủ token quyết định như hiện nay. Skill `realestate-crm-care` dặn agent luôn truyền `agentCare=true`.
- **Chặn ghi ở backend, một chỗ**: route ghi nhận bước chăm (3.7) của AI chỉ chạy khi khách đang watch, có workflow, node nằm trong **tập node kế tiếp hợp lệ** do engine tính, tạo lịch hẹn thì node phải là `MEETING`, và `delivery` khớp chế độ hiệu lực (3.1). Sai thì `BusinessException`: khách chưa watch 409 `AGENT_CARE_NOT_ENABLED`; lệch chế độ 409 `AGENT_MODE_MISMATCH` (vd báo "đã nhắn khách" khi khách ở chế độ thông báo).
- **Chế độ tự động chưa mở**: `delivery: SENT_BY_AGENT` có trong kiểu (enum) nhưng route từ chối khi `isAutoCareAvailable()` là `false` (409 `AGENT_AUTO_UNAVAILABLE`). Khi có Zalo, chỉ bật cờ và thêm bước gửi tin.
- Chống ghi trùng: mỗi (khách, node, loại) một lần, nên nhiều token của cùng một chủ, hoặc agent gọi lặp, không ghi đôi (lần hai trả 409 kèm thông tin lần đã ghi).
- Bật/tắt watch/tự động có hiệu lực ngay (kiểm DB mỗi request, không nằm trong JWT).
- Test khóa: AI không ghi được cho khách chưa watch; người chăm phụ/Manager/Admin bật watch bị từ chối; token của người chăm phụ/Manager/Admin gọi ghi bước chăm hoặc tạo lịch hẹn bị từ chối (`AGENT_NOT_WORKFLOW_OWNER`); lệch chế độ bị từ chối; tham số `agentCare` lọc đúng; người dùng thường không bị ảnh hưởng.

### 3.4 Engine tiến độ

Một service thuần (không IO) tính `nextNodes(workflow, progress)` (các cạnh đi ra từ node hiện tại, kèm thời điểm sớm nhất cho phép nếu có `after*`) và `applyStep(...)`. Dùng chung cho API agent và màn hình. Mỗi bước ghi tiến độ + nhật ký `AGENT_NOTICE` + audit trong cùng transaction (nhiều collection).

### 3.5 API

| Route | Ai | Việc |
|---|---|---|
| `POST /crm/workflows` (multipart `.json`) | nhân viên CRM | upload JSON chuẩn: `201` + bản xem trước, hoặc `422` + danh sách lỗi, `415` nếu không phải JSON; `Idempotency-Key` |
| `GET /crm/workflows`, `GET /crm/workflows/:id` | **chủ workflow** | danh sách `{data, meta}`, chi tiết (nodes/edges). Người khác 404 |
| `POST /crm/workflows/:id/versions` (multipart `.json`) | chủ | upload bản mới của workflow (ra bản xem trước mới, thay cho "sửa nháp") |
| `POST /crm/workflows/:id/publish` · `/archive` | chủ | công bố bản xem trước, lưu trữ (workflow đang có khách chạy vẫn lưu trữ được, khách đó giữ tiến độ) |
| `PUT /crm/customers/:id/agent-care` | **người chăm chính** | gán workflow của mình, bật/tắt watch, bật/tắt tự động của khách |
| `PUT /me/agent-settings` | chính chủ tài khoản | **chờ Zalo, chưa làm ở v1.** Bật/tắt `agentAutoCare` |
| `GET /crm/customers/:id/workflow` | người xem được khách (và AI) | workflow đang chạy (đúng version, chỉ đọc), tiến độ, node kế tiếp, **chế độ hiệu lực** (`NOTIFY`/`AUTO`). Xem được cả khi workflow thuộc người khác |
| `GET /crm/customers?agentCare=true` | ai xem được khách | tham số lọc mới (3.3) |
| `POST /crm/customers/:id/workflow/appointments` | **AI** (scope `WRITE_APPOINTMENT`) | tạo lịch hẹn ở bước hẹn gặp (node `MEETING`) (3.7) |
| `POST /crm/customers/:id/workflow/steps` | **AI** (scope `PROPOSE`) | ghi nhận bước chăm: gửi thông báo (chế độ thông báo) hoặc báo đã tự nhắn khách (chế độ tự động) (3.7) |
| Bulk: `ASSIGN_WORKFLOW`, `SET_AGENT_CARE` (+ `SET_AGENT_AUTO` **chờ Zalo, chưa làm**) | **người chăm chính** từng khách | thêm vào `BulkOperationType` có sẵn |

### 3.6 Chỉnh sửa hàng loạt

Thêm ba thao tác vào module `bulk-operations` hiện có (cùng cơ chế báo cáo thành công/thất bại từng khách): `ASSIGN_WORKFLOW` (payload `workflowId`), `SET_AGENT_CARE` (payload `enabled`), `SET_AGENT_AUTO` (payload `autoSend`, **chờ Zalo, v1 chưa làm**). Quyền kiểm **từng khách**: người thao tác không phải chăm chính của khách nào thì khách đó bị bỏ qua với lý do `NOT_PRIMARY_ASSIGNEE`. Chỉ gán được workflow **của chính người thao tác**. Bật watch mà khách chưa có workflow thì bỏ qua và báo lý do. Giao diện danh sách khách thêm hai hành động (gán workflow, bật/tắt watch) vào thanh thao tác hàng loạt.

### 3.7 Hai chế độ chăm và ghi nhận bước chăm

Một route `POST .../workflow/steps` (`Idempotency-Key`, giới hạn gọi/giờ theo token như nhắc việc), thân: `nodeCode`, `kind` (`CARE_MESSAGE` nhắn khách, `REMINDER` nhắc nhân viên việc khác), `delivery` (`NOTIFY_STAFF`/`SENT_BY_AGENT`), `text` (**nội dung cần nhắn / đã nhắn khách**), `scheduledAt?` (**ngày giờ nhắn khách**, giờ nhắn tin, **khác** với lịch hẹn gặp khách ở dưới), `conditionCode?`. Agent xem `effectiveMode` ở `get_customer_workflow` rồi chọn đúng `delivery`.

**Chế độ thông báo (`NOTIFY`, mặc định).** Agent không nhắn khách. Backend, trong một transaction:
1. kiểm các điều kiện ở 3.3;
2. ghi tiến độ (`delivery: NOTIFIED`) và nhật ký `AGENT_NOTICE` có `workflowRef` + nội dung;
3. tạo thông báo qua `NotificationDispatcher` (luật dự án), loại mới `WORKFLOW_NOTICE`: "lúc 09:00 ngày 12/12 nhắn khách A nội dung: ...", **tới toàn bộ người chăm sóc khách**, link sâu tới node. Nếu `scheduledAt` ở tương lai thì thông báo **đến đúng giờ đó** (dùng cơ chế nhắc việc `reminders` đang có, kiểm giới hạn `AI_REMINDER_*`; không khớp thì làm hẹn giờ riêng bằng BullMQ delayed job), không có `scheduledAt` thì gửi ngay.

**Chế độ tự động (`AUTO`) — CHỜ ZALO, v1 chưa làm.** Thiết kế giữ lại để sau này cắm vào. Agent tự nhắn khách bằng kênh của nó (CRM **không** gửi tin cho khách), rồi báo lại `delivery: SENT_BY_AGENT`. Backend ghi tiến độ (`SENT_BY_AGENT`) và nhật ký `AGENT_NOTICE` có nội dung đã nhắn, **không gửi thông báo**.

Cả hai chế độ để lại đúng một dấu vết trong lịch sử: bước nào, nội dung gì, ai (token nào) ghi. `REMINDER` chỉ dùng được ở chế độ thông báo.

**Bước hẹn gặp (`APPOINTMENT`).** "Lịch hẹn" thật của CRM (`crm/appointments`) vẫn là chức năng nhân viên tự tạo như hiện nay. Thêm: khi workflow có bước hẹn gặp khách (node `MEETING`), agent **cũng được tạo lịch hẹn**. Làm bằng route riêng `POST .../workflow/appointments` (không mở `POST /crm/appointments` thô cho AI), thân gồm `nodeCode`, nội dung lịch hẹn theo DTO tạo lịch hẹn hiện có (giờ hẹn, nơi hẹn, ghi chú), `Idempotency-Key`. Trong một transaction: tạo lịch hẹn qua `AppointmentsWriteService` (giữ nguyên luật hiện có: trùng giờ, người phụ trách phải thuộc nhóm chăm sóc, audit nguồn `ai`; người phụ trách mặc định là người chăm chính), ghi tiến độ (`kind: APPOINTMENT`, `delivery: NONE`, `appointmentId`), ghi nhật ký `AGENT_NOTICE` ("[B7] Agent đã tạo lịch hẹn lúc ..."), và gửi thông báo qua Dispatcher cho nhóm chăm sóc (dùng thông báo lịch hẹn mới sẵn có nếu đã phát, tránh bắn đôi). Điều kiện: khách đang watch, node phải là `MEETING` và nằm trong node kế tiếp hợp lệ. **Không phụ thuộc Zalo** vì đây là ghi dữ liệu CRM, không nhắn khách; chạy được ở v1. Cần scope mới **`WRITE_APPOINTMENT`** (không có mặc định, chủ token chủ động chọn khi tạo token; thêm vào `agent-scope-policy.ts` và danh sách scope ở giao diện Token AI của file 02). Loại thông báo mới thêm vào "Cài đặt thông báo".

### 3.8 Giao diện (Admin App)

- **Menu cá nhân**: thêm "Cài đặt workflow" (dưới "Token AI", dưới "Cài đặt thông báo"), đến `/account/workflows`: danh sách, upload JSON (kèm nút tải JSON Schema, sao chép prompt hướng dẫn AI, tải file mẫu), hiện lỗi kiểm tra theo đường dẫn, xem trước, công bố, lưu trữ. Công tắc **"Cho phép agent tự chăm mọi khách đang watch của tôi"** (`agentAutoCare`) sẽ đặt ở trang này, kèm cảnh báo rõ rằng agent sẽ tự nhắn khách. **v1: hiện dạng khóa kèm chữ "Chờ kết nối Zalo", chưa gọi API.**
- **Cây sơ đồ** `WorkflowTree`: component dùng chung cho màn cài đặt (xem trước) và màn khách (đánh dấu tiến độ). Số node không cố định nên cần layout tự động. Thư viện đồ thị chưa có trong dự án; làm **một bản thử nhỏ** so sánh (a) React Flow + dagre, (b) SVG tự vẽ cho cây thưa, rồi chọn (W7). Phải dùng được bằng bàn phím và có chế độ danh sách chữ cho người dùng màn nhỏ.
- **Màn chi tiết khách**: thêm vùng "Chăm sóc theo workflow" gọn: tên workflow, bật/tắt watch, công tắc tự động của khách (v1: khóa, "Chờ kết nối Zalo"), chế độ hiệu lực đang áp dụng, % node đã qua, bước gần nhất. Các công tắc và nút đổi workflow chỉ bật được cho người chăm chính; người khác thấy dạng chỉ đọc kèm lời giải thích. **Bấm mới tải/chuyển** sang màn `/crm/customers/:id/workflow` (lazy) có cây sơ đồ, node đã qua được đánh dấu, nội dung agent đã gửi ở từng node. Người chăm sóc khác (không phải chủ workflow) xem được tiến độ ở đây, chỉ đọc.
- **Lịch sử chăm sóc**: bản ghi có `workflowRef` hiện mã node + link đến node tương ứng trong cây.
- **Danh sách khách**: **bộ lọc "đang watch"** (dùng tham số `agentCare`), cột trạng thái, hành động hàng loạt mới.
- Dùng React Query (không `useEffect`), Skeleton khi tải, đồng bộ sang `stnd-crm-unified`.

### 3.9 MCP

- Tool mới: `get_customer_workflow` (workflow + tiến độ + node kế tiếp + `effectiveMode`, scope `READ`), `send_care_notice` (chế độ thông báo), gọi route `steps`; `create_care_appointment` (tạo lịch hẹn ở node `MEETING`, scope `WRITE_APPOINTMENT`, `idempotent`), gọi route `appointments`. `report_care_sent` (chế độ tự động) **chờ Zalo, chưa làm ở v1**; tool đó dùng cùng route, scope `PROPOSE`, `idempotent`. `list_customers`/`count_customers` thêm tham số `agentCare`. `create_care_log` **không đổi**.
- Cập nhật README, `verify-surface.mjs`, `openapi.snapshot.json`, skill `realestate-crm-care` (quy trình: lọc `agentCare=true` → đọc `effectiveMode` và node kế tiếp → soạn nội dung → `NOTIFY`: gửi thông báo rồi dừng. Tuyệt đối không nhắn khách. Phần `AUTO` thêm vào skill khi có Zalo).

## 4. Đầu việc

Tuần tự; mỗi việc kết thúc bằng một kiểm chứng.

**Đợt UI (làm TRƯỚC mọi việc backend; chỉ trong `stnd-crm-unified`, dữ liệu giả, không backend)**

Mục đích: Oniichan xem và duyệt cách hiển thị và quản lý mới trước khi tốn công viết backend. Làm theo quy ước prototype (mock ở lớp API/hook, giao diện giữ nguyên bề mặt với Admin App; mock xem `stnd-crm-unified/README.md`). Dùng tài khoản mẫu có sẵn: **Thảo** (STAFF, thử vai người chăm chính), **Tuấn** (STAFF, cùng nhóm, thử vai người chăm phụ), **Hạnh** (MANAGER, chỉ xem), **Admin**.

- **U0. Dữ liệu mẫu**: tay-chuyển mẫu Simona sang JSON chuẩn (đây chính là phần đầu của W0: file `care-workflow` vàng, kèm bản nháp JSON Schema), nạp làm mock workflow. Thêm 1 file lỗi để minh họa màn báo lỗi (mã trùng, cạnh trỏ sai, node mồ côi). Mock thêm vài khách: đang watch/chưa watch, chạy bản cũ (v1 so với v2), đã có tiến độ ở vài node, có người chăm phụ.
- **U1. `WorkflowTree` (việc quyết định, làm bản thử trước)**: dựng cây sơ đồ với mẫu Simona (hàng chục node, rẽ nhánh, vòng). So sánh (a) React Flow + dagre, (b) SVG tự vẽ; chọn theo: dễ đọc, kéo/zoom, đánh dấu node đã qua/hiện tại/kế tiếp, tô node `MEETING`, bàn phím, chế độ danh sách chữ cho màn nhỏ, kích thước gói. Ghi kết quả chọn vào file này.
  - **Kết quả (2026-12-08): chọn React Flow (`@xyflow/react` 13) + dagre (`@dagrejs/dagre` 3).** Phương án (b) SVG tự vẽ không làm bản thử vì ba việc khó nhất (zoom/kéo khung, bản đồ thu nhỏ, chỉ dựng phần đang nhìn thấy cho 200 nút) đã có sẵn ở React Flow. Dagre tính luôn đường vòng cho cạnh quay ngược nên vòng lặp không cắt xuyên nút. Cây chỉ xem, không kéo nút (đường cạnh do dagre tính, kéo nút thì cạnh không theo). Hướng mặc định dọc: Simona dọc 2459x8857 px, ngang 19871x1060 px. Thời gian xếp (vitest, máy dev): Simona thực tế 71 nút/91 cạnh (tài liệu ghi 54) khoảng 100 ms; đồ thị thử 200 nút/310 cạnh có vòng khoảng 300 ms; trong trình duyệt Simona khoảng 60 ms, 200 nút khoảng 320 ms; 200 nút chỉ dựng phần nhìn thấy nên cuộn/zoom vẫn mượt. Kích thước gói: phần `WorkflowTree` + React Flow + dagre đo riêng khoảng 408 kB (121 kB gzip) JS và 16 kB (2,7 kB gzip) CSS; gói chính không đổi (1.001 kB) vì cây chưa được route nào nạp, màn dùng cây nên nạp lười (`React.lazy`) để khỏi tăng gói khởi động. Đã kiểm bằng Playwright: chọn nút bằng chuột và bàn phím (Tab, Enter/Space), tìm nút theo mã, chuyển danh sách chữ. Mã: `src/modules/crm/workflows/` (`WorkflowTree`, `WorkflowTextList`, `WorkflowNodeDetail`).
- **U2. Cài đặt workflow** (`/account/workflows`, mục mới trong menu cá nhân dưới "Token AI"): danh sách workflow của tôi, upload JSON (nút tải JSON Schema, sao chép prompt, tải file mẫu), màn báo lỗi theo đường dẫn, màn xem trước (cây + danh sách node + cảnh báo), công bố, lưu trữ, upload bản mới; công tắc "agent tự chăm mọi khách đang watch của tôi" ở dạng khóa "Chờ kết nối Zalo".
- **U3. Màn khách**: vùng "Chăm sóc theo workflow" gọn (tên, watch, công tắc tự động khóa, chế độ hiệu lực, % tiến độ, bước gần nhất, thanh "đang ở bản v1, có bản v2" + nút chuyển) và màn `/crm/customers/:id/workflow` (cây có đánh dấu tiến độ, nội dung agent đã gửi ở từng node, nút đổi workflow). **Hai trạng thái xem**: người chăm chính (bật được) và người chăm phụ/Manager (chỉ đọc kèm lời giải thích). Lịch sử chăm sóc có dòng `AGENT_NOTICE` kèm mã node + link tới node.
- **U4. Danh sách khách**: bộ lọc "đang watch", cột trạng thái, hai thao tác hàng loạt (gán workflow, bật/tắt watch) kèm báo cáo từng khách, gồm dòng bị bỏ qua `NOT_PRIMARY_ASSIGNEE`.
- **U5. Thông báo**: thông báo `WORKFLOW_NOTICE` (giờ + nội dung cần nhắn khách) trong chuông và mục mới ở "Cài đặt thông báo"; hiện lịch hẹn do AI tạo (nhãn "tạo bởi AI: tên token").
- **U6. Token AI** (file 02): mục "Token AI" ở menu cá nhân + `/account/ai-tokens` (bảng, tạo/sửa/xoay/bật-tắt/xóa, hộp thoại hiện token một lần, danh sách scope gồm `WRITE_APPOINTMENT`), nút "Token AI" ở Quản lý tài khoản của Admin (`/users/:id/ai-tokens`), và **gỡ** màn "Tài khoản AI" + màn/huy hiệu "Đề xuất của AI" khỏi prototype.
- **Kiểm đợt UI**: `npm run lint`, `npm test`, `npm run build` của prototype; chạy lên và đi qua đủ các tài khoản mẫu (chụp màn hình từng trạng thái để gửi Oniichan duyệt). **Dừng ở đây chờ Oniichan duyệt/chỉnh** rồi mới sang W1 trở đi.

- **W0. Chốt định dạng JSON** (phần file vàng đã làm ở U0; còn lại: JSON Schema cuối cùng, prompt hướng dẫn): viết JSON Schema `care-workflow.schema.json` (nguồn duy nhất cho backend và cho nút tải về), viết prompt hướng dẫn AI chuyển đổi, và **tay-chuyển mẫu Simona (54 mục chi tiết + sơ đồ) sang JSON chuẩn** làm file mẫu/đáp án vàng. Kiểm: file vàng qua schema, đủ node, cạnh, `MEETING`; một AI thử chuyển lại mẫu bằng prompt cho kết quả qua schema (đo xem prompt có đủ tốt, sửa prompt nếu không).
- **W1. Kiểu dữ liệu**: schema `care_workflows`, `care_workflow_versions`, `customer_workflow_progress`, trường mới ở khách (`agentCare`), tài khoản (`agentAutoCare`) và nhật ký; kiểu TypeScript cho node/edge/condition/progress (trạng thái hợp lệ là kiểu, không là chuỗi tự do). Kiểm: test schema, dữ liệu cũ đọc được.
- **W2. Kiểm tra JSON + upload**: multipart, `JSON.parse`, kiểm schema (cùng file ở W0) + luật 3.2 (mã trùng, cạnh trỏ sai, giới hạn, khóa nguy hiểm), cảnh báo, trả `422` theo đường dẫn. Đồng bộ, không job. Kiểm: file vàng qua; ca lỗi (mã trùng, cạnh trỏ node không có, thiếu `startNode`, trường lạ, `__proto__`, quá 200 node/2 MB, HTML đưa vào, JSON hỏng) bị từ chối đúng mã lỗi và đúng đường dẫn; node không tới được chỉ cảnh báo.
- **W3. API quản lý workflow**: tạo/liệt kê/xem/upload bản mới/công bố/lưu trữ, audit, quyền chủ workflow (người khác 404). Kiểm: integration spec.
- **W4. Engine**: `nextNodes`, `applyStep` (không có bộ đánh giá điều kiện). Kiểm: test đơn vị bảng (nhiều hình dạng đồ thị: tuyến tính, rẽ nhánh, hợp nhánh, node cuối).
- **W5. Watch + chế độ + tham số lọc + chặn ghi**: `PUT /agent-care` (chỉ người chăm chính; nhận cả `autoSend` nhưng chỉ lưu, chưa có tác dụng), hàm `isAutoCareAvailable()` + cờ `AGENT_AUTO_CARE_AVAILABLE=false`, tính chế độ hiệu lực (luôn `NOTIFY` khi cờ tắt), tham số `agentCare` ở danh sách/đếm khách, chống ghi trùng, tắt watch khi đổi người chăm chính, gate `AGENT_NOT_WORKFLOW_OWNER` (token phải thuộc chủ workflow), `canAct` ở `get_customer_workflow`. Kiểm: integration, người chăm phụ/Manager/Admin bị từ chối bật, đổi chăm chính thì watch tắt, lọc đúng.
- **W6. Hàng loạt**: `ASSIGN_WORKFLOW`, `SET_AGENT_CARE` (kiểm chăm chính từng khách; `SET_AGENT_AUTO` để sau) + cập nhật test khóa quyền `bulk-operations.rights.lock.spec.ts`.
- **W7. Ghi nhận bước chăm + thông báo + nhật ký**: route `steps` hai chế độ, thông báo hẹn giờ theo `scheduledAt`, loại `WORKFLOW_NOTICE`, nhật ký `AGENT_NOTICE` (loại khỏi mọi phép tính "lần chăm sóc gần nhất"), deep link, mục ở Cài đặt thông báo. Kiểm: test như `care-logs.notifications.spec.ts` (đi qua Dispatcher), chế độ `AUTO` không phát thông báo, lệch chế độ bị từ chối, và test "khách lâu chưa chăm" không bị reset bởi nhật ký AGENT_NOTICE.
- **W8. MCP**: ba tool mới (`get_customer_workflow`, `send_care_notice`, `create_care_appointment`), scope `WRITE_APPOINTMENT` ở `agent-scope-policy.ts`, tham số `agentCare`, README/skill/snapshot, `verify-surface`.
- **W9. Admin App cài đặt workflow** (**chuyển từ prototype U1/U2 sang Admin App, nối API thật**, không thiết kế lại): mục menu, màn danh sách/upload/xem trước (kèm lỗi theo đường dẫn, nút schema/prompt/mẫu), bản thử cây sơ đồ rồi `WorkflowTree`.
- **W10. Admin App khách** (chuyển từ prototype U3/U4/U5, nối API thật): vùng tóm tắt, màn `/workflow` lazy, liên kết ở lịch sử chăm sóc, bộ lọc `agentCare` + hành động hàng loạt, nút chuyển bản mới, công tắc chỉ-người-chăm-chính, công tắc tự động ở dạng khóa "Chờ kết nối Zalo" (khách và trang cài đặt workflow).
- **W11. Đồng bộ ngược `stnd-crm-unified`**: chỉ những chỗ Oniichan chỉnh sau khi duyệt đợt UI mà Admin App làm khác prototype; mặc định không còn việc.
- **W12. Kiểm chứng thật**: `verify-realestate-admin`: upload JSON mẫu → xem trước → công bố → chăm chính gán cho khách → bật watch (người chăm phụ thử bật bị từ chối) → AI (token tài khoản) lọc `agentCare=true` thấy đúng khách → chế độ thông báo: gửi bước, thông báo đến đúng giờ cho mọi người chăm → (bật `autoSend` chỉ lưu, chế độ vẫn `NOTIFY`, route từ chối `SENT_BY_AGENT`) → node `MEETING`: AI tạo lịch hẹn (token có scope `WRITE_APPOINTMENT`; không có scope bị từ chối) → nhật ký kèm mã node + link + nội dung → tắt watch thì AI ghi bị từ chối. Viết spec e2e.

- **W7b. Tạo lịch hẹn của agent**: route `appointments`, `MEETING` do file JSON khai báo, thông báo không bắn đôi. Kiểm: integration (đúng node, đúng scope, trùng giờ bị từ chối, tạo trong transaction cùng tiến độ và nhật ký, audit nguồn `ai`).
- **W13 (để sau, chờ Zalo)**: kết nối Zalo, đổi `isAutoCareAvailable()` thành "có kết nối", mở `SENT_BY_AGENT`, tool `report_care_sent`, `PUT /me/agent-settings`, `SET_AGENT_AUTO`, mở các công tắc ở giao diện, bổ sung skill. Có bản kế hoạch riêng khi làm.

## 5. Thứ tự với các kế hoạch khác

0. **Đợt UI trên prototype (U0 đến U6, gồm cả màn của file 02)**: làm đầu tiên, Oniichan duyệt rồi mới đi tiếp.
1. Nhóm E của file 02 (gỡ đề xuất AI, phần backend/MCP/Admin App; phần prototype đã gỡ ở U6).
2. Nhóm A của file 02 (token theo tài khoản, backend).
3. File này, phần backend W0 đến W8 (W5 phụ thuộc danh tính theo chủ token; làm trước sẽ phải sửa lại).
4. W9, W10: chuyển giao diện đã duyệt từ prototype sang Admin App và nối API thật; nhóm B của file 02 làm cùng lúc.
5. W12 kiểm chứng thật.

Giá nhà phải trả: giao diện được viết hai lần (prototype rồi Admin App). Giảm bằng cách viết component sau lớp API/hook y như app chính (README prototype) để chuyển gần như sao chép; mock chỉ nằm ở lớp API.

## 6. Ngoài phạm vi

`RealEstateApp` (cấm đụng); CRM tự gửi tin cho khách (ở chế độ tự động, agent ngoài tự nhắn bằng kênh của nó, CRM chỉ ghi lịch sử); trình soạn/sửa workflow trong CRM (muốn sửa thì sửa file JSON rồi upload lại); đọc HTML/Word trong backend; ghi/restore production.

## 7. Quyết định đã chốt (Oniichan, 2026-12-04)

1. Định dạng nhập: ~~JSON chuẩn + HTML~~ đã thay bằng điểm 15; không LLM ở v1, điều kiện lưu dạng lời + thời gian.
2. **Workflow không dùng chung**: của tài khoản nào dùng của tài khoản đó.
3. **AI gửi nhắc nhở, lịch hẹn, nội dung chăm khách qua thông báo**, rồi ghi vào lịch sử để biết đã gửi đến bước nào (3.7).
4. **Thêm tham số lọc khách đang watch** cho AI và vào bộ lọc giao diện (3.3). Không ép ngầm ở backend.
5. **Người nhận thông báo là toàn bộ người đang chăm sóc khách.**
6. ~~Quyền bật watch = quyền sửa khách~~ đã thay bằng mục 10.
7. **Đổi workflow giữa chừng**: đóng tiến độ cũ, giữ lịch sử. Khách đang chạy giữ vết version cũ, không xóa, để tra cứu đang chạy đến đâu.
8. **Mã chỉ tạo lúc upload** (3.1), không sửa tay.
9. **Giờ nhắn khách** (`scheduledAt`) là giờ nhắn tin chăm sóc, khác với lịch hẹn gặp. Thông báo để nhân viên nhớ giờ và nội dung cần nhắn. Có **chế độ tự động**: agent tự nhắn khách, không gửi thông báo. Cả hai đều ghi lịch sử (bước + nội dung). Chế độ tự động cấu hình **theo từng khách** và **một công tắc ở tài khoản nhân viên** (cho mọi khách đang watch của họ) (3.1, 3.7).
10. **Chỉ người chăm chính** được bật/tắt watch và đổi workflow (3.3).
11. **Chế độ tự động cần kết nối Zalo, chưa triển khai: v1 chỉ làm biến chờ** (hai trường dữ liệu, cờ `AGENT_AUTO_CARE_AVAILABLE`, giá trị enum, công tắc khóa). Không làm tool `report_care_sent`, `PUT /me/agent-settings`, `SET_AGENT_AUTO`. Mọi chăm sóc ở v1 chạy chế độ thông báo.
12. **Lịch hẹn gặp khách vẫn giữ** là chức năng nhân viên tự tạo; nếu workflow có bước hẹn gặp thì agent cũng được tạo lịch hẹn (3.7, scope `WRITE_APPOINTMENT`, không phụ thuộc Zalo).

13. **Đổi người chăm chính thì watch tự tắt** (và `autoSend` tắt, tiến độ đóng với `PRIMARY_CHANGED`). Người mới tự gán workflow của mình (3.3). Oniichan xác nhận 2026-12-04.

14. **Agent chỉ chăm được khách khi token thuộc chủ workflow của khách (= người chăm chính).** Workflow riêng của An thì agent của Bình (chăm phụ) không chăm được khách đó; Bình chỉ xem và nhận thông báo (3.3). Oniichan chỉnh 2026-12-04, thay cho giả định cũ "token người chăm phụ vẫn chạy chế độ thông báo".
15. **Đầu vào upload không phải HTML, phải là JSON chuẩn hóa** (Oniichan, 2026-12-07). Bỏ bộ đọc HTML, bỏ suy luận cạnh, bỏ bước duyệt cạnh suy luận; việc chuyển nguồn sang JSON làm ngoài hệ thống bằng AI/tay theo schema và prompt CRM cung cấp (3.2).
16. **Làm giao diện trước** (Oniichan, 2026-12-08): đợt UI trên prototype với dữ liệu giả, Oniichan xem và duyệt trước khi làm backend (mục 4 "Đợt UI", mục 5).

17. **Định dạng mã** (Oniichan, 2026-12-08): mã nút là `N01`, `N02`... đánh số liên tục theo thứ tự đọc từ nút bắt đầu (`N001` nếu từ 100 nút) để nhìn mã là biết nút số mấy và workflow có bao nhiêu nút. Mã điều kiện rẽ nhánh là `<mã nút nguồn>#<tên>`, ví dụ `N01#batdau` (tên viết thường, không dấu). Mã đã cấp bất biến, bản mới thêm nút thì lấy số tiếp theo; mã gốc của nguồn (T5, G2...) nằm trong tiêu đề nút. Thiếu mã điều kiện thì hệ thống sinh `<from>#c<n>`. Schema, validator, prompt chuyển đổi, file mẫu và seed đã đổi theo.

Không còn điểm chờ xác nhận ở mục này.

## 8. Rủi ro chính

- JSON sai nghĩa (cạnh nối nhầm) làm agent đi sai bước dù qua kiểm tra cú pháp: giảm bằng màn xem trước cây + cảnh báo node mồ côi/cụt, version bất biến, và bước công bố do người bấm.
- Chất lượng chuyển HTML/Word → JSON phụ thuộc AI của người dùng, nằm ngoài hệ thống: giảm bằng schema chặt (lỗi rõ theo đường dẫn), prompt hướng dẫn đã được thử ở W0, file mẫu. Đã bỏ hẳn nguy cơ parser HTML sai và nguy cơ thực thi mã trong file HTML.
- AI tạo lịch hẹn là ghi dữ liệu thật không qua xác nhận: giảm bằng scope riêng chủ token phải chọn, chỉ khách đang watch và node `MEETING`, giữ luật trùng giờ/nhóm chăm sóc, audit theo token, giới hạn gọi/giờ, lịch hẹn hủy được. Nếu file JSON đánh dấu nhầm node `MEETING` thì màn xem trước và bước công bố là chốt chặn.
- (Sau khi có Zalo) **Chế độ tự động không kiểm chứng được việc nhắn thật** nếu agent nhắn bằng kênh ngoài CRM: agent nhắn khách bằng kênh ngoài CRM, backend chỉ ghi lời agent báo. Giảm bằng: mặc định tắt, công tắc rõ cảnh báo, chỉ chăm chính bật, lệch chế độ bị từ chối, audit theo token. Không thể ngăn kỹ thuật một agent nhắn khách ngoài CRM.
- Nhật ký `AGENT_NOTICE` làm sai các tính toán dựa trên "lần chăm sóc gần nhất" nếu không loại ra: W7 có test riêng.
- File upload độc hại: chỉ đọc chữ, escape khi hiển thị, giới hạn kích thước.

## 9. Kết quả giai đoạn giao diện (prototype, 2026-12-08)

Đã làm xong U0–U6 trên `stnd-crm-unified` (React Flow + dagre, dữ liệu mẫu, chưa có backend). Mẫu Simona sau chuẩn hóa có **71 node / 91 cạnh** (54 là số mục chi tiết trong file HTML gốc, không phải số node).

Quyết định phát sinh khi làm, chờ Oniichan xác nhận:
- Công tắc bật/tắt thông báo `WORKFLOW_NOTICE` đang là **toàn hệ thống**, chưa theo từng người dùng.
- Menu cá nhân của prototype chưa có dòng "Cài đặt thông báo", nên "Token AI" và "Cài đặt workflow" đặt dưới nhóm tài khoản hiện có.
- Bản đồ thu nhỏ (minimap) của cây workflow ẩn ở màn hẹp (dưới breakpoint `sm`) vì che gần hết vùng vẽ.
- Dữ liệu mẫu v1 chỉ có `delivery: NOTIFIED` (agent nhắc nhân viên nhắn), khớp chế độ NOTIFY duy nhất của v1.
- Màn Thông báo chưa có bộ lọc theo loại.

## 10. Kết quả đợt cuối (backend + Admin App, 2026-12-09)

Checklist theo đầu việc (mã commit ở nhánh `claude-code`):

- [x] W0, W2 JSON Schema + bộ kiểm file: `34842d9`. [x] W1 dữ liệu nền: `b0e1017`. [x] W4 engine: `51b9393`. [x] W2, W3 API upload/xem trước/công bố/lưu trữ: `38004e8`.
- [x] W5 watch + chế độ + lọc `agentCare`: `c072cc0`. [x] W6 hàng loạt: `0fed13a`. [x] W7 ghi bước + thông báo: `d595aaa`. [x] W7b agent tạo lịch hẹn (MEETING, scope `WRITE_APPOINTMENT`): `021c5d5`.
- [x] W8 MCP (24 tool, 3 tool workflow mới): `25ecd35`. [x] W9, W10 Admin App: `b7fc6a8`, `bf49278`, `d4db2f0`, `12eb9cf`, `1d17c5b`, `13bc7e0`. [x] W11 đồng bộ prototype: `4fb08ec`.
- [x] Lấp khoảng trống cuối: lịch hẹn trả `aiSource` (lưu trên lịch, chỉ route workflow ghi) và `agentCare` của khách trả `workflowName` bằng đúng một truy vấn theo lô: backend `7793275`, Admin `5ac5763`. Quy tắc quyền: chỉ trả TÊN workflow cho người xem được khách (cùng mức `GET /crm/customers/:id/workflow` đã lộ), không trả nút/bước.
- [x] Prototype không còn hiện số nút và số khách đang chạy ở danh sách workflow vì backend không trả (`fd546a2`); Admin App vốn không hiện hai số này.
- [x] W12 kiểm chứng thật: e2e `workflow-care` 7/7 trên stack cô lập, ca mới WF-07 (agent -> `POST .../workflow/appointments` ở nút MEETING -> thẻ lịch hẹn có "Tạo bởi AI: tên token" + liên kết nút N03, lịch tay không có nhãn, thông báo "Agent vừa tạo lịch hẹn", token agent bị 401/403/404 ở `/crm/workflows`, `/me/agent-tokens`, `/admin/agent-tokens`): `f004899`. Ảnh ở `D:/Jobs/workflow-ui-shots/admin-final-*.png`.
- [x] Lỗi tsc của spec do W5/W6 thêm tham số `progressModel` cho `CareTeamService` (8 lỗi) đã sửa: `0b8d4fc`; `tsc -p tsconfig.json` về đúng 12 lỗi đã có từ trước `ef6286c` (3 `crm-m2.integration.spec.ts`, 1 `reminder-dispatch.custom.spec.ts`, 7 `reminder-dispatch.notifications.spec.ts`, 1 `reminders-writer.service.spec.ts`).
- [ ] W13 (Zalo, chế độ tự gửi): hoãn, chờ kết nối Zalo; `AGENT_AUTO_CARE_AVAILABLE=false`.

Đã chốt (Oniichan duyệt 2026-12-10): nhật ký `AGENT_NOTICE` bất biến với mọi người, kể cả chủ token và Quản trị. Backend `canModifyCareLog` trả `false` khi `source = AGENT_NOTICE` (sửa, xóa, gỡ tệp đều 403, `canEdit = false`), nên nút "Sửa" tự ẩn ở Admin App. Prototype vốn đã chỉ cho sửa nhật ký `MANUAL`.

Chưa kiểm được: push thật tới thiết bị (cờ push tắt ở stack e2e); production và staging (cấm, và việc deploy chờ Oniichan).

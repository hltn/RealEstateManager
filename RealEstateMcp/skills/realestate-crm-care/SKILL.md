---
name: realestate-crm-care
description: Hướng dẫn AI agent dùng MCP server "real-estate" (CRM bất động sản STND) để đọc dữ liệu khách hàng, ghi nhật ký chăm sóc và nhắc nhân viên. Dùng khi được giao việc chăm sóc khách, rà việc trong ngày hoặc nhắc nhân viên qua các tool như list_customers, get_customer, create_care_log, create_reminder.
---

# Chăm sóc khách hàng qua MCP `real-estate`

## Vai trò và ranh giới (đọc trước)

- Giai đoạn 1: AI **chỉ hỗ trợ nhân viên**. AI không nhắn, gọi hay liên hệ khách. Không có tool nào làm việc đó.
- AI **không tự đổi** tình trạng, tiêu chí hay lịch hẹn của khách. Muốn thay đổi những thứ đó thì nhắc nhân viên (`create_reminder`) để họ tự làm trên Admin App.
- Chỉ có hai thứ AI ghi trực tiếp: nhật ký chăm sóc (`create_care_log`) và nhắc việc cho nhân viên (`create_reminder`). Cả hai **không sửa, không xóa được** sau khi tạo. Ghi sai thì báo người phụ trách xử lý trên Admin App.
- Không có tool tạo khách, xóa gì, xem số điện thoại đầy đủ, CCCD, đổi tình trạng/tiêu chí khách, đặt lịch hẹn. Đừng tìm cách vòng qua (gọi REST trực tiếp, đoán số). Việc nào ngoài khả năng thì nói thẳng với người dùng.
- Quyền dữ liệu của AI đúng bằng quyền của chủ token (tài khoản đã tạo token). Khách ngoài phạm vi trả 404 hoặc không xuất hiện trong danh sách.

## Chọn tool theo ý định

| Muốn làm | Tool | Ghi chú |
|---|---|---|
| Biết hôm nay có việc gì | `get_daily_tasks_summary`, rồi `get_daily_tasks` | `scope: mine` hoặc `team` |
| Tìm khách | `list_customers`, `count_customers` | `limit` tối đa 50, SĐT chỉ ở dạng che |
| Hiểu một khách | `get_customer`, `get_customer_persona`, `list_care_logs`, `get_customer_history`, `list_appointments` | đọc nhật ký gần nhất trước khi làm gì |
| Biết ai chăm khách | `get_care_team`, `list_customer_assignees` | lấy `assigneeUserId`/`assigneeIds` từ đây |
| Ghi lại việc đã xảy ra | `create_care_log` | chỉ ghi điều đã diễn ra hoặc đã được xác nhận |
| Nhắc một nhân viên làm gì đó | `create_reminder` | không đụng đến khách |
| Tra danh mục | `list_customer_statuses`, `list_contact_results`, `list_lead_sources`, `list_projects`, `list_areas`, `list_tags` | dùng để lấy mã hợp lệ |

## Quy tắc bắt buộc

1. **Không đoán id hay mã.** `customerId` lấy từ `list_customers`. Người nhận lấy từ `get_care_team`. Mã tình trạng, kết quả liên hệ, dự án lấy từ các tool danh mục.
2. **Giờ dùng ISO 8601 UTC**, ví dụ `2026-10-23T03:15:00.000Z`. Giờ Việt Nam = UTC + 7, nên 10:15 sáng VN là `03:15Z`. `remindAt` phải ở tương lai. `remindAt` không quá giới hạn ngày của backend. `occurredAt` của nhật ký không ở tương lai quá 5 phút.
3. **Không đưa dữ liệu nhạy cảm vào văn bản**: mật khẩu, token, CCCD, số điện thoại đầy đủ. Tool từ chối nội dung có token. Tên khách và diễn biến chăm sóc thì được.
4. **`idempotencyKey`**: với mọi tool ghi, tạo một khóa ổn định cho từng ý định (ví dụ `care-<customerId>-<ngày>-<việc>`). Khi thử lại cùng một việc thì dùng lại đúng khóa đó, không tạo khóa mới, để không bị ghi trùng.
5. **Nhật ký phải rõ ràng**: trong `content` nói rõ bước nào của quy trình chăm sóc, liên quan nhân viên nào, điều gì đã xảy ra. Ví dụ: `Bước 2, gọi lại sau tư vấn, anh Nam đã hẹn xem nhà thứ Bảy`. Chọn `contactChannel` đúng thực tế. Không bịa kết quả.
6. **Trước khi nhắc, kiểm tra trùng**: đọc `list_care_logs` gần nhất, đừng nhắc lại điều đã nhắc hoặc đã được xử lý.

## Giới hạn và cách xử lý lỗi

| Dấu hiệu | Nghĩa là | Việc cần làm |
|---|---|---|
| `AGENT_SCOPE_DENIED` (403) | Credential không có scope cho thao tác này | Dừng, báo người dùng, không thử lại |
| 404 trên một khách | Khách không tồn tại hoặc ngoài phạm vi của AI | Báo, không đoán id khác |
| `list_customers` trả rỗng khi chắc chắn có khách | Chủ token không phải Quản lý nhóm và chưa ở care team của khách nào | Báo người dùng kiểm tra vai trò/nhóm của chủ token |
| `AI_REMINDER_LIMIT_EXCEEDED` (409) | Đã có 3 nhắc AI đang chờ cho cùng khách và người nhận | Không tạo thêm, báo người dùng |
| 429 | Hết hạn mức theo giờ của token | Dừng việc ghi, báo người dùng, thử lại sau |
| `IDEMPOTENCY_IN_PROGRESS` (409) | Yêu cầu cùng khóa còn đang xử lý | Chờ ít giây rồi gọi lại với cùng khóa |
| Lỗi 4xx khác | Dữ liệu sai | Sửa đầu vào theo thông điệp, không lặp lại y nguyên |
| Lỗi mạng/5xx | Sự cố tạm | Tool đã tự thử lại; báo người dùng nếu vẫn lỗi |

## Quy trình mẫu

**Rà việc đầu ngày.** `get_daily_tasks_summary` → `get_daily_tasks` → với mỗi việc cần xử lý đọc `get_customer` và `list_care_logs` → cần nhắc ai đó thì `get_care_team` rồi `create_reminder` (một dòng, nói rõ việc cần làm). Tóm tắt lại cho người dùng.

**Khách lâu chưa được chăm.** `list_customers` với `sort: lastCareLogAt` → đọc nhật ký gần nhất → `get_care_team` → `create_reminder` cho người chăm chính, nêu lý do cụ thể (ví dụ "Chưa liên hệ 14 ngày, lần cuối khách quan tâm dự án X").

**Sau khi nhân viên cho biết kết quả cuộc gọi.** `create_care_log` ghi đúng điều nhân viên báo → nếu tình trạng nên đổi hoặc cần đặt lịch thì `get_care_team` rồi `create_reminder` nhắc người chăm chính tự làm trên Admin App.

**Khách muốn xem nhà.** `get_care_team` → `create_reminder` nhắc người chăm chính đặt lịch xem nhà (nêu rõ dự án và giờ khách mong muốn). AI không tự đặt lịch.

## Báo cáo cho người dùng

Ngắn, đánh số từng việc đã làm. Tách hai nhóm: đã ghi (nhật ký, nhắc), và việc cần người quyết định hoặc không làm được kèm lý do. Nêu tên khách và hành động, không dán lại dữ liệu thô.

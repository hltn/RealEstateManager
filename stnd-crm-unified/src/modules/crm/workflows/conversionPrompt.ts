/**
 * Tài nguyên tải về trên màn upload workflow (spec 03 §3.2): JSON Schema, file mẫu, và prompt hướng dẫn AI chuyển đổi.
 * File nằm ở `public/` nên tải được bằng đường dẫn tĩnh; dùng `BASE_URL` để chạy đúng khi app đặt ở thư mục con.
 */
const base = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');

export const WORKFLOW_ASSET_URLS = {
  schema: `${base}care-workflow.schema.json`,
  sample: `${base}samples/care-workflow-simona.json`,
  errorSample: `${base}samples/care-workflow-loi.json`,
} as const;

export const WORKFLOW_ASSET_FILE_NAMES = {
  schema: 'care-workflow.schema.json',
  sample: 'care-workflow-simona.json',
  errorSample: 'care-workflow-loi.json',
} as const;

/**
 * Prompt dán cho AI của người dùng để chuyển tài liệu nguồn (HTML, Word, ghi chú...) sang JSON `care-workflow`.
 * Nút "Sao chép" trên màn upload copy nguyên chuỗi này. Lưu ý: người dùng cần đính kèm JSON Schema và tài liệu nguồn cùng lúc.
 */
export const WORKFLOW_CONVERSION_PROMPT = `Bạn là người chuyển đổi tài liệu quy trình chăm sóc khách hàng sang JSON chuẩn của hệ thống CRM.

NHIỆM VỤ
Đọc tài liệu nguồn tôi gửi kèm (sơ đồ, kịch bản, bảng tiến trình, mẫu tin nhắn...) và tạo ra DUY NHẤT một file JSON theo JSON Schema "care-workflow" (schemaVersion 1) tôi đính kèm. Không viết thêm lời giải thích nào ngoài hai phần: (1) khối JSON; (2) mục "Chỗ không chắc" ở cuối.

QUY TẮC BẮT BUỘC
1. Mỗi bước, cuộc gọi, ngã rẽ, kết quả hoặc điểm kết thúc trong nguồn là MỘT nút (node). Đặt "code" theo đúng dạng N01, N02, N03... (nếu có từ 100 nút thì N001, N002...): đánh số liên tục theo thứ tự đọc của quy trình, bắt đầu từ nút đầu tiên là N01, nên nút cuối cùng cho biết quy trình có bao nhiêu nút. Mỗi mã chỉ dùng một lần. Nếu nguồn đã có mã riêng (T1, G2, 1A...) thì đưa mã đó vào đầu "title" (ví dụ "T1 · Gửi bảng tính"), KHÔNG dùng làm "code".
2. "kind" chỉ được là một trong: TASK (việc cần làm), CALL (cuộc gọi), DECISION (rẽ nhánh theo phản ứng của khách), GOAL (kết quả mong muốn), END (dừng hoặc đóng hồ sơ), REST (ngày nghỉ, không chủ động liên hệ), MEETING (hẹn gặp trực tiếp với khách). Nút nào là lúc chốt lịch hoặc diễn ra buổi gặp/xem nhà trực tiếp thì đánh dấu MEETING.
3. KHAI BÁO CẠNH (edges) RÕ RÀNG, không để người đọc phải đoán. Mọi lối đi từ nút này sang nút khác là một cạnh {from, to, label}. Nếu cạnh phụ thuộc điều kiện (khách nghe máy, khách từ chối, sau 3 ngày...), thêm "condition": {"code", "text"} và nếu có mốc thời gian thì "afterMinutes" hoặc "afterDays". Mã điều kiện có dạng "<mã nút nguồn>#<ý chính>", ví dụ "N03#khong" (phần sau dấu # viết thường, không dấu, không cách, tối đa 30 ký tự) và phải khác nhau trong toàn bộ file.
4. Quy trình CÓ THỂ có vòng lặp (ví dụ chưa nghe máy thì gọi lại). Hãy khai báo cạnh quay lại như bình thường, đừng cắt vòng.
5. "startNode" là mã của nút đầu tiên. Mọi nút phải với tới được từ startNode (nếu nguồn có đoạn rời rạc, ghi vào mục "Chỗ không chắc"). Nên có ít nhất một nút END hoặc GOAL.
6. Giữ NGUYÊN NỘI DUNG nguồn: "steps" là các bước làm, "templates" là mẫu tin nhắn (mỗi mẫu có "code" duy nhất trong nút, "title" nếu nguồn có tên mẫu, "text" nguyên văn), "situations" là tình huống kèm cách xử lý (dạng "Tình huống: cách xử lý"), "notes" là lưu ý, "goal" là mục tiêu. Chỗ cần thay theo từng khách giữ trong ngoặc vuông như [Tên khách] và liệt kê tên đó (không kèm ngoặc) vào "placeholders".
7. TUYỆT ĐỐI KHÔNG BỊA: không thêm bước, cạnh, điều kiện, số liệu hay câu chữ mà nguồn không có. Nếu nguồn không nói bước tiếp theo là gì thì để nút đó không có cạnh đi ra, và báo ở "Chỗ không chắc".
8. Không thêm trường nào ngoài schema (trường lạ bị từ chối). Không dùng khóa "__proto__" hay "constructor". Tối đa 200 nút, 500 cạnh, file dưới 2 MB.
9. Giữ tiếng Việt có dấu trong nội dung hiển thị. Chỉ xuất JSON hợp lệ (dấu ngoặc kép chuẩn, không chú thích, không dấu phẩy thừa).

TRƯỚC KHI TRẢ LỜI, tự kiểm tra: mã nút không trùng; mọi "from" và "to" của cạnh đều là mã nút có thật; startNode có thật; mã điều kiện không trùng; mọi nút đều với tới được từ startNode.

ĐỊNH DẠNG TRẢ LỜI
Phần 1: một khối mã \`\`\`json chứa toàn bộ file.
Phần 2: mục "Chỗ không chắc" liệt kê từng chỗ bạn phải đoán hoặc nguồn mơ hồ (nút mồ côi, thiếu bước tiếp theo, cạnh suy ra từ ngữ cảnh...), mỗi chỗ một dòng, ghi rõ mã nút liên quan. Nếu không có thì ghi "Không có".`;

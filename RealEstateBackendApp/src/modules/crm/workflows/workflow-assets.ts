/**
 * Tài nguyên tải về của màn upload workflow (tài liệu 03, mục 3.2, việc W0):
 * JSON Schema, file mẫu vàng, file mẫu lỗi và prompt hướng dẫn AI chuyển đổi.
 *
 * JSON Schema là NGUỒN DUY NHẤT: bộ kiểm backend đọc đúng file này, nút tải về trả đúng file này,
 * và prompt lấy số giới hạn cùng danh sách loại nút từ chính nó. File nằm trong `assets/` và được
 * `nest-cli.json` copy vào `dist/`; đọc bằng `__dirname` để chạy đúng cả khi dev lẫn production.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import type { JsonSchemaRoot } from './json-schema-subset.validator';
import { WORKFLOW_LIMITS } from './workflow.constants';

export type WorkflowAssetKey = 'schema' | 'sample' | 'error-sample';

export interface WorkflowAssetInfo {
  key: WorkflowAssetKey;
  fileName: string;
  description: string;
}

export const WORKFLOW_ASSETS: readonly WorkflowAssetInfo[] = [
  {
    key: 'schema',
    fileName: 'care-workflow.schema.json',
    description:
      'JSON Schema của file workflow (cùng file backend dùng để kiểm tra).',
  },
  {
    key: 'sample',
    fileName: 'care-workflow-simona.json',
    description:
      'File mẫu đúng (chăm sóc nhà đầu tư Simona Heights), qua kiểm tra không lỗi, không cảnh báo.',
  },
  {
    key: 'error-sample',
    fileName: 'care-workflow-loi.json',
    description:
      'File mẫu cố ý sai (mã nút trùng, cạnh trỏ sai, nút mồ côi) để xem cách hệ thống báo lỗi.',
  },
];

const cache = new Map<string, string>();

/** Đọc nguyên văn một file trong `assets/`, nhớ lại sau lần đầu (file không đổi khi chạy). */
const readAsset = (fileName: string): string => {
  let text = cache.get(fileName);
  if (text === undefined) {
    text = readFileSync(join(__dirname, 'assets', fileName), 'utf8');
    cache.set(fileName, text);
  }
  return text;
};

export const findWorkflowAsset = (key: string): WorkflowAssetInfo | undefined =>
  WORKFLOW_ASSETS.find((asset) => asset.key === key);

export const getWorkflowAssetText = (key: WorkflowAssetKey): string => {
  const info = findWorkflowAsset(key);
  if (!info) throw new Error(`Không có tài nguyên workflow: ${key}`);
  return readAsset(info.fileName);
};

let parsedSchema: JsonSchemaRoot | undefined;

/** JSON Schema đã parse; dùng chung cho bộ kiểm file và cho test. */
export const getWorkflowSchema = (): JsonSchemaRoot => {
  parsedSchema ??= JSON.parse(getWorkflowAssetText('schema')) as JsonSchemaRoot;
  return parsedSchema;
};

/**
 * Prompt dán cho AI của người dùng để chuyển tài liệu nguồn (HTML, Word, ghi chú) sang JSON `care-workflow`.
 * Số giới hạn lấy từ hằng số khớp schema, loại nút lấy từ chính schema, nên đổi schema thì prompt đi theo.
 * Người dùng cần đính kèm cả JSON Schema và tài liệu nguồn khi gửi cho AI.
 */
export const buildWorkflowConversionPrompt = (): string => {
  const schema = getWorkflowSchema();
  const kindSchema = schema.$defs?.node?.properties?.kind;
  const kinds = (kindSchema?.enum ?? []).join(', ');
  const kindMeaning = kindSchema?.description ?? '';
  const { maxNodes, maxEdges, maxFileBytes } = WORKFLOW_LIMITS;
  const maxMegabytes = maxFileBytes / (1024 * 1024);

  return `Bạn là người chuyển đổi tài liệu quy trình chăm sóc khách hàng sang JSON chuẩn của hệ thống CRM.

NHIỆM VỤ
Đọc tài liệu nguồn tôi gửi kèm (sơ đồ, kịch bản, bảng tiến trình, mẫu tin nhắn...) và tạo ra DUY NHẤT một file JSON theo JSON Schema "care-workflow" (schemaVersion 1) tôi đính kèm. Không viết thêm lời giải thích nào ngoài hai phần: (1) khối JSON; (2) mục "Chỗ không chắc" ở cuối.

QUY TẮC BẮT BUỘC
1. Mỗi bước, cuộc gọi, ngã rẽ, kết quả hoặc điểm kết thúc trong nguồn là MỘT nút (node). Đặt "code" theo đúng dạng N01, N02, N03... (nếu có từ 100 nút thì N001, N002...): đánh số liên tục theo thứ tự đọc của quy trình, bắt đầu từ nút đầu tiên là N01, nên nút cuối cùng cho biết quy trình có bao nhiêu nút. Mỗi mã chỉ dùng một lần. Nếu nguồn đã có mã riêng (T1, G2, 1A...) thì đưa mã đó vào đầu "title" (ví dụ "T1 · Gửi bảng tính"), KHÔNG dùng làm "code".
2. "kind" chỉ được là một trong: ${kinds}. Ý nghĩa: ${kindMeaning} Nút nào là lúc chốt lịch hoặc diễn ra buổi gặp hoặc xem nhà trực tiếp thì đánh dấu MEETING.
3. KHAI BÁO CẠNH (edges) RÕ RÀNG, không để người đọc phải đoán. Mọi lối đi từ nút này sang nút khác là một cạnh {from, to, label}. Nếu cạnh phụ thuộc điều kiện (khách nghe máy, khách từ chối, sau 3 ngày...), thêm "condition": {"code", "text"} và nếu có mốc thời gian thì "afterMinutes" hoặc "afterDays". Mã điều kiện có dạng "<mã nút nguồn>#<ý chính>", ví dụ "N03#khong" (phần sau dấu # viết thường, không dấu, không cách, tối đa 30 ký tự) và phải khác nhau trong toàn bộ file.
4. Quy trình CÓ THỂ có vòng lặp (ví dụ chưa nghe máy thì gọi lại). Hãy khai báo cạnh quay lại như bình thường, đừng cắt vòng.
5. "startNode" là mã của nút đầu tiên. Mọi nút phải với tới được từ startNode (nếu nguồn có đoạn rời rạc, ghi vào mục "Chỗ không chắc"). Nên có ít nhất một nút END hoặc GOAL.
6. Giữ NGUYÊN NỘI DUNG nguồn: "steps" là các bước làm, "templates" là mẫu tin nhắn (mỗi mẫu có "code" duy nhất trong nút, "title" nếu nguồn có tên mẫu, "text" nguyên văn), "situations" là tình huống kèm cách xử lý (dạng "Tình huống: cách xử lý"), "notes" là lưu ý, "goal" là mục tiêu. Chỗ cần thay theo từng khách giữ trong ngoặc vuông như [Tên khách] và liệt kê tên đó (không kèm ngoặc) vào "placeholders".
7. TUYỆT ĐỐI KHÔNG BỊA: không thêm bước, cạnh, điều kiện, số liệu hay câu chữ mà nguồn không có. Nếu nguồn không nói bước tiếp theo là gì thì để nút đó không có cạnh đi ra, và báo ở "Chỗ không chắc".
8. Không thêm trường nào ngoài schema (trường lạ bị từ chối). Không dùng khóa "__proto__" hay "constructor". Tối đa ${maxNodes} nút, ${maxEdges} cạnh, file dưới ${maxMegabytes} MB.
9. Giữ tiếng Việt có dấu trong nội dung hiển thị. Chỉ xuất JSON hợp lệ (dấu ngoặc kép chuẩn, không chú thích, không dấu phẩy thừa).

TRƯỚC KHI TRẢ LỜI, tự kiểm tra: mã nút không trùng; mọi "from" và "to" của cạnh đều là mã nút có thật; startNode có thật; mã điều kiện không trùng; mọi nút đều với tới được từ startNode.

ĐỊNH DẠNG TRẢ LỜI
Phần 1: một khối mã \`\`\`json chứa toàn bộ file.
Phần 2: mục "Chỗ không chắc" liệt kê từng chỗ bạn phải đoán hoặc nguồn mơ hồ (nút mồ côi, thiếu bước tiếp theo, cạnh suy ra từ ngữ cảnh...), mỗi chỗ một dòng, ghi rõ mã nút liên quan. Nếu không có thì ghi "Không có".`;
};

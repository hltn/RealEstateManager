import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { BUTTON_OUTLINE_CLASS, BUTTON_PRIMARY_CLASS, CARD_CLASS, CARD_TITLE_CLASS, MUTED_TEXT_CLASS } from '@crm/lib/uiClasses';
import { useWorkflowGuide } from '@crm/api';
import { downloadWorkflowGuideFile } from '@crm/api/http/workflowApi';

interface Props {
  /** Có giá trị = đang tải BẢN MỚI cho workflow này (đổi lời hướng dẫn); không có = tải workflow mới. */
  targetName?: string | null;
  isBusy: boolean;
  onFile: (file: File) => void;
  onCancelTarget?: () => void;
}

/** Vùng kéo-thả + nút chọn file JSON, cùng 3 nút tài nguyên (JSON Schema, prompt cho AI, file mẫu). Không nhận nội dung nào ngoài File. */
/** Tên file gợi ý khi backend chưa trả danh sách (chỉ dùng để đặt tên file tải về). */
const FALLBACK_FILE_NAMES: Record<string, string> = { schema: 'care-workflow.schema.json', sample: 'care-workflow-simona.json', 'error-sample': 'care-workflow-loi.json' };

export const WorkflowUploadPanel = ({ targetName, isBusy, onFile, onCancelTarget }: Props) => {
  const { data: guide } = useWorkflowGuide();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onFile(file);
  };

  // Route tải file cần đăng nhập nên không dùng được link `<a href>`: tải Blob có token rồi kích hoạt tải xuống từ đó.
  const download = async (key: string) => {
    const fileName = guide?.files.find((file) => file.key === key)?.fileName ?? FALLBACK_FILE_NAMES[key] ?? key;
    try {
      const blob = await downloadWorkflowGuideFile(key);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Không tải được file. Hãy thử lại.');
    }
  };

  const copyPrompt = async () => {
    if (!guide) return;
    try {
      await navigator.clipboard.writeText(guide.prompt);
      toast.success('Đã sao chép prompt. Dán vào AI cùng JSON Schema và tài liệu nguồn.');
    } catch {
      toast.error('Không sao chép được prompt. Hãy thử lại hoặc cấp quyền clipboard cho trang.');
    }
  };

  return (
    <section className={`${CARD_CLASS} space-y-4 p-4 sm:p-5`} aria-labelledby="wf-upload-title">
      <div>
        <h2 id="wf-upload-title" className={CARD_TITLE_CLASS}>
          {targetName ? `Tải bản mới cho "${targetName}"` : 'Tải workflow mới'}
        </h2>
        <p className={`${MUTED_TEXT_CLASS} mt-1`}>
          Chỉ nhận file JSON theo mẫu. Có tài liệu quy trình dạng khác (Word, HTML, ghi chú)? Nhờ AI chuyển sang JSON bằng prompt bên dưới rồi tải lên. Tải lên chỉ tạo bản nháp để xem trước, chưa ảnh hưởng khách nào.
        </p>
        {targetName && onCancelTarget && (
          <button type="button" onClick={onCancelTarget} className="mt-1 text-theme-sm text-brand-500 hover:underline">
            Bỏ chọn, tải workflow mới
          </button>
        )}
      </div>

      <div
        data-testid="wf-dropzone"
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          pick(event.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
          isDragging ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-gray-300 dark:border-gray-700'
        }`}
      >
        <p className="text-theme-sm text-gray-600 dark:text-gray-300">Kéo thả file JSON vào đây, hoặc</p>
        <button type="button" className={BUTTON_PRIMARY_CLASS} disabled={isBusy} onClick={() => inputRef.current?.click()}>
          {isBusy ? 'Đang kiểm tra file…' : 'Chọn file từ máy'}
        </button>
        {/* Không đặt `accept`: để người dùng lỡ chọn file Word/HTML vẫn nhận được hướng dẫn chuyển đổi thay vì ô chọn file lẳng lặng ẩn file đó. */}
        <input
          ref={inputRef}
          type="file"
          data-testid="wf-file-input"
          aria-label="Chọn file workflow"
          className="sr-only"
          onChange={(event) => {
            pick(event.target.files);
            event.target.value = '';
          }}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void download('schema')} className={BUTTON_OUTLINE_CLASS}>
          Tải JSON Schema
        </button>
        <button type="button" onClick={() => void copyPrompt()} disabled={!guide} className={BUTTON_OUTLINE_CLASS}>
          Sao chép prompt cho AI
        </button>
        <button type="button" onClick={() => void download('sample')} className={BUTTON_OUTLINE_CLASS}>
          Tải file mẫu
        </button>
        <button type="button" onClick={() => void download('error-sample')} className="inline-flex items-center px-2 text-theme-sm text-gray-500 hover:underline dark:text-gray-400">
          Tải file mẫu có lỗi (để xem màn báo lỗi)
        </button>
      </div>
    </section>
  );
};

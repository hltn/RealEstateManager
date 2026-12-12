import { BUTTON_OUTLINE_CLASS, CARD_CLASS, CARD_TITLE_CLASS } from '@crm/lib/uiClasses';
import type { ValidationError } from '@crm/workflows/types';

/** Gợi ý khi backend không kèm `details.hint` (415). */
const FORMAT_UNSUPPORTED_HINT = 'Hệ thống chỉ nhận file JSON theo hướng dẫn. Hãy chuyển tài liệu sang JSON (dùng prompt mẫu để nhờ AI chuyển) rồi tải lên lại.';

export type UploadFailure = {
  fileName: string;
  /** 415 = không phải JSON; còn lại (422, 413...) liệt kê lỗi từng dòng. */
  httpStatus: number;
  errors: ValidationError[];
  hint?: string;
};

interface Props {
  failure: UploadFailure;
  onDismiss: () => void;
}

/**
 * Màn lỗi tải lên. 422 (là JSON nhưng sai luật) liệt kê từng lỗi theo đường dẫn JSON để người dùng sửa đúng chỗ;
 * 415 (không phải JSON) chỉ gợi ý chuyển sang JSON. Nội dung lỗi có thể chứa chữ trong file nên chỉ render qua React (không HTML thô).
 */
export const WorkflowUploadErrors = ({ failure, onDismiss }: Props) => {
  const isUnsupported = failure.httpStatus === 415;
  return (
    <section role="alert" className={`${CARD_CLASS} space-y-3 border-error-200 p-4 sm:p-5 dark:border-error-500/30`} data-testid={isUnsupported ? 'wf-error-415' : 'wf-error-422'}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className={`${CARD_TITLE_CLASS} text-error-600 dark:text-error-500`}>
            {isUnsupported ? 'File không phải JSON' : `File có ${failure.errors.length} lỗi, chưa tải lên được`}
          </h2>
          <p className="mt-0.5 break-all text-theme-sm text-gray-500 dark:text-gray-400">{failure.fileName}</p>
        </div>
        <button type="button" onClick={onDismiss} className={BUTTON_OUTLINE_CLASS}>
          Đóng
        </button>
      </div>

      {isUnsupported ? (
        <div className="rounded-xl bg-warning-50 p-3 text-theme-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-500" data-testid="wf-hint-415">
          <p>{failure.hint ?? FORMAT_UNSUPPORTED_HINT}</p>
          {failure.errors.map((error) => (
            <p key={error.message} className="mt-1 text-theme-xs">{error.message}</p>
          ))}
        </div>
      ) : (
        <>
          <p className="text-theme-sm text-gray-600 dark:text-gray-300">Sửa các lỗi dưới đây trong file rồi tải lại. Đường dẫn chỉ vị trí lỗi trong file JSON.</p>
          <ul className="max-h-80 space-y-1.5 overflow-y-auto rounded-xl bg-gray-50 p-3 dark:bg-gray-900" data-testid="wf-error-list">
            {failure.errors.map((error, index) => (
              <li key={`${error.path}-${index}`} className="text-theme-sm text-gray-700 dark:text-gray-300">
                <code className="mr-1.5 break-all rounded bg-error-50 px-1.5 py-0.5 font-mono text-theme-xs text-error-600 dark:bg-error-500/10 dark:text-error-500">{error.path || 'cả file'}</code>
                {error.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
};

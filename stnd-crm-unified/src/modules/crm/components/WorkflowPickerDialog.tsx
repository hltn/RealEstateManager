/**
 * Hộp chọn workflow của CHÍNH người dùng (workflow đang ACTIVE và đã công bố ít nhất 1 bản).
 * Dùng chung cho "Chọn/đổi workflow" ở hồ sơ khách và "Gán workflow" hàng loạt ở danh sách khách.
 * Lý do chỉ liệt kê workflow của mình: agent chăm khách bằng token của chủ workflow, nên người khác không gán workflow của mình cho khách được.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useWorkflows, type WorkflowSummary } from '@crm/api';
import { BUTTON_OUTLINE_CLASS, BUTTON_PRIMARY_CLASS, MUTED_TEXT_CLASS, OPTION_ACTIVE_CLASS, OPTION_IDLE_CLASS } from '@crm/lib/uiClasses';
import { ACCOUNT_WORKFLOWS_PATH } from '@crm/workflows/links';
import { DialogFrame } from './DialogFrame';

interface WorkflowPickerDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  /** Workflow đang chọn sẵn (đang gắn cho khách) — người dùng bấm lại đúng cái này thì backend giữ nguyên bản đang chạy. */
  initialWorkflowId?: string | null;
  /** Lỗi cả lô/ cả lần ghi trả về từ API (hiện ngay trong hộp, không đóng hộp). */
  error?: string | null;
  isSubmitting?: boolean;
  onConfirm: (workflowId: string) => void;
  onClose: () => void;
}

/** Workflow có thể gán: đang ACTIVE và có bản đã công bố (khớp điều kiện 409 `WORKFLOW_ARCHIVED`/`WORKFLOW_NOT_PUBLISHED` của API). */
export const isAssignableWorkflow = (workflow: WorkflowSummary): boolean => workflow.status === 'ACTIVE' && workflow.publishedVersions.length > 0;

interface PickerBodyProps extends Omit<WorkflowPickerDialogProps, 'isOpen' | 'title'> {}

const PickerBody = ({ description, confirmLabel, initialWorkflowId, error, isSubmitting, onConfirm, onClose }: PickerBodyProps) => {
  const { data, isLoading } = useWorkflows();
  const options = (data ?? []).filter(isAssignableWorkflow);
  const [pickedId, setPickedId] = useState<string | null>(initialWorkflowId ?? null);
  // Chọn sẵn cái đầu tiên khi chưa có lựa chọn hợp lệ để một lần bấm là xong trong trường hợp phổ biến (chỉ có 1 workflow).
  const effectiveId = pickedId && options.some((option) => option.id === pickedId) ? pickedId : (options[0]?.id ?? null);

  return (
    <>
      <p id="workflow-picker-desc" className={MUTED_TEXT_CLASS}>
        {description}
      </p>
      {isLoading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Đang tải workflow">
          {[0, 1].map((key) => (
            <div key={key} className="h-16 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
          ))}
        </div>
      ) : options.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 p-4 text-theme-sm text-gray-600 dark:border-gray-700 dark:text-gray-400">
          Bạn chưa có workflow nào đang hoạt động và đã công bố. Hãy tải lên hoặc công bố một workflow trước.
          <Link to={ACCOUNT_WORKFLOWS_PATH} className="mt-2 block font-medium text-brand-600 hover:underline dark:text-brand-400">
            Mở workflow của tôi
          </Link>
        </div>
      ) : (
        <ul role="radiogroup" aria-label="Workflow của bạn" className="max-h-72 space-y-2 overflow-y-auto">
          {options.map((workflow) => {
            const isPicked = workflow.id === effectiveId;
            const latest = workflow.publishedVersions[workflow.publishedVersions.length - 1];
            return (
              <li key={workflow.id}>
                <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${isPicked ? OPTION_ACTIVE_CLASS : OPTION_IDLE_CLASS}`}>
                  <input type="radio" name="workflow-picker" className="mt-1 accent-brand-500" checked={isPicked} onChange={() => setPickedId(workflow.id)} />
                  <span className="min-w-0">
                    <span className="block text-theme-sm font-medium text-gray-800 dark:text-white/90">{workflow.name}</span>
                    {/* Backend không trả số nút / số khách đang theo dõi trong danh sách nên prototype cũng không hiện (khớp Admin App). */}
                    <span className="block text-theme-xs text-gray-500 dark:text-gray-400">Bản mới nhất v{latest}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-theme-sm text-error-600 dark:bg-error-500/15 dark:text-error-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3 pt-1">
        <button type="button" onClick={onClose} className={BUTTON_OUTLINE_CLASS} disabled={isSubmitting}>
          Huỷ
        </button>
        <button type="button" data-autofocus onClick={() => effectiveId && onConfirm(effectiveId)} disabled={!effectiveId || isSubmitting} className={BUTTON_PRIMARY_CLASS}>
          {isSubmitting ? 'Đang xử lý…' : confirmLabel}
        </button>
      </div>
    </>
  );
};

export const WorkflowPickerDialog = ({ isOpen, title, onClose, ...body }: WorkflowPickerDialogProps) => (
  <DialogFrame isOpen={isOpen} title={title} size="lg" describedById="workflow-picker-desc" onClose={onClose}>
    <PickerBody {...body} onClose={onClose} />
  </DialogFrame>
);

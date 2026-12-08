/**
 * Hành động hàng loạt theo workflow ở danh sách khách: "Gán workflow", "Bật watch", "Tắt watch".
 * Luồng chung: hộp xác nhận -> chạy -> hộp KẾT QUẢ THEO TỪNG KHÁCH (thành công / bị bỏ qua kèm lý do tiếng Việt).
 * Lý do luôn hiện báo cáo (kể cả khi không khách nào bị bỏ qua): người dùng cần thấy đúng khách nào đã đổi, vì quyền theo từng khách
 * (chỉ người chăm chính mới bật/đổi workflow) nên một lô có thể thành công một phần mà không phải lỗi.
 * Lỗi cả lô (quá 200 khách, workflow đã lưu trữ...) hiện ngay trong hộp xác nhận để sửa rồi thử lại, không đóng hộp.
 */
import { useState } from 'react';
import { CheckCircle2, MinusCircle } from 'lucide-react';
import { useCrmApi, type BulkAgentCareReport } from '@crm/api';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { DialogFrame } from '@crm/components/DialogFrame';
import { WorkflowPickerDialog } from '@crm/components/WorkflowPickerDialog';
import { BUTTON_PRIMARY_CLASS } from '@crm/lib/uiClasses';
import { useCrmActions } from '@crm/store';
import { useWorkflowNames } from '@crm/workflows/useWorkflowNames';
import { BULK_SKIP_REASON_LABELS } from '@crm/workflows/workflowLabels';

export type BulkWorkflowMode = 'ASSIGN_WORKFLOW' | 'WATCH_ON' | 'WATCH_OFF';

interface BulkWorkflowFlowProps {
  /** `null` = đang đóng. */
  mode: BulkWorkflowMode | null;
  selectedIds: string[];
  /** Tên khách theo id (khách không còn trong danh sách đã tải thì hiện "Khách không rõ"). */
  getCustomerName: (customerId: string) => string;
  /** Đóng luồng mà chưa chạy (hủy). */
  onCancel: () => void;
  /** Người dùng đóng bảng kết quả: báo khách nào đã áp dụng và có khách bị bỏ qua hay không để danh sách quyết bỏ chọn. */
  onFinished: (succeededIds: string[], hasSkipped: boolean) => void;
}

interface ReportState {
  mode: BulkWorkflowMode;
  workflowName: string | null;
  report: BulkAgentCareReport;
}

const ITEM_CLASS = 'flex items-start gap-2 text-theme-sm';

const REPORT_TITLES: Record<BulkWorkflowMode, string> = {
  ASSIGN_WORKFLOW: 'Kết quả gán workflow',
  WATCH_ON: 'Kết quả bật watch',
  WATCH_OFF: 'Kết quả tắt watch',
};

const SUCCESS_NOTES: Record<BulkWorkflowMode, string> = {
  ASSIGN_WORKFLOW: 'đã gán workflow và bật theo dõi',
  WATCH_ON: 'đã bật watch',
  WATCH_OFF: 'đã tắt watch',
};

const BulkReportDialog = ({ state, getCustomerName, onClose }: { state: ReportState | null; getCustomerName: (customerId: string) => string; onClose: () => void }) => (
  <DialogFrame isOpen={state !== null} title={state ? REPORT_TITLES[state.mode] : ''} size="lg" onClose={onClose}>
    {state && (
      <>
        <p className="text-theme-sm text-gray-600 dark:text-gray-400">
          Đã áp dụng cho <strong className="text-gray-800 dark:text-white/90">{state.report.succeeded.length}</strong> khách; <strong className="text-warning-600 dark:text-warning-400">{state.report.skipped.length}</strong> khách bị bỏ qua
          {state.workflowName ? ` (workflow "${state.workflowName}")` : ''}.
        </p>
        <div className="max-h-72 space-y-4 overflow-y-auto pr-1">
          {state.report.skipped.length > 0 && (
            <section aria-label="Khách bị bỏ qua">
              <ul className="space-y-2">
                {state.report.skipped.map((item) => (
                  <li key={item.customerId} className={ITEM_CLASS}>
                    <MinusCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warning-500" />
                    <span className="min-w-0 break-words text-gray-700 dark:text-gray-300">
                      <strong className="font-medium">{getCustomerName(item.customerId)}</strong>: bỏ qua vì {BULK_SKIP_REASON_LABELS[item.reason]}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {state.report.succeeded.length > 0 && (
            <section aria-label="Khách đã áp dụng">
              <ul className="space-y-2">
                {state.report.succeeded.map((customerId) => (
                  <li key={customerId} className={ITEM_CLASS}>
                    <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-success-500" />
                    <span className="min-w-0 break-words text-gray-700 dark:text-gray-300">
                      <strong className="font-medium">{getCustomerName(customerId)}</strong>: {SUCCESS_NOTES[state.mode]}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="flex justify-end pt-1">
          <button type="button" data-autofocus onClick={onClose} className={BUTTON_PRIMARY_CLASS}>
            Đã hiểu
          </button>
        </div>
      </>
    )}
  </DialogFrame>
);

export const BulkWorkflowFlow = ({ mode, selectedIds, getCustomerName, onCancel, onFinished }: BulkWorkflowFlowProps) => {
  const api = useCrmApi();
  const { showToast } = useCrmActions();
  const workflowNames = useWorkflowNames();
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportState, setReportState] = useState<ReportState | null>(null);

  const cancel = () => {
    setError(null);
    onCancel();
  };

  const run = async (workflowId?: string) => {
    if (!mode) return;
    setIsRunning(true);
    setError(null);
    const result =
      mode === 'ASSIGN_WORKFLOW' && workflowId
        ? await api.bulkAssignWorkflow(selectedIds, workflowId)
        : await api.bulkSetAgentCare(selectedIds, { enabled: mode === 'WATCH_ON' });
    setIsRunning(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    // Đóng hộp xác nhận (mode về null ở cha) nhưng giữ `mode` trong báo cáo để tiêu đề/ghi chú đúng.
    setReportState({ mode, workflowName: (workflowId && workflowNames.get(workflowId)) || null, report: result.data });
    const { succeeded, skipped } = result.data;
    showToast({
      type: succeeded.length === 0 ? 'error' : 'success',
      title: `Đã áp dụng cho ${succeeded.length} khách`,
      message: skipped.length > 0 ? `${skipped.length} khách bị bỏ qua, xem chi tiết ở bảng kết quả.` : undefined,
    });
    onCancel();
  };

  const closeReport = () => {
    const current = reportState;
    setReportState(null);
    if (current) onFinished(current.report.succeeded, current.report.skipped.length > 0);
  };

  const count = selectedIds.length;
  return (
    <>
      <WorkflowPickerDialog
        isOpen={mode === 'ASSIGN_WORKFLOW'}
        title={`Gán workflow cho ${count} khách`}
        description="Chỉ khách do bạn chăm chính được gán và bật theo dõi; khách của người khác sẽ được báo riêng ở bảng kết quả. Khách đang chạy workflow khác sẽ đóng tiến độ cũ và bắt đầu từ nút đầu tiên."
        confirmLabel={`Gán cho ${count} khách`}
        error={error}
        isSubmitting={isRunning}
        onConfirm={(workflowId) => void run(workflowId)}
        onClose={cancel}
      />
      <ConfirmDialog
        isOpen={mode === 'WATCH_ON' || mode === 'WATCH_OFF'}
        title={mode === 'WATCH_OFF' ? `Tắt watch cho ${count} khách?` : `Bật watch cho ${count} khách?`}
        description={
          mode === 'WATCH_OFF'
            ? 'Tiến độ workflow của các khách này sẽ được đóng lại (vẫn xem lại được) và agent ngừng nhắc việc. Khách không do bạn chăm chính sẽ được báo riêng.'
            : 'Agent sẽ bắt đầu theo dõi các khách này theo workflow đã gán. Khách chưa có workflow hoặc không do bạn chăm chính sẽ được báo riêng.'
        }
        confirmLabel={isRunning ? 'Đang áp dụng…' : mode === 'WATCH_OFF' ? 'Tắt watch' : 'Bật watch'}
        role="dialog"
        onConfirm={() => void run()}
        onCancel={cancel}
      >
        {error && (
          <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-theme-sm text-error-600 dark:bg-error-500/15 dark:text-error-400">
            {error}
          </p>
        )}
      </ConfirmDialog>
      <BulkReportDialog state={reportState} getCustomerName={getCustomerName} onClose={closeReport} />
    </>
  );
};

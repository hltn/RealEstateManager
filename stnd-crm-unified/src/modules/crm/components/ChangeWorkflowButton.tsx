/**
 * Nút "Chọn/Đổi workflow" + hộp chọn: dùng ở khu "Chăm sóc theo workflow" của hồ sơ khách và ở màn sơ đồ của khách.
 * Chỉ render cho người chăm chính (`canEdit`) — người khác không thấy nút mà thấy lời giải thích ở nơi gọi.
 * Chọn workflow luôn kèm bật theo dõi: gán xong mà vẫn tắt thì khách không chạy gì, dễ gây hiểu nhầm.
 */
import { useState } from 'react';
import { GitBranch } from 'lucide-react';
import { useCrmApi } from '@crm/api';
import { BUTTON_OUTLINE_CLASS, BUTTON_PRIMARY_CLASS } from '@crm/lib/uiClasses';
import { useCrmActions } from '@crm/store';
import { WorkflowPickerDialog } from './WorkflowPickerDialog';

interface ChangeWorkflowButtonProps {
  customerId: string;
  /** Workflow đang gắn cho khách (null = chưa chọn). */
  currentWorkflowId: string | null;
  /** Đang theo dõi: đổi sang workflow khác sẽ đóng tiến độ hiện tại nên phải nói rõ trong hộp. */
  isWatching: boolean;
  variant?: 'outline' | 'primary';
}

export const ChangeWorkflowButton = ({ customerId, currentWorkflowId, isWatching, variant = 'outline' }: ChangeWorkflowButtonProps) => {
  const api = useCrmApi();
  const { showToast } = useCrmActions();
  const [isOpen, setIsOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasWorkflow = currentWorkflowId !== null;

  const close = () => {
    setIsOpen(false);
    setError(null);
  };

  const confirm = async (workflowId: string) => {
    setIsSubmitting(true);
    setError(null);
    const result = await api.setCustomerAgentCare(customerId, { workflowId, enabled: true });
    setIsSubmitting(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    showToast({ title: 'Đã gán workflow và bật theo dõi' });
    close();
  };

  return (
    <>
      <button type="button" onClick={() => setIsOpen(true)} className={variant === 'primary' ? BUTTON_PRIMARY_CLASS : BUTTON_OUTLINE_CLASS}>
        <GitBranch size={16} aria-hidden="true" />
        {hasWorkflow ? 'Đổi workflow' : 'Chọn workflow'}
      </button>
      <WorkflowPickerDialog
        isOpen={isOpen}
        title={hasWorkflow ? 'Đổi workflow cho khách' : 'Chọn workflow cho khách'}
        description={
          isWatching && hasWorkflow
            ? 'Chọn workflow khác sẽ đóng tiến độ hiện tại (vẫn xem lại được) và bắt đầu lại từ nút đầu tiên. Chọn lại workflow đang dùng thì giữ nguyên bản đang chạy.'
            : 'Chọn một trong các workflow của bạn. Khách sẽ bắt đầu từ nút đầu tiên của bản mới nhất.'
        }
        confirmLabel="Gán và bật theo dõi"
        initialWorkflowId={currentWorkflowId}
        error={error}
        isSubmitting={isSubmitting}
        onConfirm={(workflowId) => void confirm(workflowId)}
        onClose={close}
      />
    </>
  );
};

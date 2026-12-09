/**
 * Dải báo "khách đang chạy bản vX, có bản vY" kèm nút "Chuyển sang vY".
 * Mọi người xem được khách đều thấy dải này (để biết khách đang chạy bản cũ); chỉ người chăm chính mới có nút chuyển.
 * Lý do phải xác nhận: chuyển bản đóng tiến độ cũ và mở tiến độ mới ở nút đầu tiên — không tự nhảy tiếp từ nút đang đứng vì hai bản có thể khác đồ thị.
 */
import { useState } from 'react';
import { ArrowUpCircle } from 'lucide-react';
import { toApiError, useAgentCareMutations } from '@crm/api';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { BUTTON_PRIMARY_CLASS } from '@crm/lib/uiClasses';
import { useCrmActions } from '@crm/store';

interface VersionSwitchBannerProps {
  customerId: string;
  runningVersion: number;
  latestVersion: number;
  canSwitch: boolean;
}

export const VersionSwitchBanner = ({ customerId, runningVersion, latestVersion, canSwitch }: VersionSwitchBannerProps) => {
  const { switchVersion } = useAgentCareMutations(customerId);
  const { showToast } = useCrmActions();
  const [isConfirming, setIsConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setIsConfirming(false);
    setError(null);
  };

  const confirm = () => {
    setError(null);
    switchVersion.mutate(latestVersion, {
      onSuccess: () => {
        showToast({ title: `Đã chuyển sang bản v${latestVersion}` });
        close();
      },
      onError: (cause) => setError(toApiError(cause).message),
    });
  };

  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-200 bg-warning-50 px-3 py-2.5 dark:border-warning-500/30 dark:bg-warning-500/10">
      <p className="flex items-center gap-2 text-theme-sm text-warning-700 dark:text-warning-400">
        <ArrowUpCircle size={16} aria-hidden="true" className="shrink-0" />
        Khách đang chạy bản v{runningVersion}, có bản v{latestVersion}.
      </p>
      {canSwitch && (
        <button type="button" onClick={() => setIsConfirming(true)} className={BUTTON_PRIMARY_CLASS}>
          Chuyển sang v{latestVersion}
        </button>
      )}
      <ConfirmDialog
        isOpen={isConfirming}
        title={`Chuyển khách sang bản v${latestVersion}?`}
        description={`Tiến độ hiện tại trên bản v${runningVersion} sẽ được đóng lại (vẫn xem lại được) và mở một tiến độ mới ở nút đầu tiên của bản v${latestVersion}.`}
        confirmLabel={`Chuyển sang v${latestVersion}`}
        role="dialog"
        onConfirm={confirm}
        onCancel={close}
      >
        {error && (
          <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-theme-sm text-error-600 dark:bg-error-500/15 dark:text-error-400">
            {error}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
};

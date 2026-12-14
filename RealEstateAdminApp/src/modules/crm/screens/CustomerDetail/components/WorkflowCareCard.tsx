/**
 * Khu gọn "Chăm sóc theo workflow" ở hồ sơ khách (desktop cột phải, mobile tab Tiến độ).
 * KHÔNG tải cây workflow ở đây: chỉ có tên, bản, tiến độ %, bước gần nhất; muốn xem sơ đồ thì mở màn riêng `/crm/customers/:id/workflow`
 * (màn đó nạp lười `@xyflow/react`, nên hồ sơ khách không nặng thêm).
 * Hai trạng thái xem: người chăm chính thao tác được; phụ trách phụ/Quản lý/Quản trị chỉ xem (agent của họ không chăm khách này).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Lock, Network, Workflow } from 'lucide-react';
import { toApiError, useAgentCareMutations, useCustomerWorkflow } from '@crm/api';
import { ChangeWorkflowButton } from '@crm/components/ChangeWorkflowButton';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { ToggleSwitch } from '@crm/components/form/ToggleSwitch';
import { VersionSwitchBanner } from '@crm/components/VersionSwitchBanner';
import { formatVnDateTime } from '@crm/lib/dateTime';
import { BUTTON_OUTLINE_CLASS, CARD_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, INSET_CLASS, MUTED_TEXT_CLASS } from '@crm/lib/uiClasses';
import { useCrmActions } from '@crm/store';
import { findNode, progressPercent } from '@crm/workflows/engine';
import { buildCustomerWorkflowPath } from '@crm/workflows/links';
import type { CustomerWorkflowView } from '@crm/workflows/types';
import { EFFECTIVE_MODE_LABELS, NOT_PRIMARY_EXPLANATION, VISITED_DELIVERY_LABELS, VISITED_KIND_LABELS } from '@crm/workflows/workflowLabels';
import { CardHeading } from './DetailParts';

const AUTO_SEND_LOCK_HINT = 'Chờ kết nối Zalo';

const CardSkeleton = () => (
  <section aria-label="Chăm sóc theo workflow" aria-busy="true" className={`${CARD_CLASS} space-y-3 p-5`}>
    <div className="h-9 w-2/3 animate-pulse rounded-lg bg-gray-100 dark:bg-gray-800" />
    <div className="h-4 w-full animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
    <div className="h-16 w-full animate-pulse rounded-xl bg-gray-100 dark:bg-gray-800" />
  </section>
);

/** Bước gần nhất agent đã đi: tên nút + cách gửi + nội dung (cắt gọn bằng CSS để khu này giữ nhỏ). */
const LatestStep = ({ view }: { view: CustomerWorkflowView }) => {
  const latest = view.progress?.visited[view.progress.visited.length - 1];
  if (!latest) return <p className={MUTED_TEXT_CLASS}>Agent chưa đi bước nào.</p>;
  const node = view.version ? findNode(view.version, latest.nodeCode) : undefined;
  return (
    <div className={`${INSET_CLASS} space-y-1 p-3`} data-testid="wf-latest-step">
      <p className="text-theme-xs text-gray-500 dark:text-gray-400">
        Bước gần nhất · {formatVnDateTime(latest.at)} · {VISITED_KIND_LABELS[latest.kind]} · {VISITED_DELIVERY_LABELS[latest.delivery]}
      </p>
      <p className="text-theme-sm font-medium text-gray-800 dark:text-white/90">
        <span className="font-mono text-theme-xs text-gray-500 dark:text-gray-400">{latest.nodeCode}</span> {node?.title}
      </p>
      {latest.text && <p className="line-clamp-3 whitespace-pre-line text-theme-sm text-gray-600 dark:text-gray-300">{latest.text}</p>}
    </div>
  );
};

export const WorkflowCareCard = ({ customerId }: { customerId: string }) => {
  const { setAgentCare } = useAgentCareMutations(customerId);
  const { showToast } = useCrmActions();
  const { data: view, isLoading } = useCustomerWorkflow(customerId);
  const [isConfirmingOff, setIsConfirmingOff] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isLoading) return <CardSkeleton />;
  if (!view) return null;

  const { agentCare, canEdit, workflow, version, progress } = view;
  const isWatching = view.state.kind === 'RUNNING';
  const percent = version && progress ? progressPercent(version, progress) : 0;

  // Công tắc cập nhật lạc quan trong hook (có hoàn tác khi lỗi); ở đây chỉ hiện thông báo kết quả.
  const setWatch = (enabled: boolean) => {
    setError(null);
    setAgentCare.mutate(
      { enabled },
      {
        onSuccess: () => showToast({ title: enabled ? 'Đã bật theo dõi theo workflow' : 'Đã tắt theo dõi theo workflow' }),
        onError: (cause) => setError(toApiError(cause).message),
      },
    );
  };

  // Bật khi chưa có workflow thì không gọi API (sẽ 409): để người dùng chọn workflow qua nút bên dưới.
  const onToggleWatch = (next: boolean) => {
    if (next) {
      if (agentCare.workflowId) setWatch(true);
      else setError('Hãy chọn workflow trước khi bật theo dõi.');
      return;
    }
    setIsConfirmingOff(true);
  };

  return (
    <section aria-label="Chăm sóc theo workflow" className={`${CARD_CLASS} space-y-4 p-5`}>
      <CardHeading
        icon={Workflow}
        title="Chăm sóc theo workflow"
        as="h3"
        trailing={
          canEdit ? (
            <ToggleSwitch isChecked={agentCare.enabled} onChange={onToggleWatch} label="Theo dõi bằng workflow" size="sm" />
          ) : (
            <span className={`${CHIP_SMALL_CLASS} ${agentCare.enabled ? CHIP_TONE_CLASS.success : CHIP_TONE_CLASS.gray}`}>{agentCare.enabled ? 'Đang watch' : 'Không watch'}</span>
          )
        }
      />

      {!canEdit && (
        <p className="flex items-start gap-2 rounded-xl bg-gray-50 px-3 py-2.5 text-theme-sm text-gray-600 dark:bg-white/[0.03] dark:text-gray-400" data-testid="wf-readonly-note">
          <Lock size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{NOT_PRIMARY_EXPLANATION}</span>
        </p>
      )}

      <div className="space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-theme-sm font-medium text-gray-800 dark:text-white/90">
          {workflow ? workflow.name : 'Chưa chọn workflow'}
          {version && <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.brand}`}>v{version.version}</span>}
          {!isWatching && workflow && <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.gray}`}>Đang tắt</span>}
        </p>
        <p className="flex items-start gap-1.5 text-theme-xs text-gray-500 dark:text-gray-400" data-testid="wf-effective-mode">
          <Bot size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          {EFFECTIVE_MODE_LABELS[view.effectiveMode]}
        </p>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-800 dark:text-white/90">Agent tự nhắn khách</p>
          <p className="text-theme-xs text-gray-500 dark:text-gray-400">{AUTO_SEND_LOCK_HINT}</p>
        </div>
        <span className="flex items-center gap-1.5 text-theme-xs text-gray-500 dark:text-gray-400">
          <Lock size={12} aria-hidden="true" />
          <ToggleSwitch isChecked={false} onChange={() => undefined} label="Agent tự nhắn khách" size="sm" isDisabled />
        </span>
      </div>

      {isWatching && version && (
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-center justify-between text-theme-xs text-gray-500 dark:text-gray-400">
              <span>Tiến độ</span>
              <span className="font-medium text-gray-800 dark:text-white/90">{percent}%</span>
            </div>
            <div role="progressbar" aria-label="Tiến độ workflow" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
              <div className="h-full rounded-full bg-brand-500" style={{ width: `${percent}%` }} />
            </div>
          </div>
          <LatestStep view={view} />
        </div>
      )}

      {!isWatching && agentCare.workflowId === null && <p className={MUTED_TEXT_CLASS}>Khách chưa được theo dõi bằng workflow nào.</p>}

      {isWatching && view.hasNewerVersion && view.latestVersion !== null && version && (
        <VersionSwitchBanner customerId={customerId} runningVersion={version.version} latestVersion={view.latestVersion} canSwitch={canEdit} />
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-error-50 px-3 py-2 text-theme-sm text-error-600 dark:bg-error-500/15 dark:text-error-400">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {canEdit && <ChangeWorkflowButton customerId={customerId} currentWorkflowId={agentCare.workflowId} isWatching={isWatching} />}
        <Link to={buildCustomerWorkflowPath(customerId)} className={BUTTON_OUTLINE_CLASS}>
          <Network size={16} aria-hidden="true" />
          Mở sơ đồ
        </Link>
      </div>

      <ConfirmDialog
        isOpen={isConfirmingOff}
        title="Tắt theo dõi bằng workflow?"
        description="Tiến độ hiện tại sẽ được đóng lại (vẫn xem lại được) và agent ngừng nhắc việc cho khách này. Bật lại sẽ bắt đầu từ nút đầu tiên."
        confirmLabel="Tắt theo dõi"
        role="dialog"
        onConfirm={() => {
          setIsConfirmingOff(false);
          setWatch(false);
        }}
        onCancel={() => setIsConfirmingOff(false)}
      />
    </section>
  );
};

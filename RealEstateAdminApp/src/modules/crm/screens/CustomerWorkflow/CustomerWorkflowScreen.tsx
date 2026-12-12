/**
 * Màn `/crm/customers/:id/workflow`: sơ đồ workflow của khách, đánh dấu đã qua / đang ở / bước kế, chi tiết nút (gồm nội dung agent đã gửi)
 * và lịch sử các bước. `?node=` chọn + cuộn tới nút, `?version=` chọn bản (đúng tham số deep link của backend), `?p=` xem tiến độ đã đóng (xem `workflows/customerWorkflowSelection.ts`).
 * Mọi người xem được khách đều xem được; chỉ người chăm chính có nút đổi workflow/chuyển bản (người khác thấy lời giải thích).
 * File này nằm trong chunk lười của route nên `@xyflow/react` không làm nặng hồ sơ khách.
 */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Lock } from 'lucide-react';
import { useCustomerDetail, useCustomerWorkflow, useWorkflowNames } from '@crm/api';
import { ChangeWorkflowButton } from '@crm/components/ChangeWorkflowButton';
import { CrmBreadcrumb } from '@crm/components/CrmBreadcrumb';
import { CustomerLoadState } from '@crm/components/CustomerLoadState';
import { VersionSwitchBanner } from '@crm/components/VersionSwitchBanner';
import { formatVnDateTime } from '@crm/lib/dateTime';
import { BUTTON_OUTLINE_CLASS, CARD_CLASS, CARD_TITLE_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, MUTED_TEXT_CLASS, PAGE_TITLE_CLASS, PAGE_TITLE_MOBILE_CLASS } from '@crm/lib/uiClasses';
import { buildCrmPath } from '@crm/routes';
import { useCrmState } from '@crm/store';
import { findNode, progressPercent } from '@crm/workflows/engine';
import { readSelectionParams, resolveShownProgress, type ShownProgress } from '@crm/workflows/customerWorkflowSelection';
import { ACCOUNT_WORKFLOWS_PATH } from '@crm/workflows/links';
import { WorkflowNodeDetail } from '@crm/workflows/WorkflowNodeDetail';
import { WorkflowTree } from '@crm/workflows/WorkflowTree';
import type { CustomerWorkflowView } from '@crm/workflows/types';
import { EFFECTIVE_MODE_LABELS, NOT_PRIMARY_EXPLANATION, PROGRESS_ENDED_REASON_LABELS } from '@crm/workflows/workflowLabels';
import { StepHistory } from './StepHistory';

interface CustomerWorkflowScreenProps {
  variant: 'desktop' | 'mobile';
}

const ScreenSkeletonBlocks = () => (
  <div aria-busy="true" aria-label="Đang tải workflow của khách" className="animate-pulse space-y-4">
    <div className="h-7 w-64 rounded-lg bg-gray-200 dark:bg-gray-800" />
    <div className="h-24 rounded-2xl bg-gray-200 dark:bg-gray-800" />
    <div className="h-96 rounded-2xl bg-gray-200 dark:bg-gray-800" />
  </div>
);

/** Khách không chạy workflow nào: hướng dẫn bật theo dõi (và nút làm ngay cho người chăm chính). */
const NotWatchingCard = ({ customerId, view }: { customerId: string; view: CustomerWorkflowView }) => (
  <section aria-label="Khách chưa được theo dõi" className={`${CARD_CLASS} space-y-3 p-5`} data-testid="wf-not-watching">
    <h2 className={CARD_TITLE_CLASS}>Khách chưa được theo dõi bằng workflow</h2>
    <ol className="list-decimal space-y-1 pl-5 text-theme-sm text-gray-600 dark:text-gray-300">
      <li>Mở hồ sơ khách, tìm khu &quot;Chăm sóc theo workflow&quot;.</li>
      <li>Chọn một workflow của bạn (nếu chưa có thì tải lên ở &quot;Workflow của tôi&quot;).</li>
      <li>Bật công tắc theo dõi: agent sẽ bắt đầu từ nút đầu tiên và nhắc bạn theo lộ trình.</li>
    </ol>
    <div className="flex flex-wrap gap-2">
      {view.canEdit ? (
        <ChangeWorkflowButton customerId={customerId} currentWorkflowId={view.agentCare.workflowId} isWatching={false} variant="primary" />
      ) : (
        <p className="flex items-start gap-2 text-theme-sm text-gray-600 dark:text-gray-400">
          <Lock size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          {NOT_PRIMARY_EXPLANATION}
        </p>
      )}
      <Link to={buildCrmPath('customer_detail', customerId)} className={BUTTON_OUTLINE_CLASS}>
        Về hồ sơ khách
      </Link>
      <Link to={ACCOUNT_WORKFLOWS_PATH} className={BUTTON_OUTLINE_CLASS}>
        Workflow của tôi
      </Link>
    </div>
  </section>
);

/** Chọn giữa tiến độ đang chạy và các tiến độ đã đóng (REPLACED/DISABLED/PRIMARY_CHANGED). */
const ProgressPicker = ({ view, shown, onPick }: { view: CustomerWorkflowView; shown: ShownProgress | null; onPick: (progressId: string) => void }) => {
  const items = [...(view.progress ? [view.progress] : []), ...view.closedProgress];
  if (items.length === 0 || (items.length === 1 && view.progress)) return null;
  return (
    <section aria-label="Các lần theo dõi" className={`${CARD_CLASS} space-y-2 p-4`}>
      <h2 className={CARD_TITLE_CLASS}>Các lần theo dõi</h2>
      <ul className="flex flex-wrap gap-2">
        {items.map((progress) => {
          const isShown = shown?.progress.id === progress.id;
          const isRunning = progress.endedAt === null;
          return (
            <li key={progress.id}>
              <button
                type="button"
                aria-pressed={isShown}
                onClick={() => onPick(progress.id)}
                className={`rounded-lg border px-3 py-1.5 text-left text-theme-xs transition-colors ${isShown ? 'border-brand-500 bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400' : 'border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5'}`}
              >
                <span className="block font-medium">{isRunning ? `Đang chạy · v${progress.version}` : `Đã đóng · v${progress.version}`}</span>
                <span className="block text-gray-500 dark:text-gray-400">
                  {isRunning ? `Từ ${formatVnDateTime(progress.startedAt)}` : `${progress.endedReason ? PROGRESS_ENDED_REASON_LABELS[progress.endedReason] : 'Đã đóng'} · ${formatVnDateTime(progress.endedAt)}`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export const CustomerWorkflowScreen = ({ variant }: CustomerWorkflowScreenProps) => {
  const [searchParams, setSearchParams] = useSearchParams();
  // URL là nguồn sự thật của khách đang xem (`:customerId`, xem `store/CrmProvider.tsx`).
  const { selectedCustomerId: customerIdFromRoute } = useCrmState();
  const workflowNames = useWorkflowNames();
  const customerState = useCustomerDetail(customerIdFromRoute);
  const workflowState = useCustomerWorkflow(customerIdFromRoute);
  // Đếm lần "nhảy tới nút" từ lịch sử để dựng lại cây và căn giữa nút đó (cây chỉ căn giữa lúc mở).
  const [jump, setJump] = useState(0);

  const customer = customerState.data;
  const view = workflowState.data;
  if (!customer) return <CustomerLoadState variant={variant} title="Workflow của khách" isLoading={customerState.isLoading} isNotFound={customerState.isNotFound} error={customerState.error} onRetry={customerState.refetch} />;
  if (workflowState.isLoading || !view) return <ScreenSkeletonBlocks />;

  const params = readSelectionParams(searchParams);
  const shown = resolveShownProgress(view, params);
  const requestedNode = searchParams.get('node');
  const selectedNode = shown?.version && requestedNode && findNode(shown.version, requestedNode) ? requestedNode : null;
  const isUnknownNode = Boolean(shown?.version && requestedNode && !selectedNode);

  const updateParams = (mutate: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams);
    mutate(next);
    setSearchParams(next, { replace: true });
  };
  const selectNode = (code: string | null) => updateParams((next) => (code ? next.set('node', code) : next.delete('node')));
  const jumpToNode = (code: string) => {
    selectNode(code);
    setJump((value) => value + 1);
  };
  const pickProgress = (progressId: string) =>
    updateParams((next) => {
      next.set('p', progressId);
      next.delete('node');
      next.delete('version');
    });

  const customerPath = buildCrmPath('customer_detail', customer.id);
  const isMobile = variant === 'mobile';
  const percent = shown?.version ? progressPercent(shown.version, shown.progress) : 0;
  // Tên theo tiến độ đang xem: tiến độ đã đóng có thể thuộc workflow khác với workflow khách đang gắn.
  const workflowName = (shown ? workflowNames.get(shown.progress.workflowId) : view.workflow?.name) ?? 'Workflow';

  const header = isMobile ? (
    <div className="flex items-center gap-3">
      <Link to={customerPath} aria-label="Quay lại hồ sơ khách" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-700 dark:border-gray-700 dark:text-gray-300">
        <ArrowLeft size={18} aria-hidden="true" />
      </Link>
      <div className="min-w-0">
        <p className="truncate text-theme-xs text-gray-500 dark:text-gray-400">{customer.fullName}</p>
        <h1 className={`truncate ${PAGE_TITLE_MOBILE_CLASS}`}>Workflow chăm sóc</h1>
      </div>
    </div>
  ) : (
    <div className="space-y-2">
      <CrmBreadcrumb items={[{ label: 'Quản lý khách hàng', to: buildCrmPath('customers') }, { label: customer.fullName, to: customerPath }, { label: 'Workflow chăm sóc' }]} />
      <h1 className={PAGE_TITLE_CLASS}>Workflow chăm sóc của {customer.fullName}</h1>
    </div>
  );

  const summary = (
    <section aria-label="Tóm tắt workflow" className={`${CARD_CLASS} space-y-3 p-4 md:p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-theme-sm font-medium text-gray-800 dark:text-white/90">
            {shown ? workflowName : view.workflow ? workflowName : 'Chưa chọn workflow'}
            {shown && <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.brand}`}>v{shown.progress.version}</span>}
            {shown && (
              <span className={`${CHIP_SMALL_CLASS} ${shown.isRunning ? CHIP_TONE_CLASS.success : CHIP_TONE_CLASS.gray}`}>
                {shown.isRunning ? 'Đang chạy' : `Đã đóng: ${shown.progress.endedReason ? PROGRESS_ENDED_REASON_LABELS[shown.progress.endedReason] : ''}`}
              </span>
            )}
          </p>
          <p className="text-theme-xs text-gray-500 dark:text-gray-400">{EFFECTIVE_MODE_LABELS[view.effectiveMode]}</p>
        </div>
        {view.canEdit ? (
          <ChangeWorkflowButton customerId={customer.id} currentWorkflowId={view.agentCare.workflowId} isWatching={view.state.kind === 'RUNNING'} />
        ) : null}
      </div>
      {shown?.version && (
        <div>
          <div className="mb-1 flex items-center justify-between text-theme-xs text-gray-500 dark:text-gray-400">
            <span>Tiến độ</span>
            <span className="font-medium text-gray-800 dark:text-white/90">{percent}%</span>
          </div>
          <div role="progressbar" aria-label="Tiến độ workflow" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}
      {!view.canEdit && (
        <p className="flex items-start gap-2 rounded-xl bg-gray-50 px-3 py-2.5 text-theme-sm text-gray-600 dark:bg-white/[0.03] dark:text-gray-400" data-testid="wf-readonly-note">
          <Lock size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{NOT_PRIMARY_EXPLANATION}</span>
        </p>
      )}
      {shown?.isRunning && view.hasNewerVersion && view.latestVersion !== null && (
        <VersionSwitchBanner customerId={customer.id} runningVersion={shown.progress.version} latestVersion={view.latestVersion} canSwitch={view.canEdit} />
      )}
    </section>
  );

  const nodeDetail = shown?.version && (
    <div className="space-y-2">
      {isUnknownNode && (
        <p role="status" className="rounded-lg bg-warning-50 px-3 py-2 text-theme-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-400">
          Nút {requestedNode} không có trong bản v{shown.progress.version}.
        </p>
      )}
      <WorkflowNodeDetail version={shown.version} nodeCode={selectedNode} progress={shown.progress} onSelectNode={selectNode} onClose={() => selectNode(null)} />
    </div>
  );

  const tree = shown?.version && (
    <WorkflowTree
      key={`${shown.progress.id}:${jump}`}
      version={shown.version}
      progress={shown.progress}
      selectedNode={selectedNode}
      onSelectNode={selectNode}
      readOnly={!view.canEdit}
      className={isMobile ? 'h-[460px]' : 'h-[640px]'}
    />
  );

  const history = shown && (
    <section aria-label="Lịch sử các bước" className={`${CARD_CLASS} space-y-3 p-4 md:p-5`}>
      <h2 className={CARD_TITLE_CLASS}>Lịch sử các bước ({shown.progress.visited.length})</h2>
      <StepHistory progress={shown.progress} version={shown.version} selectedNode={selectedNode} onSelectNode={jumpToNode} />
    </section>
  );

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 md:gap-5" data-testid={`customer-workflow-${variant}`}>
      {header}
      {summary}
      <ProgressPicker view={view} shown={shown} onPick={pickProgress} />
      {!shown && (view.state.kind === 'RUNNING' ? <p className={MUTED_TEXT_CLASS}>Không tìm thấy dữ liệu bản workflow này.</p> : <NotWatchingCard customerId={customer.id} view={view} />)}
      {shown && !shown.version && <p className={MUTED_TEXT_CLASS} data-testid="wf-no-graph">Không có sơ đồ của bản v{shown.progress.version} cho khách này (chỉ vẽ được bản khách đang gắn); lịch sử các bước vẫn xem được bên dưới.</p>}
      {shown && !shown.version && history}
      {shown?.version &&
        (isMobile ? (
          <>
            {selectedNode && nodeDetail}
            {tree}
            {!selectedNode && nodeDetail}
            {history}
          </>
        ) : (
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
            <div className="min-w-0">{tree}</div>
            <div className="flex min-w-0 flex-col gap-5">
              {nodeDetail}
              {history}
            </div>
          </div>
        ))}
    </div>
  );
};

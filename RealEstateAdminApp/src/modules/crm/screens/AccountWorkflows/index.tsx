import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useWorkflowActions, useWorkflows } from '@crm/api';
import type { ApiError } from '@crm/api';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { BUTTON_OUTLINE_CLASS, CARD_CLASS, CARD_TITLE_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, DANGER_OUTLINE_BUTTON_CLASS, MUTED_TEXT_CLASS, PAGE_TITLE_MOBILE_CLASS } from '@crm/lib/uiClasses';
import { WORKFLOW_LIMITS } from '@crm/workflows/types';
import type { ValidationError, WorkflowStatus, WorkflowSummary } from '@crm/workflows/types';
import { AutoCareLockedCard } from './AutoCareLockedCard';
import { WorkflowPreviewPanel } from './WorkflowPreviewPanel';
import { WorkflowUploadErrors } from './WorkflowUploadErrors';
import type { UploadFailure } from './WorkflowUploadErrors';
import { WorkflowUploadPanel } from './WorkflowUploadPanel';

const STATUS_PRESENTATION: Record<WorkflowStatus, { label: string; tone: keyof typeof CHIP_TONE_CLASS }> = {
  DRAFT: { label: 'Bản nháp', tone: 'warning' },
  ACTIVE: { label: 'Đang dùng', tone: 'success' },
  ARCHIVED: { label: 'Đã lưu trữ', tone: 'gray' },
};

const formatDate = (iso: string): string => new Date(iso).toLocaleDateString('vi-VN');

interface Selection {
  workflowId: string;
  fileName: string | null;
}
type Confirm = { kind: 'publish'; workflowId: string; name: string } | { kind: 'archive'; workflow: WorkflowSummary };

/** Lỗi kiểm tra file của backend: `details.errors[{path,message}]` (422) hoặc `details.hint` (415); không có thì dùng thông điệp chung. */
const toUploadFailure = (fileName: string, error: ApiError): UploadFailure => {
  const details = error.details ?? {};
  const listed = Array.isArray(details.errors) ? (details.errors as ValidationError[]) : [];
  return {
    fileName,
    httpStatus: error.statusCode,
    errors: listed.length > 0 ? listed : [{ path: '', message: error.message }],
    hint: typeof details.hint === 'string' ? details.hint : undefined,
  };
};

/**
 * `/account/workflows` — "Cài đặt workflow" của tôi (menu cá nhân). Workflow là RIÊNG TƯ theo chủ: danh sách chỉ có workflow của tôi, kể cả Admin.
 * Không có trình soạn thảo: sửa workflow = sửa file JSON rồi tải bản mới; mỗi bản công bố là bất biến.
 */
const AccountWorkflowsScreen = () => {
  const actions = useWorkflowActions();
  const [shouldShowArchived, setShouldShowArchived] = useState(false);
  const { data: workflows, isLoading } = useWorkflows(shouldShowArchived ? 'ARCHIVED' : undefined);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const target = workflows.find((item) => item.id === targetId) ?? null;

  const upload = useMutation({
    mutationFn: async (file: File) => {
      // File quá lớn bị chặn trước khi gửi; cùng giới hạn với backend (413 vẫn được xử lý như lỗi khác nếu lọt qua).
      if (file.size > WORKFLOW_LIMITS.maxFileBytes) {
        return { fileName: file.name, result: { ok: false as const, error: { statusCode: 413, errorCode: 'FILE_TOO_LARGE', message: 'File vượt quá 2 MB.' } } };
      }
      const result = targetId ? await actions.uploadWorkflowVersion(targetId, file) : await actions.uploadWorkflow(file);
      return { fileName: file.name, result };
    },
    onSuccess: ({ fileName, result }) => {
      if (result.ok) {
        setFailure(null);
        setSelection({ workflowId: result.data.workflow.id, fileName });
        setTargetId(null);
        toast.success('Đã tải lên bản nháp. Xem trước rồi bấm Công bố để dùng.');
        return;
      }
      setSelection(null);
      setFailure(toUploadFailure(fileName, result.error));
    },
    onError: () => toast.error('Không đọc được file. Hãy thử lại.'),
  });

  const publish = useMutation({
    mutationFn: (workflowId: string) => actions.publishWorkflow(workflowId),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(`Đã công bố phiên bản ${result.data.current?.version ?? ''}. Bản này đã bị khóa.`);
    },
  });

  const archive = useMutation({
    mutationFn: (workflowId: string) => actions.archiveWorkflow(workflowId),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setSelection((current) => (current?.workflowId === result.data.workflow.id ? null : current));
      toast.success('Đã lưu trữ workflow. Khách đang chạy vẫn giữ tiến độ.');
    },
  });

  const runConfirm = () => {
    if (!confirm) return;
    const action = confirm;
    setConfirm(null);
    if (action.kind === 'publish') publish.mutate(action.workflowId);
    else archive.mutate(action.workflow.id);
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-4 sm:px-6">
      <header>
        <h1 className={PAGE_TITLE_MOBILE_CLASS}>Cài đặt workflow</h1>
        <p className={`${MUTED_TEXT_CLASS} mt-1`}>
          Workflow chăm sóc khách của riêng bạn: tải file JSON lên, xem trước, rồi công bố để gắn cho khách. Người khác không thấy workflow của bạn (kể cả Admin); khách mà bạn là người chăm chính chọn được workflow của bạn.
        </p>
      </header>

      <WorkflowUploadPanel targetName={target?.name ?? null} isBusy={upload.isPending} onFile={(file) => upload.mutate(file)} onCancelTarget={() => setTargetId(null)} />

      {upload.isPending && <div aria-busy="true" aria-label="Đang kiểm tra file" className="h-24 animate-pulse rounded-2xl bg-gray-200 dark:bg-gray-800" />}
      {failure && !upload.isPending && <WorkflowUploadErrors failure={failure} onDismiss={() => setFailure(null)} />}
      {selection && !upload.isPending && (
        <WorkflowPreviewPanel
          key={selection.workflowId}
          workflowId={selection.workflowId}
          fileName={selection.fileName}
          isBusy={publish.isPending}
          onPublish={() => {
            const name = workflows.find((item) => item.id === selection.workflowId)?.name ?? '';
            setConfirm({ kind: 'publish', workflowId: selection.workflowId, name });
          }}
          onClose={() => setSelection(null)}
        />
      )}

      <section aria-labelledby="wf-list-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="wf-list-title" className={CARD_TITLE_CLASS}>
            {shouldShowArchived ? 'Workflow đã lưu trữ' : 'Workflow của tôi'} ({workflows.length})
          </h2>
          <button type="button" className="text-theme-sm text-brand-500 hover:underline" onClick={() => setShouldShowArchived((value) => !value)}>
            {shouldShowArchived ? 'Quay lại workflow đang dùng' : 'Xem workflow đã lưu trữ'}
          </button>
        </div>
        {isLoading ? (
          <div aria-busy="true" aria-label="Đang tải danh sách workflow" className="space-y-3">
            {[0, 1].map((key) => (
              <div key={key} className="h-24 animate-pulse rounded-2xl bg-gray-200 dark:bg-gray-800" />
            ))}
          </div>
        ) : workflows.length === 0 ? (
          <div className={`${CARD_CLASS} p-6 text-center`} data-testid="wf-empty">
            <p className="text-theme-sm font-medium text-gray-800 dark:text-white/90">{shouldShowArchived ? 'Chưa có workflow nào được lưu trữ.' : 'Bạn chưa có workflow nào.'}</p>
            {!shouldShowArchived && <p className={`${MUTED_TEXT_CLASS} mt-1`}>Tải file mẫu về, thử tải lên để xem trước. Có tài liệu quy trình riêng thì nhờ AI chuyển sang JSON bằng prompt ở trên.</p>}
          </div>
        ) : (
          <ul className="space-y-3">
            {workflows.map((workflow) => {
              const status = STATUS_PRESENTATION[workflow.status];
              const isViewable = workflow.hasPreview || workflow.currentVersion > 0;
              return (
                <li key={workflow.id} className={`${CARD_CLASS} p-4`} data-testid="wf-row">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-words text-base font-semibold text-gray-800 dark:text-white/90">{workflow.name}</h3>
                        <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS[status.tone]}`}>{status.label}</span>
                        {workflow.hasPreview && workflow.status !== 'DRAFT' && <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.warning}`}>Có bản nháp v{workflow.lastVersion}</span>}
                      </div>
                      <p className={`${MUTED_TEXT_CLASS} mt-1`}>
                        {workflow.currentVersion > 0 ? `Phiên bản hiện tại v${workflow.currentVersion}` : 'Chưa công bố'} · cập nhật {formatDate(workflow.updatedAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {isViewable && (
                        <button
                          type="button"
                          className={BUTTON_OUTLINE_CLASS}
                          aria-label={`Xem ${workflow.name}`}
                          onClick={() => {
                            setFailure(null);
                            setSelection({ workflowId: workflow.id, fileName: null });
                          }}
                        >
                          Xem
                        </button>
                      )}
                      {workflow.status !== 'ARCHIVED' && (
                        <>
                          <button type="button" className={BUTTON_OUTLINE_CLASS} aria-label={`Tải bản mới cho ${workflow.name}`} onClick={() => setTargetId(workflow.id)}>
                            Upload bản mới
                          </button>
                          <button type="button" className={`${DANGER_OUTLINE_BUTTON_CLASS} px-4 py-2 text-sm`} aria-label={`Lưu trữ ${workflow.name}`} disabled={archive.isPending} onClick={() => setConfirm({ kind: 'archive', workflow })}>
                            Lưu trữ
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AutoCareLockedCard />

      <ConfirmDialog
        isOpen={confirm !== null}
        title={confirm?.kind === 'publish' ? 'Công bố phiên bản này?' : 'Lưu trữ workflow?'}
        description={
          confirm?.kind === 'publish'
            ? `Công bố bản nháp của "${confirm.name}": sau khi công bố, bản này bị khóa vĩnh viễn và không sửa được nữa. Muốn đổi nội dung phải tải lên bản mới.`
            : `"${confirm?.kind === 'archive' ? confirm.workflow.name : ''}" sẽ không chọn được cho khách mới. Khách đang chạy workflow này vẫn giữ nguyên tiến độ và chạy tiếp tới khi người chăm chính đổi.`
        }
        confirmLabel={confirm?.kind === 'publish' ? 'Công bố' : 'Lưu trữ'}
        tone={confirm?.kind === 'archive' ? 'danger' : 'primary'}
        onConfirm={runConfirm}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
};

export default AccountWorkflowsScreen;

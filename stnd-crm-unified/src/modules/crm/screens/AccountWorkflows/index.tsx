import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useCrmApi } from '@crm/api';
import { useWorkflows } from '@crm/api/workflows';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { BUTTON_OUTLINE_CLASS, CARD_CLASS, CARD_TITLE_CLASS, CHIP_SMALL_CLASS, CHIP_TONE_CLASS, DANGER_OUTLINE_BUTTON_CLASS, MUTED_TEXT_CLASS, PAGE_TITLE_MOBILE_CLASS } from '@crm/lib/uiClasses';
import { WORKFLOW_LIMITS } from '@crm/workflows/types';
import type { WorkflowStatus, WorkflowSummary, WorkflowUploadResult } from '@crm/workflows/types';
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
  version: number;
  fileName: string | null;
}
type Confirm = { kind: 'publish'; workflowId: string; version: number; name: string } | { kind: 'archive'; workflow: WorkflowSummary };

/** Mốc xem trước mặc định của một dòng: bản nháp đang chờ nếu có, nếu không thì bản đã công bố mới nhất. */
const defaultVersionOf = (workflow: WorkflowSummary): number | null => workflow.draftVersion ?? (workflow.currentVersion > 0 ? workflow.currentVersion : null);

/**
 * `/account/workflows` — "Cài đặt workflow" của tôi (menu cá nhân). Workflow là RIÊNG TƯ theo chủ: danh sách chỉ có workflow của tôi, kể cả Admin.
 * Không có trình soạn thảo: sửa workflow = sửa file JSON rồi tải bản mới; mỗi bản công bố là bất biến.
 */
const AccountWorkflowsScreen = () => {
  const api = useCrmApi();
  const { data: workflows } = useWorkflows();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const target = workflows.find((item) => item.id === targetId) ?? null;

  const upload = useMutation({
    mutationFn: async (file: File): Promise<{ fileName: string; result: WorkflowUploadResult }> => {
      // File quá lớn bị chặn trước khi đọc vào bộ nhớ; cùng thông điệp với luật của backend.
      if (file.size > WORKFLOW_LIMITS.maxFileBytes) {
        return { fileName: file.name, result: { ok: false, code: 'WORKFLOW_VALIDATION_FAILED', httpStatus: 422, errors: [{ path: '', message: 'File vượt quá 2 MB.' }] } };
      }
      // Đọc dạng chữ: nội dung file chỉ được hiển thị qua React, không bao giờ gán HTML thô.
      const text = await file.text();
      const result = targetId ? await api.uploadWorkflowVersion(targetId, text, file.name) : await api.uploadWorkflow(text, file.name);
      return { fileName: file.name, result };
    },
    onSuccess: ({ fileName, result }) => {
      if (result.ok) {
        setFailure(null);
        setSelection({ workflowId: result.preview.workflowId, version: result.preview.version, fileName });
        setTargetId(null);
        toast.success('Đã tải lên bản nháp. Xem trước rồi bấm Công bố để dùng.');
        return;
      }
      setSelection(null);
      setFailure({ fileName, httpStatus: result.httpStatus, errors: result.errors, hint: 'hint' in result ? result.hint : undefined });
    },
    onError: () => toast.error('Không đọc được file. Hãy thử lại.'),
  });

  const publish = useMutation({
    mutationFn: ({ workflowId, version }: { workflowId: string; version: number }) => api.publishWorkflow(workflowId, version),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setSelection((current) => (current ? { ...current, version: result.data.version.version } : current));
      toast.success(`Đã công bố phiên bản ${result.data.version.version}. Bản này đã bị khóa.`);
    },
  });

  const archive = useMutation({
    mutationFn: (workflowId: string) => api.archiveWorkflow(workflowId),
    onSuccess: (result) => (result.ok ? toast.success('Đã lưu trữ workflow. Khách đang chạy vẫn giữ tiến độ.') : toast.error(result.error.message)),
  });

  const runConfirm = () => {
    if (!confirm) return;
    const action = confirm;
    setConfirm(null);
    if (action.kind === 'publish') publish.mutate({ workflowId: action.workflowId, version: action.version });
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
          version={selection.version}
          fileName={selection.fileName}
          isBusy={publish.isPending}
          onSelectVersion={(version) => setSelection({ ...selection, version, fileName: null })}
          onPublish={() => {
            const name = workflows.find((item) => item.id === selection.workflowId)?.name ?? '';
            setConfirm({ kind: 'publish', workflowId: selection.workflowId, version: selection.version, name });
          }}
          onClose={() => setSelection(null)}
        />
      )}

      <section aria-labelledby="wf-list-title" className="space-y-3">
        <h2 id="wf-list-title" className={CARD_TITLE_CLASS}>
          Workflow của tôi ({workflows.length})
        </h2>
        {workflows.length === 0 ? (
          <div className={`${CARD_CLASS} p-6 text-center`} data-testid="wf-empty">
            <p className="text-theme-sm font-medium text-gray-800 dark:text-white/90">Bạn chưa có workflow nào.</p>
            <p className={`${MUTED_TEXT_CLASS} mt-1`}>Tải file mẫu về, thử tải lên để xem trước. Có tài liệu quy trình riêng thì nhờ AI chuyển sang JSON bằng prompt ở trên.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {workflows.map((workflow) => {
              const status = STATUS_PRESENTATION[workflow.status];
              const previewVersion = defaultVersionOf(workflow);
              return (
                <li key={workflow.id} className={`${CARD_CLASS} p-4`} data-testid="wf-row">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-words text-base font-semibold text-gray-800 dark:text-white/90">{workflow.name}</h3>
                        <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS[status.tone]}`}>{status.label}</span>
                        {workflow.draftVersion !== null && workflow.status !== 'DRAFT' && (
                          <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.warning}`}>Có bản nháp v{workflow.draftVersion}</span>
                        )}
                      </div>
                      <p className={`${MUTED_TEXT_CLASS} mt-1`}>
                        {workflow.currentVersion > 0 ? `Phiên bản hiện tại v${workflow.currentVersion}` : 'Chưa công bố'} · {workflow.nodeCount} nút · {workflow.watchingCount} khách đang chạy · cập nhật {formatDate(workflow.updatedAt)}
                      </p>
                      {workflow.warnings.length > 0 && <p className="mt-1 text-theme-xs text-warning-700 dark:text-warning-500">{workflow.warnings.length} cảnh báo trong file</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {previewVersion !== null && (
                        <button
                          type="button"
                          className={BUTTON_OUTLINE_CLASS}
                          aria-label={`Xem ${workflow.name}`}
                          onClick={() => {
                            setFailure(null);
                            setSelection({ workflowId: workflow.id, version: previewVersion, fileName: null });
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
            ? `Công bố v${confirm.version} của "${confirm.name}": sau khi công bố, bản này bị khóa vĩnh viễn và không sửa được nữa. Muốn đổi nội dung phải tải lên bản mới.`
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

/**
 * "Hành động hàng loạt" của bảng khách (02 §4.2, `POST /crm/customer-bulk-operations`):
 * đổi tình trạng, gắn thẻ, thêm thành viên nhóm chăm sóc (Quản lý/Quản trị; v1.0.5: chỉ MEMBER, không đặt/đổi người chăm sóc chính), XÓA khách (FR-31: luôn hiện; Quản trị hoặc người tạo khách mới xóa được, khách không đủ quyền nằm trong `failed[]` INSUFFICIENT_ROLE),
 * xuất CSV các dòng đã chọn (chỉ khi bật mock xuất file, M8), và hai hành động workflow CSKH: "Gán workflow", "Bật/Tắt watch" (hộp xác nhận rồi báo cáo THEO TỪNG KHÁCH, xem `BulkWorkflowFlow`).
 * Backend xử lý đồng bộ, mỗi khách một transaction: khách lỗi không kéo khách khác (trả `succeeded` + `failed`).
 */
import { useState } from 'react';
import { CheckSquare, X } from 'lucide-react';
import { canBulkAssign, canExportCustomers, useCatalogs, useCrmActor, useCrmApi, type BulkResult, type CustomerListItem } from '@crm/api';
import { useCustomerExport } from '@crm/api/mockHooks';
import { CareTeamInvitePicker } from '@crm/components/CareTeamInvitePicker';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { DeleteReasonDialog } from '@crm/components/DeleteReasonDialog';
import { CRM_FEATURE_FLAGS } from '@crm/config/featureFlags';
import { BULK_DELETE_LIMIT, describeDeleteBatchError } from '@crm/lib/customerDeletion';
import { describeCareTeamError, isDroppedStatus } from '@crm/lib/customerRules';
import { downloadCsv } from '@crm/lib/csv';
import { BUTTON_PRIMARY_CLASS, DANGER_BUTTON_CLASS, FILTER_INPUT_CLASS } from '@crm/lib/uiClasses';
import { useCrmActions } from '@crm/store';
import { MAX_BULK_SIZE } from '@crm/api/workflowWrite';
import { BulkAssignResultDialog } from './BulkAssignResultDialog';
import { BulkWorkflowFlow, type BulkWorkflowMode } from './BulkWorkflowFlow';

export type BulkKind = '' | 'CHANGE_STATUS' | 'ADD_TAGS' | 'ASSIGN' | 'DELETE' | 'EXPORT' | 'ASSIGN_WORKFLOW' | 'SET_WATCH';

/** Hai hành động workflow CSKH (màn hẹp/mobile chỉ hiện hai hành động này). */
export const WORKFLOW_BULK_KINDS: readonly BulkKind[] = ['ASSIGN_WORKFLOW', 'SET_WATCH'];

interface BulkActionBarProps {
  selectedIds: string[];
  onClear: () => void;
  /** Bỏ chọn riêng các khách này (vd khách đã xóa thành công; khách lỗi vẫn được giữ chọn). */
  onDeselect: (customerIds: string[]) => void;
  /**
   * Có khách xóa lỗi: báo kết quả theo từng khách cho CẤP DANH SÁCH hiển thị (hộp kết quả không nằm trong thanh này vì thanh có thể
   * biến mất khi mọi khách còn lại đều đã bị bỏ chọn).
   */
  onDeleteResult: (result: BulkResult) => void;
  /** Dòng khách (từ các trang đã tải) của khách đã chọn: Hoàn tác đổi tình trạng, xét quyền Xóa, tên khách trong kết quả. */
  getCustomer: (customerId: string) => CustomerListItem | undefined;
  /** Giới hạn các hành động hiện ra (mặc định: tất cả). Mobile truyền `WORKFLOW_BULK_KINDS` để chỉ có hai hành động workflow. */
  kinds?: readonly BulkKind[];
}

/** Lý do khách lỗi của đổi tình trạng/gắn thẻ (thêm thành viên có bảng riêng: `describeCareTeamError`). */
const ERROR_NOTES: Record<string, string> = {
  CUSTOMER_NOT_FOUND: 'không còn trong phạm vi của bạn',
  CARE_TEAM_ACTION_FORBIDDEN: 'bạn không có quyền với khách này',
  VALIDATION_FAILED: 'dữ liệu không hợp lệ (vd vượt 30 thẻ/khách)',
};

export const BulkActionBar = ({ selectedIds, onClear, onDeselect, onDeleteResult, getCustomer, kinds }: BulkActionBarProps) => {
  const api = useCrmApi();
  const actor = useCrmActor();
  const exportCustomers = useCustomerExport();
  const { catalogs } = useCatalogs();
  const { showToast } = useCrmActions();
  const [selectedKind, setSelectedKind] = useState<BulkKind>('');
  const [value, setValue] = useState('');
  // v1.0.5: người để thêm (MEMBER) chọn nhiều qua bộ chọn `care-team-invitees` (không gắn khách cụ thể); chỉ mount (truy vấn) khi chọn hành động ASSIGN.
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [assignResult, setAssignResult] = useState<BulkResult | null>(null);
  const [isConfirmingDrop, setIsConfirmingDrop] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** Hành động watch: bật hay tắt (chọn ở ô thứ hai, bắt buộc trước khi Áp dụng). */
  const [watchChoice, setWatchChoice] = useState<'' | 'on' | 'off'>('');
  const [workflowMode, setWorkflowMode] = useState<BulkWorkflowMode | null>(null);
  const allows = (candidate: BulkKind) => !kinds || kinds.includes(candidate);
  const kind: BulkKind = selectedKind;
  const isOverDeleteLimit = kind === 'DELETE' && selectedIds.length > BULK_DELETE_LIMIT;
  const needsValue = kind === 'CHANGE_STATUS' || kind === 'ADD_TAGS';
  const isWorkflowKind = kind === 'ASSIGN_WORKFLOW' || kind === 'SET_WATCH';
  const isOverWorkflowLimit = isWorkflowKind && selectedIds.length > MAX_BULK_SIZE;
  const isMissingInput = (needsValue && !value) || (kind === 'ASSIGN' && memberIds.length === 0) || (kind === 'SET_WATCH' && !watchChoice);
  const canExport = canExportCustomers(actor.role) && CRM_FEATURE_FLAGS.isMockImportExportEnabled;

  const valueOptions =
    kind === 'CHANGE_STATUS'
      ? catalogs.statuses.filter((status) => status.isActive).map((status) => ({ value: status.id, label: status.label }))
      : kind === 'ADD_TAGS'
        ? catalogs.tags.filter((tag) => tag.isActive).map((tag) => ({ value: tag.id, label: `#${tag.name}` }))
        : [];

  const finish = () => {
    setSelectedKind('');
    setValue('');
    setMemberIds([]);
    setWatchChoice('');
    onClear();
  };

  /** Hoàn tác đổi tình trạng hàng loạt: trả từng khách về tình trạng cũ (gom theo tình trạng). */
  const undoStatusChange = async (previousStatusIds: Record<string, string>) => {
    const byStatus = new Map<string, string[]>();
    Object.entries(previousStatusIds).forEach(([customerId, statusId]) => byStatus.set(statusId, [...(byStatus.get(statusId) ?? []), customerId]));
    const results = await Promise.all([...byStatus].map(([statusId, customerIds]) => api.bulkOperation({ type: 'CHANGE_STATUS', customerIds, statusId })));
    const failedResult = results.find((result) => !result.ok);
    showToast(failedResult && !failedResult.ok ? { type: 'error', title: failedResult.error.message } : { title: `Đã hoàn tác ${Object.keys(previousStatusIds).length} khách` });
  };

  const run = async () => {
    setIsRunning(true);
    const previousStatusIds: Record<string, string> = {};
    selectedIds.forEach((id) => {
      const statusId = getCustomer(id)?.status.id;
      if (statusId) previousStatusIds[id] = statusId;
    });
    const result =
      kind === 'CHANGE_STATUS'
        ? await api.bulkOperation({ type: 'CHANGE_STATUS', customerIds: selectedIds, statusId: value })
        : kind === 'ADD_TAGS'
          ? await api.bulkOperation({ type: 'ADD_TAGS', customerIds: selectedIds, tagIds: [value] })
          : await api.bulkOperation({ type: 'ASSIGN', customerIds: selectedIds, memberIds });
    setIsRunning(false);
    if (!result.ok) {
      showToast({ type: 'error', title: result.error.message });
      return;
    }
    const { succeeded, failed } = result.data;
    const describeFailure = (errorCode: string) => (kind === 'ASSIGN' ? describeCareTeamError(errorCode) : ERROR_NOTES[errorCode]);
    const failedReasons = [...new Set(failed.map((item) => describeFailure(item.errorCode)).filter(Boolean))];
    const notes = failed.length > 0 ? [`${failed.length} khách không áp dụng được${failedReasons.length > 0 ? ` (${failedReasons.join('; ')})` : ''}`] : [];
    const undoable = Object.fromEntries(Object.entries(previousStatusIds).filter(([id]) => succeeded.includes(id)));
    showToast({
      type: succeeded.length === 0 ? 'error' : 'success',
      title: `Đã áp dụng cho ${succeeded.length} khách`,
      message: notes.length > 0 ? `${notes.join('; ')}.` : undefined,
      action: kind === 'CHANGE_STATUS' && Object.keys(undoable).length > 0 ? { label: 'Hoàn tác', onClick: () => void undoStatusChange(undoable) } : undefined,
      durationMs: kind === 'CHANGE_STATUS' ? 8000 : undefined,
    });
    if (failed.length === 0) {
      finish();
      return;
    }
    if (kind === 'ASSIGN') {
      // Khách đã thêm xong thì bỏ chọn; khách lỗi vẫn được giữ chọn (kèm kết quả theo từng khách) để xử lý tiếp, vd đặt người chăm sóc chính rồi thử lại.
      onDeselect(succeeded);
      setAssignResult(result.data);
    }
  };

  const apply = () => {
    if (!kind || isMissingInput || isRunning || isOverDeleteLimit || isOverWorkflowLimit) return;
    if (kind === 'ASSIGN_WORKFLOW') {
      setWorkflowMode('ASSIGN_WORKFLOW');
      return;
    }
    if (kind === 'SET_WATCH') {
      setWorkflowMode(watchChoice === 'on' ? 'WATCH_ON' : 'WATCH_OFF');
      return;
    }
    if (kind === 'DELETE') {
      setDeleteError(null);
      setIsDeleteOpen(true);
      return;
    }
    if (kind === 'EXPORT') {
      const result = exportCustomers({ listGroup: 'ALL', customerIds: selectedIds, limit: selectedIds.length });
      if (!result.ok) {
        showToast({ type: 'error', title: result.error.message });
        return;
      }
      const file = result.data;
      downloadCsv(file.fileName, file.content);
      showToast({ title: `Đã xuất ${file.rowCount} khách ra CSV (dữ liệu mẫu)`, message: 'CCCD chỉ ghi 4 số cuối.' });
      return;
    }
    // Chuyển nhiều khách sang nhóm "Bỏ" phải xác nhận như ở màn chi tiết (02 §5).
    if (kind === 'CHANGE_STATUS' && isDroppedStatus(catalogs.statuses.find((status) => status.id === value))) {
      setIsConfirmingDrop(true);
      return;
    }
    void run();
  };

  /** Xóa mềm các khách đã chọn với một lý do chung; kết quả theo từng khách, khách lỗi vẫn được giữ chọn. */
  const runDelete = async (reason: string) => {
    setIsRunning(true);
    setDeleteError(null);
    const result = await api.bulkOperation({ type: 'DELETE', customerIds: selectedIds, reason });
    setIsRunning(false);
    if (!result.ok) {
      // Lỗi cả lô (vd quá 200 khách, lý do không hợp lệ): giữ hộp mở với lý do đã nhập để sửa/thử lại.
      setDeleteError(describeDeleteBatchError(result.error));
      return;
    }
    const { succeeded, failed } = result.data;
    setIsDeleteOpen(false);
    showToast({
      type: succeeded.length === 0 ? 'error' : 'success',
      title: `Đã xóa ${succeeded.length} khách${failed.length > 0 ? `, ${failed.length} khách không xóa được` : ''}`,
      message: succeeded.length > 0 ? 'Quản trị có thể khôi phục ở màn "Khách đã xóa".' : undefined,
    });
    if (failed.length === 0) {
      finish();
      return;
    }
    // Bỏ chọn khách đã xóa và khách không còn trong phạm vi (CUSTOMER_NOT_FOUND: không tồn tại/ngoài phạm vi, sẽ không có hàng nào); khách lỗi khác vẫn được giữ chọn.
    onDeselect([...succeeded, ...failed.filter((item) => item.errorCode === 'CUSTOMER_NOT_FOUND').map((item) => item.customerId)]);
    setSelectedKind('');
    onDeleteResult(result.data);
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-brand-100 bg-brand-50 p-3 sm:flex-row sm:flex-wrap sm:items-center dark:border-brand-500/25 dark:bg-brand-500/10">
      <span className="flex items-center gap-2 text-theme-sm font-medium text-brand-600 dark:text-brand-400">
        <CheckSquare size={16} aria-hidden="true" />
        Đã chọn {selectedIds.length} khách
      </span>
      <label htmlFor="bulk-action" className="sr-only">
        Hành động hàng loạt
      </label>
      <select
        id="bulk-action"
        value={kind}
        onChange={(event) => {
          setSelectedKind(event.target.value as BulkKind);
          setValue('');
          setMemberIds([]);
          setWatchChoice('');
        }}
        className={`${FILTER_INPUT_CLASS} dark:[color-scheme:dark]`}
      >
        <option value="">Hành động hàng loạt…</option>
        {allows('CHANGE_STATUS') && <option value="CHANGE_STATUS">Đổi tình trạng</option>}
        {allows('ADD_TAGS') && <option value="ADD_TAGS">Gắn thẻ</option>}
        {canBulkAssign(actor.role) && allows('ASSIGN') && <option value="ASSIGN">Thêm thành viên</option>}
        {allows('DELETE') && <option value="DELETE">Xóa</option>}
        {canExport && allows('EXPORT') && <option value="EXPORT">Xuất CSV các dòng đã chọn</option>}
        {allows('ASSIGN_WORKFLOW') && <option value="ASSIGN_WORKFLOW">Gán workflow</option>}
        {allows('SET_WATCH') && <option value="SET_WATCH">Bật/Tắt watch</option>}
      </select>
      {kind === 'SET_WATCH' && (
        <select value={watchChoice} onChange={(event) => setWatchChoice(event.target.value as '' | 'on' | 'off')} aria-label="Bật hay tắt watch" className={`${FILTER_INPUT_CLASS} dark:[color-scheme:dark]`}>
          <option value="">— Chọn —</option>
          <option value="on">Bật watch</option>
          <option value="off">Tắt watch</option>
        </select>
      )}
      {needsValue && (
        <select value={value} onChange={(event) => setValue(event.target.value)} aria-label="Giá trị áp dụng" className={`${FILTER_INPUT_CLASS} dark:[color-scheme:dark]`}>
          <option value="">— Chọn —</option>
          {valueOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
      {kind === 'ASSIGN' && (
        <div className="basis-full rounded-xl border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-gray-900">
          <p className="mb-2 text-theme-xs text-gray-500 dark:text-gray-400">
            Chọn người sẽ được thêm làm thành viên phụ của {selectedIds.length} khách đã chọn. Không đặt/đổi người chăm sóc chính ở đây; khách chưa có người chăm sóc chính sẽ được báo riêng.
          </p>
          <CareTeamInvitePicker idPrefix="bulk-invite" selectedIds={memberIds} onSelectedChange={setMemberIds} />
        </div>
      )}
      {isOverDeleteLimit && (
        <p role="alert" className="text-theme-xs font-medium text-error-600 dark:text-error-400">
          Mỗi lần chỉ xóa tối đa {BULK_DELETE_LIMIT} khách; bạn đang chọn {selectedIds.length}. Hãy bỏ bớt khách đã chọn.
        </p>
      )}
      {isOverWorkflowLimit && (
        <p role="alert" className="text-theme-xs font-medium text-error-600 dark:text-error-400">
          Mỗi lần chỉ áp dụng tối đa {MAX_BULK_SIZE} khách; bạn đang chọn {selectedIds.length}. Hãy bỏ bớt khách đã chọn.
        </p>
      )}
      <button type="button" onClick={apply} disabled={!kind || isMissingInput || isRunning || isOverDeleteLimit || isOverWorkflowLimit} className={`${kind === 'DELETE' ? DANGER_BUTTON_CLASS : BUTTON_PRIMARY_CLASS} h-10`}>
        {kind === 'DELETE' ? 'Xóa' : isRunning ? 'Đang áp dụng…' : 'Áp dụng'}
      </button>
      <button type="button" onClick={onClear} className="inline-flex items-center gap-1 text-theme-xs font-medium text-gray-600 hover:text-gray-800 sm:ml-auto dark:text-gray-400">
        <X size={14} aria-hidden="true" />
        Bỏ chọn
      </button>
      <DeleteReasonDialog
        isOpen={isDeleteOpen}
        title={`Xóa ${selectedIds.length} khách?`}
        description={
          <>
            <p>
              <strong>{selectedIds.length} khách</strong> sẽ bị xóa khỏi mọi danh sách (xóa mềm). Quản trị có thể khôi phục hoặc xóa vĩnh viễn ở màn "Khách đã xóa".
            </p>
            <p className="mt-2">Hệ thống kiểm quyền từng khách: chỉ Quản trị hoặc người tạo khách mới xóa được. Khách do người khác tạo sẽ bị từ chối và được báo riêng, các khách còn lại vẫn được xóa.</p>
          </>
        }
        confirmLabel={`Xóa ${selectedIds.length} khách`}
        isSubmitting={isRunning}
        error={deleteError}
        onCancel={() => setIsDeleteOpen(false)}
        onConfirm={(reason) => void runDelete(reason)}
      />
      <BulkWorkflowFlow
        mode={workflowMode}
        selectedIds={selectedIds}
        getCustomerName={(customerId) => getCustomer(customerId)?.fullName ?? 'Khách không rõ'}
        onCancel={() => setWorkflowMode(null)}
        onFinished={(succeeded, hasSkipped) => {
          // Không khách nào bị bỏ qua: xong việc, xóa chọn. Có khách bị bỏ qua: bỏ chọn khách đã xử lý, giữ khách bị bỏ qua để người dùng xem lại.
          if (hasSkipped) onDeselect(succeeded);
          else finish();
        }}
      />
      <BulkAssignResultDialog result={assignResult} getCustomerName={(customerId) => getCustomer(customerId)?.fullName ?? 'Khách không rõ'} onClose={() => setAssignResult(null)} />
      <ConfirmDialog
        isOpen={isConfirmingDrop}
        tone="danger"
        title="Chuyển sang danh sách Bỏ?"
        description={`${selectedIds.length} khách sẽ chuyển sang tình trạng thuộc danh sách Bỏ. Bạn có thể Hoàn tác ngay sau đó.`}
        confirmLabel="Chuyển sang Bỏ"
        onCancel={() => setIsConfirmingDrop(false)}
        onConfirm={() => {
          setIsConfirmingDrop(false);
          void run();
        }}
      />
    </div>
  );
};

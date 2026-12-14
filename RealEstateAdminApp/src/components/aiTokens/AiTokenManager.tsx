import { useState } from 'react';
import toast from 'react-hot-toast';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS } from '@crm/lib/uiClasses';
import { TableSkeletonRows } from '../common/TableSkeletonRows';
import { describeAgentTokenError, useAgentCredentialActions, useAgentCredentials } from '../../hooks/useAgentCredentials';
import type { IssuedToken } from '../../hooks/useAgentCredentials';
import { MAX_AGENT_TOKENS_PER_OWNER } from '../../types/agentCredential';
import type { AgentCredential, AgentTokenOwnerRef } from '../../types/agentCredential';
import { AiTokenFormModal } from './AiTokenFormModal';
import type { AiTokenFormData } from './AiTokenFormModal';
import { IssuedTokenDialog } from './IssuedTokenDialog';
import { SCOPE_INFO, TOKEN_STATUS_PRESENTATION, deriveTokenStatus, expiryToIso } from './aiTokenLabels';

type PendingAction = { kind: 'rotate' | 'delete'; credential: AgentCredential };

const formatDateTime = (value: string | null, empty: string): string => (value ? new Date(value).toLocaleString('vi-VN') : empty);

const outlineButton =
  'rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5';
const headerClass = 'px-5 py-3 text-xs font-semibold uppercase text-gray-500 dark:text-gray-400';
const cellClass = 'block px-4 py-1.5 text-sm text-gray-600 before:mr-2 before:text-xs before:font-semibold before:uppercase before:text-gray-400 before:content-[attr(data-label)] md:table-cell md:px-5 md:py-4 md:before:content-none dark:text-gray-300';

interface Props {
  /** Đích của API: chính mình hoặc một tài khoản khác (Admin). */
  owner: AgentTokenOwnerRef;
}

/**
 * Bảng quản lý token AI của MỘT tài khoản — dùng chung cho `/account/ai-tokens` (owner = me) và `/users/:id/ai-tokens` (Admin xem hộ).
 * Bảng chỉ một DOM: từ màn hẹp trở xuống mỗi dòng thành thẻ để không phải nhân đôi nội dung cho mobile.
 */
export const AiTokenManager: React.FC<Props> = ({ owner }) => {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AgentCredential | null>(null);
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);

  const { data, isLoading, isError, error, refetch } = useAgentCredentials(owner);
  const actions = useAgentCredentialActions(owner, {
    onIssued: setIssued,
    onError: (message) => toast.error(message),
    onSuccess: (message) => toast.success(message),
  });

  const tokens = data?.data ?? [];
  const isFull = tokens.length >= MAX_AGENT_TOKENS_PER_OWNER;

  const openCreate = () => {
    setEditing(null);
    actions.create.reset();
    setFormOpen(true);
  };
  const openEdit = (credential: AgentCredential) => {
    setEditing(credential);
    setFormOpen(true);
  };

  const submitForm = (form: AiTokenFormData) => {
    if (editing) {
      actions.update.mutate(
        {
          id: editing._id,
          payload: { name: form.name, description: form.description, scopes: form.scopes, expiresAt: expiryToIso(form.expiresOn) ?? null },
        },
        { onSuccess: () => setFormOpen(false) },
      );
      return;
    }
    actions.create.mutate(
      { name: form.name, description: form.description || undefined, scopes: form.scopes, expiresAt: expiryToIso(form.expiresOn) },
      { onSuccess: () => setFormOpen(false) },
    );
  };

  const confirmPending = () => {
    if (!pending) return;
    const { kind, credential } = pending;
    setPending(null);
    if (kind === 'rotate') actions.rotate.mutate(credential._id);
    else actions.remove.mutate(credential._id);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-500 dark:text-gray-400" data-testid="ai-token-count">
          {isLoading ? 'Đang tải token…' : `${tokens.length}/${MAX_AGENT_TOKENS_PER_OWNER} token`}
        </p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void refetch()} className={outlineButton}>
            Tải lại
          </button>
          <button
            type="button"
            onClick={openCreate}
            disabled={isLoading || isFull}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Tạo token
          </button>
        </div>
      </div>
      {isFull && (
        <p role="status" className="rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-500">
          Đã đủ {MAX_AGENT_TOKENS_PER_OWNER} token, là mức tối đa cho mỗi tài khoản. Hãy xóa token không dùng nữa trước khi tạo token mới.
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-dark">
        <table className="block w-full md:table">
          <thead className="hidden md:table-header-group">
            <tr className="border-b border-gray-100 text-left dark:border-gray-800">
              <th className={headerClass}>Tên</th>
              <th className={headerClass}>Quyền (scope)</th>
              <th className={headerClass}>Trạng thái</th>
              <th className={headerClass}>Dùng lần cuối</th>
              <th className={headerClass}>Hết hạn</th>
              <th className={`${headerClass} text-right`}>Hành động</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {isLoading ? (
              <TableSkeletonRows columnCount={6} />
            ) : isError ? (
              <tr className="block md:table-row">
                <td colSpan={6} className="block px-5 py-10 text-center text-sm text-gray-500 md:table-cell">
                  {describeAgentTokenError(error, 'Không thể tải danh sách token.')}{' '}
                  <button onClick={() => void refetch()} className="text-brand-500 underline">
                    Thử lại
                  </button>
                </td>
              </tr>
            ) : tokens.length === 0 ? (
              <tr className="block md:table-row">
                <td colSpan={6} className="block px-5 py-10 text-center text-sm text-gray-500 md:table-cell">
                  Chưa có token nào. Bấm &quot;Tạo token&quot; để cấp token cho agent AI của bạn.
                </td>
              </tr>
            ) : (
              tokens.map((row) => {
                const status = TOKEN_STATUS_PRESENTATION[deriveTokenStatus(row)];
                const isActive = row.status === 'ACTIVE';
                return (
                  <tr key={row._id} className="block border-b border-gray-100 py-3 last:border-0 md:table-row md:py-0 dark:border-gray-800">
                    <td className="block px-4 py-1.5 md:table-cell md:px-5 md:py-4">
                      <p className="text-sm font-medium text-gray-800 dark:text-white">{row.name}</p>
                      <p className="mt-0.5 font-mono text-xs text-gray-500 dark:text-gray-400">{row.tokenPrefix}…</p>
                    </td>
                    <td className="block px-4 py-1.5 md:table-cell md:px-5 md:py-4">
                      <ul className="flex flex-wrap gap-1.5" aria-label={`Quyền của ${row.name}`}>
                        {row.scopes.map((scope) => (
                          <li key={scope} className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.gray}`}>
                            {SCOPE_INFO[scope]?.label ?? scope}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="block px-4 py-1.5 md:table-cell md:px-5 md:py-4">
                      <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS[status.tone]}`}>{status.label}</span>
                    </td>
                    <td className={cellClass} data-label="Dùng lần cuối">
                      {formatDateTime(row.lastUsedAt, 'Chưa dùng')}
                    </td>
                    <td className={cellClass} data-label="Hết hạn">
                      {formatDateTime(row.expiresAt, 'Không hết hạn')}
                    </td>
                    <td className="block px-4 py-1.5 md:table-cell md:px-5 md:py-4">
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        <button type="button" onClick={() => openEdit(row)} aria-label={`Sửa ${row.name}`} className={outlineButton}>
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => setPending({ kind: 'rotate', credential: row })}
                          disabled={actions.rotate.isPending}
                          aria-label={`Xoay vòng token ${row.name}`}
                          className={outlineButton}
                        >
                          Xoay vòng
                        </button>
                        <button
                          type="button"
                          onClick={() => actions.toggle.mutate({ id: row._id, enabled: !isActive })}
                          aria-label={`${isActive ? 'Tắt' : 'Bật'} ${row.name}`}
                          className={outlineButton}
                        >
                          {isActive ? 'Tắt' : 'Bật'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPending({ kind: 'delete', credential: row })}
                          aria-label={`Xóa ${row.name}`}
                          className="rounded-lg bg-error-500/10 px-3 py-1.5 text-xs font-medium text-error-600 hover:bg-error-500/20 dark:text-error-500"
                        >
                          Xóa
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <AiTokenFormModal
        isOpen={formOpen}
        editing={editing}
        isSubmitting={actions.create.isPending || actions.update.isPending}
        onSubmit={submitForm}
        onClose={() => setFormOpen(false)}
      />

      <ConfirmDialog
        isOpen={pending !== null}
        title={pending?.kind === 'rotate' ? 'Xoay vòng token?' : 'Xóa token?'}
        description={
          pending?.kind === 'rotate'
            ? `Token hiện tại của "${pending.credential.name}" hết hiệu lực ngay. Agent phải dùng token mới, token mới chỉ hiện một lần.`
            : `"${pending?.credential.name}" sẽ bị xóa và không thể khôi phục. Agent đang dùng token này sẽ mất quyền truy cập ngay.`
        }
        confirmLabel={pending?.kind === 'rotate' ? 'Xoay vòng' : 'Xóa token'}
        tone={pending?.kind === 'delete' ? 'danger' : 'primary'}
        onConfirm={confirmPending}
        onCancel={() => setPending(null)}
      />

      <IssuedTokenDialog issued={issued} onClose={() => setIssued(null)} />
    </div>
  );
};

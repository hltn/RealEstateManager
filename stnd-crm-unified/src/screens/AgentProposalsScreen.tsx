import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Modal } from '../components/ui/modal';
import { Pagination } from '../components/common/Pagination';
import { TableSkeletonRows } from '../components/common/TableSkeletonRows';
import { buildCrmPath, isValidCustomerId } from '@crm/routes';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS, FILTER_INPUT_CLASS, FORM_LABEL_CLASS, MODAL_INPUT_CLASS } from '@crm/lib/uiClasses';
import { confirmAgentProposal, fetchAgentProposals, rejectAgentProposal } from '../api/agentProposals.api';
import { AGENT_PROPOSAL_KINDS, AGENT_PROPOSAL_STATUSES } from '../types/agentProposal';
import type { AgentProposal, AgentProposalKind, AgentProposalStatus } from '../types/agentProposal';
import { DEFAULT_PAGE_SIZE } from '../types/pagination';
import type { PaginatedResponse } from '../types/pagination';
import {
  FAILED_PROPOSAL_HINT,
  KIND_LABELS,
  STATUS_LABELS,
  describeChange,
  describeDecisionError,
  describeFailure,
  formatVnTime,
} from '../utils/agentProposalText';
import type { DecisionAction } from '../utils/agentProposalText';

const STATUS_TONE: Record<AgentProposalStatus, keyof typeof CHIP_TONE_CLASS> = {
  PENDING: 'warning',
  CONFIRMED: 'success',
  REJECTED: 'gray',
  EXPIRED: 'gray',
  FAILED: 'error',
};

/** Giá trị "Tất cả" của ô lọc trạng thái (không gửi `status` lên backend). */
const ALL_STATUSES = 'ALL';
const REJECT_REASON_MAX = 500;
/** Gốc khóa cache của mọi truy vấn đề xuất (danh sách, huy hiệu sidebar, thông báo ở màn khách) để một lần invalidate làm mới tất cả. */
const PROPOSALS_ROOT_KEY = ['agent-proposals'] as const;
const LIST_KEY = [...PROPOSALS_ROOT_KEY, 'list'] as const;

type ProposalPage = PaginatedResponse<AgentProposal>;
type ListSnapshot = ReadonlyArray<readonly [readonly unknown[], ProposalPage | undefined]>;

interface DecisionVariables {
  id: string;
  action: DecisionAction;
  reason?: string;
}

const headerClass = 'px-5 py-3 text-xs font-semibold uppercase text-gray-500 dark:text-gray-400';
const COLUMN_COUNT = 6;

const AgentProposalsScreen: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState<AgentProposalStatus | typeof ALL_STATUSES>('PENDING');
  const [kind, setKind] = useState<AgentProposalKind | ''>('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [rejecting, setRejecting] = useState<AgentProposal | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Id rác trên URL bị bỏ qua thay vì gửi lên backend (sẽ bị 400).
  const rawCustomerId = searchParams.get('customerId');
  const customerId = isValidCustomerId(rawCustomerId) ? rawCustomerId : undefined;

  const params = {
    status: status === ALL_STATUSES ? undefined : status,
    kind: kind || undefined,
    customerId,
    page,
    limit,
  };
  const { data, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey: [...LIST_KEY, params],
    queryFn: ({ signal }) => fetchAgentProposals(params, signal ?? undefined),
    placeholderData: (prev) => prev,
  });

  const proposals = data?.data ?? [];
  const meta = data?.meta ?? { total: 0, page, limit, totalPages: 0 };

  // Xác nhận/từ chối dùng Optimistic UI: dòng đổi trạng thái ngay, lỗi thì hoàn về đúng ảnh chụp trước đó.
  // Sau MỌI kết cục (thành công hay lỗi) đều tải lại: lỗi nghiệp vụ nghĩa là trạng thái trên máy chủ đã khác
  // (đã xử lý ở nơi khác, hết hạn, hoặc vừa chuyển FAILED), nên danh sách cục bộ không còn đáng tin.
  const decideMutation = useMutation<AgentProposal, unknown, DecisionVariables, { previous: ListSnapshot }>({
    mutationFn: ({ id, action, reason }) => (action === 'confirm' ? confirmAgentProposal(id) : rejectAgentProposal(id, reason)),
    onMutate: async ({ id, action, reason }) => {
      await queryClient.cancelQueries({ queryKey: PROPOSALS_ROOT_KEY });
      const previous = queryClient.getQueriesData<ProposalPage>({ queryKey: LIST_KEY });
      const nextStatus: AgentProposalStatus = action === 'confirm' ? 'CONFIRMED' : 'REJECTED';
      queryClient.setQueriesData<ProposalPage>({ queryKey: LIST_KEY }, (old) =>
        old
          ? {
              ...old,
              data: old.data.map((row) =>
                row.id === id
                  ? { ...row, status: nextStatus, decidedAt: new Date().toISOString(), decisionReason: reason ?? null }
                  : row,
              ),
            }
          : old,
      );
      return { previous };
    },
    onError: (error, { action }, context) => {
      context?.previous.forEach(([key, snapshot]) => queryClient.setQueryData(key, snapshot));
      toast.error(describeDecisionError(error, action));
    },
    onSuccess: (_proposal, { action }) =>
      toast.success(action === 'confirm' ? 'Đã xác nhận đề xuất. Thay đổi đã được áp dụng.' : 'Đã từ chối đề xuất.'),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: PROPOSALS_ROOT_KEY }),
  });

  const openReject = (proposal: AgentProposal) => {
    setRejectReason('');
    setRejecting(proposal);
  };

  const submitReject = () => {
    if (!rejecting) return;
    const reason = rejectReason.trim();
    decideMutation.mutate({ id: rejecting.id, action: 'reject', reason: reason || undefined });
    setRejecting(null);
  };

  const clearCustomerFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('customerId');
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-800 dark:text-white">Đề xuất của AI</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            AI chỉ đề xuất, không tự sửa dữ liệu. Thay đổi chỉ được áp dụng khi bạn xác nhận, và ghi nhận dưới tên bạn.
          </p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          className="self-start rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5 sm:self-auto"
        >
          Tải lại
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Lọc theo trạng thái"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as AgentProposalStatus | typeof ALL_STATUSES);
            setPage(1);
          }}
          className={FILTER_INPUT_CLASS}
        >
          <option value={ALL_STATUSES}>Tất cả trạng thái</option>
          {AGENT_PROPOSAL_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          aria-label="Lọc theo loại đề xuất"
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as AgentProposalKind | '');
            setPage(1);
          }}
          className={FILTER_INPUT_CLASS}
        >
          <option value="">Tất cả loại</option>
          {AGENT_PROPOSAL_KINDS.map((value) => (
            <option key={value} value={value}>
              {KIND_LABELS[value]}
            </option>
          ))}
        </select>
        {customerId && (
          <p className="flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            Đang lọc theo một khách hàng.
            <button type="button" onClick={clearCustomerFilter} className="font-medium underline">
              Bỏ lọc
            </button>
          </p>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-dark">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px]">
            <thead>
              <tr className="border-b border-gray-100 text-left dark:border-gray-800">
                <th className={headerClass}>Loại</th>
                <th className={headerClass}>Khách hàng</th>
                <th className={headerClass}>Nếu xác nhận sẽ đổi</th>
                <th className={headerClass}>Lý do của AI</th>
                <th className={headerClass}>AI và thời gian</th>
                <th className={`${headerClass} text-right`}>Hành động</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columnCount={COLUMN_COUNT} />
              ) : isError ? (
                <tr>
                  <td colSpan={COLUMN_COUNT} className="px-5 py-10 text-center text-sm text-gray-500">
                    Không thể tải danh sách đề xuất.{' '}
                    <button onClick={() => refetch()} className="text-brand-500 underline">
                      Thử lại
                    </button>
                  </td>
                </tr>
              ) : proposals.length === 0 ? (
                <tr>
                  <td colSpan={COLUMN_COUNT} className="px-5 py-10 text-center text-sm text-gray-500">
                    {status === 'PENDING' ? 'Không có đề xuất nào đang chờ bạn xử lý.' : 'Không có đề xuất nào khớp bộ lọc.'}
                  </td>
                </tr>
              ) : (
                proposals.map((row) => {
                  const change = describeChange(row);
                  const isPending = row.status === 'PENDING';
                  return (
                    <tr key={row.id} className="border-b border-gray-100 align-top last:border-0 dark:border-gray-800">
                      <td className="px-5 py-4">
                        <p className="text-sm font-medium text-gray-800 dark:text-white">{KIND_LABELS[row.kind]}</p>
                        <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS[STATUS_TONE[row.status]]} mt-1.5`}>
                          {STATUS_LABELS[row.status]}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-sm">
                        <Link
                          to={buildCrmPath('customer_detail', row.customerId)}
                          className="font-medium text-brand-500 hover:underline dark:text-brand-400"
                        >
                          {row.customerName}
                        </Link>
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-700 dark:text-gray-300">
                        <p className="font-medium text-gray-800 dark:text-white">{change.headline}</p>
                        {change.details.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs text-gray-500 dark:text-gray-400">
                            {change.details.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        )}
                        {row.status === 'FAILED' && (
                          <p className="mt-2 text-xs text-error-600 dark:text-error-500">
                            {describeFailure(row.failureCode, row.failureMessage)} {FAILED_PROPOSAL_HINT}
                          </p>
                        )}
                        {row.status === 'REJECTED' && row.decisionReason && (
                          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">Lý do từ chối: {row.decisionReason}</p>
                        )}
                      </td>
                      <td className="max-w-xs whitespace-pre-line px-5 py-4 text-sm text-gray-600 dark:text-gray-300">{row.reason}</td>
                      <td className="px-5 py-4 text-sm text-gray-600 dark:text-gray-300">
                        <p>{row.proposedBy.displayName}</p>
                        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">Đề xuất {formatVnTime(row.createdAt)}</p>
                        {isPending && (
                          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">Hết hạn {formatVnTime(row.expiresAt)}</p>
                        )}
                        {row.decidedBy && row.decidedAt && (
                          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                            {row.decidedBy.displayName} xử lý {formatVnTime(row.decidedAt)}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-4 text-right">
                        {isPending && (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => decideMutation.mutate({ id: row.id, action: 'confirm' })}
                              aria-label={`Xác nhận đề xuất cho ${row.customerName}`}
                              className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-600"
                            >
                              Xác nhận
                            </button>
                            <button
                              type="button"
                              onClick={() => openReject(row)}
                              aria-label={`Từ chối đề xuất cho ${row.customerName}`}
                              className="rounded-lg bg-error-500/10 px-3 py-1.5 text-xs font-medium text-error-600 transition-colors hover:bg-error-500/20 dark:text-error-500"
                            >
                              Từ chối
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {!isLoading && !isError && proposals.length > 0 && (
          <div className="border-t border-gray-100 dark:border-gray-800">
            <Pagination
              meta={meta}
              onPageChange={setPage}
              onLimitChange={(next) => {
                setLimit(next);
                setPage(1);
              }}
              isDisabled={isFetching}
              itemLabel="đề xuất"
            />
          </div>
        )}
      </div>

      {/* Hộp từ chối: lý do không bắt buộc, tối đa 500 ký tự (backend chặn quá giới hạn). */}
      <Modal isOpen={rejecting !== null} onClose={() => setRejecting(null)} className="max-w-lg p-6">
        <h2 className="mb-1 text-lg font-bold text-gray-800 dark:text-white">Từ chối đề xuất?</h2>
        {rejecting && (
          <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
            {rejecting.customerName}: {rejecting.summary}
          </p>
        )}
        <label htmlFor="proposal-reject-reason" className={FORM_LABEL_CLASS}>
          Lý do (không bắt buộc)
        </label>
        <textarea
          id="proposal-reject-reason"
          value={rejectReason}
          onChange={(event) => setRejectReason(event.target.value)}
          maxLength={REJECT_REASON_MAX}
          rows={3}
          className={MODAL_INPUT_CLASS}
          placeholder="Vd: khách đã đổi ý, AI hiểu sai ngữ cảnh"
        />
        <p className="mt-1 text-right text-xs text-gray-500 dark:text-gray-400">
          {rejectReason.length}/{REJECT_REASON_MAX}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setRejecting(null)}
            className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={submitReject}
            className="rounded-lg bg-error-500 px-4 py-2 text-sm font-semibold text-white hover:bg-error-600"
          >
            Từ chối đề xuất
          </button>
        </div>
      </Modal>
    </div>
  );
};

export default AgentProposalsScreen;

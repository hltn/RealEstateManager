import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { AxiosError } from 'axios';
import { Modal } from '../components/ui/modal';
import { Pagination } from '../components/common/Pagination';
import { TableSkeletonRows } from '../components/common/TableSkeletonRows';
import { ConfirmDialog } from '@crm/components/ConfirmDialog';
import { ChoiceGroup } from '@crm/components/form/ChoiceGroup';
import { MultiChoiceChips } from '@crm/components/form/MultiChoiceChips';
import { useTeamOptions } from '@crm/api';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS, FORM_LABEL_CLASS, MODAL_INPUT_CLASS } from '@crm/lib/uiClasses';
import {
  createAgentCredential,
  fetchAgentCredentials,
  revokeAgentCredential,
  rotateAgentCredential,
} from '../api/agentCredentials.api';
import { AGENT_SCOPES } from '../types/agentCredential';
import type { AgentCredential, AgentCredentialWithToken, AgentScope } from '../types/agentCredential';
import { DEFAULT_PAGE_SIZE } from '../types/pagination';
import { PlusIcon as PlusIconRaw } from '../icons';

type SvgIcon = React.FC<React.SVGProps<SVGSVGElement>>;
const PlusIcon = PlusIconRaw as unknown as SvgIcon;

const SCOPE_LABELS: Record<AgentScope, string> = {
  READ: 'Đọc',
  WRITE_CARE_LOG: 'Ghi nhật ký',
  PROPOSE: 'Đề xuất',
};
const SCOPE_OPTIONS = AGENT_SCOPES.map((scope) => ({ value: scope, label: SCOPE_LABELS[scope] }));
const ROLE_OPTIONS = [
  { value: 'STAFF', label: 'Nhân viên (STAFF)' },
  { value: 'MANAGER', label: 'Quản lý (MANAGER)' },
] as const;

const createSchema = z.object({
  name: z.string().trim().min(1, 'Nhập tên credential').max(100, 'Tối đa 100 ký tự'),
  description: z.string().trim().max(500, 'Tối đa 500 ký tự'),
  serviceUserDisplayName: z.string().trim().min(2, 'Tối thiểu 2 ký tự').max(50, 'Tối đa 50 ký tự'),
  role: z.enum(['STAFF', 'MANAGER']),
  teamIds: z.array(z.string()),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1, 'Chọn ít nhất một nhóm tool'),
  expiresOn: z.string(),
});
type CreateFormData = z.infer<typeof createSchema>;

const EMPTY_FORM: CreateFormData = {
  name: '',
  description: '',
  serviceUserDisplayName: '',
  role: 'STAFF',
  teamIds: [],
  scopes: ['READ'],
  expiresOn: '',
};

/** Hạn dùng chọn theo NGÀY: đặt cuối ngày theo giờ máy để "hết hạn ngày X" đúng nghĩa người dùng hiểu. */
const expiryToIso = (expiresOn: string): string | undefined =>
  expiresOn ? new Date(`${expiresOn}T23:59:59`).toISOString() : undefined;

/** Token vừa cấp: chỉ sống trong state của màn, không đi vào cache React Query/localStorage/log. */
interface IssuedToken {
  credentialName: string;
  token: string;
  kind: 'create' | 'rotate';
}

type PendingAction = { kind: 'rotate' | 'revoke'; credential: AgentCredential };

const stripToken = ({ token, ...credential }: AgentCredentialWithToken): { token: string; credential: AgentCredential } => ({
  token,
  credential,
});

/** Thông báo lỗi tiếng Việt; 400/409 giữ nguyên lời backend vì nó nói rõ lý do (vd đã thu hồi, hạn dùng sai). */
const errorMessage = (error: unknown, fallback: string): string => {
  const axiosError = error as AxiosError<{ message?: string | string[] }>;
  const status = axiosError.response?.status;
  const raw = axiosError.response?.data?.message;
  const message = Array.isArray(raw) ? raw.join(', ') : raw;
  if (status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (status === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  if (status === 404) return 'Credential không còn tồn tại. Vui lòng tải lại danh sách.';
  return message || fallback;
};

const formatDateTime = (value: string | null, empty: string): string =>
  value ? new Date(value).toLocaleString('vi-VN') : empty;

const AgentCredentialsScreen: React.FC = () => {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);

  const queryKey = ['agent-credentials', page, limit] as const;
  const { data, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchAgentCredentials(page, limit, signal ?? undefined),
    placeholderData: (prev) => prev,
  });
  const teams = useTeamOptions();
  const teamOptions = (teams.data ?? []).filter((team) => team.isActive).map((team) => ({ value: team.id, label: team.name }));

  const credentials = data?.data ?? [];
  const meta = data?.meta ?? { total: 0, page, limit, totalPages: 0 };

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent-credentials'] });

  /** Hiện token một lần; reset cờ "đã sao chép" để lần cấp sau không thừa hưởng trạng thái cũ. */
  const showToken = (credentialName: string, token: string, kind: IssuedToken['kind']) => {
    setIsCopied(false);
    setIssued({ credentialName, token, kind });
  };
  const closeToken = () => {
    setIssued(null);
    setIsCopied(false);
  };

  // Token đi thẳng vào state của màn trong mutationFn rồi bị tách khỏi giá trị trả về,
  // nên không bao giờ nằm trong mutation cache của React Query (cache giữ kết quả mutation tới hết gcTime).
  const createMutation = useMutation({
    mutationFn: async (payload: Parameters<typeof createAgentCredential>[0]) => {
      const { token, credential } = stripToken(await createAgentCredential(payload));
      showToken(credential.name, token, 'create');
      return credential;
    },
    onError: (error) => toast.error(errorMessage(error, 'Không thể tạo credential.')),
    onSuccess: () => {
      setIsCreateOpen(false);
      invalidate();
    },
  });

  const rotateMutation = useMutation({
    mutationFn: async (id: string) => {
      const { token, credential } = stripToken(await rotateAgentCredential(id));
      showToken(credential.name, token, 'rotate');
      return credential;
    },
    onError: (error) => toast.error(errorMessage(error, 'Không thể xoay vòng token.')),
    onSuccess: invalidate,
  });

  // Thu hồi dùng Optimistic UI: dòng chuyển sang "Đã thu hồi" ngay, lỗi thì hoàn về.
  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeAgentCredential(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData(queryKey);
      queryClient.setQueryData(queryKey, (old: typeof data | undefined) =>
        old
          ? {
              ...old,
              data: old.data.map((row) =>
                row._id === id ? { ...row, status: 'REVOKED' as const, revokedAt: new Date().toISOString() } : row,
              ),
            }
          : old,
      );
      return { previous };
    },
    onError: (error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
      toast.error(errorMessage(error, 'Không thể thu hồi credential.'));
    },
    onSuccess: () => toast.success('Đã thu hồi credential. Token cũ không đổi được nữa.'),
    onSettled: invalidate,
  });

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm<CreateFormData>({ resolver: zodResolver(createSchema), defaultValues: EMPTY_FORM });

  const onCreateSubmit = (form: CreateFormData) => {
    createMutation.mutate({
      name: form.name,
      description: form.description || undefined,
      serviceUserDisplayName: form.serviceUserDisplayName,
      role: form.role,
      teamIds: form.teamIds.length > 0 ? form.teamIds : undefined,
      scopes: form.scopes,
      expiresAt: expiryToIso(form.expiresOn),
    });
  };

  const copyToken = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setIsCopied(true);
    } catch {
      toast.error('Không sao chép được. Hãy chọn token trong ô và sao chép thủ công.');
    }
  };

  const confirmPending = () => {
    if (!pending) return;
    const { kind, credential } = pending;
    setPending(null);
    if (kind === 'rotate') rotateMutation.mutate(credential._id);
    else revokeMutation.mutate(credential._id);
  };

  const statusOf = (row: AgentCredential): { label: string; tone: keyof typeof CHIP_TONE_CLASS } => {
    if (row.status === 'REVOKED') return { label: 'Đã thu hồi', tone: 'error' };
    if (row.expiresAt && new Date(row.expiresAt).getTime() <= new Date().getTime()) return { label: 'Hết hạn', tone: 'warning' };
    return { label: 'Hoạt động', tone: 'success' };
  };

  const headerClass = 'px-5 py-3 text-xs font-semibold uppercase text-gray-500 dark:text-gray-400';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-800 dark:text-white">Tài khoản AI</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Cấp token cho AI harness (Dify, Claude Code…) truy cập CRM qua MCP. Mỗi AI có một tài khoản dịch vụ riêng, quyền theo vai trò và nhóm như nhân viên thật.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
          >
            Tải lại
          </button>
          <button
            type="button"
            onClick={() => {
              reset(EMPTY_FORM);
              createMutation.reset();
              setIsCreateOpen(true);
            }}
            className="flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600"
          >
            <PlusIcon className="size-4" />
            Tạo tài khoản AI
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-dark">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px]">
            <thead>
              <tr className="border-b border-gray-100 text-left dark:border-gray-800">
                <th className={headerClass}>Tên</th>
                <th className={headerClass}>Tài khoản AI</th>
                <th className={headerClass}>Quyền tool</th>
                <th className={headerClass}>Trạng thái</th>
                <th className={headerClass}>Dùng lần cuối</th>
                <th className={headerClass}>Hết hạn</th>
                <th className={`${headerClass} text-right`}>Hành động</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columnCount={7} />
              ) : isError ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-gray-500">
                    Không thể tải danh sách tài khoản AI.{' '}
                    <button onClick={() => refetch()} className="text-brand-500 underline">
                      Thử lại
                    </button>
                  </td>
                </tr>
              ) : credentials.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-gray-500">
                    Chưa có tài khoản AI nào.
                  </td>
                </tr>
              ) : (
                credentials.map((row) => {
                  const status = statusOf(row);
                  const isRevoked = row.status === 'REVOKED';
                  return (
                    <tr key={row._id} className="border-b border-gray-100 last:border-0 dark:border-gray-800">
                      <td className="px-5 py-4">
                        <p className="text-sm font-medium text-gray-800 dark:text-white">{row.name}</p>
                        <p className="mt-0.5 font-mono text-xs text-gray-500 dark:text-gray-400">{row.tokenPrefix}…</p>
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-600 dark:text-gray-300">
                        <p>{row.serviceUser?.displayName ?? '—'}</p>
                        {row.serviceUser && (
                          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                            {row.serviceUser.role}
                            {row.serviceUser.teams.length > 0
                              ? ` · ${row.serviceUser.teams.map((team) => team.name).join(', ')}`
                              : ' · Chưa có nhóm'}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <ul className="flex flex-wrap gap-1.5" aria-label={`Quyền tool của ${row.name}`}>
                          {row.scopes.map((scope) => (
                            <li key={scope} className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.gray}`}>
                              {SCOPE_LABELS[scope] ?? scope}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="px-5 py-4">
                        <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS[status.tone]}`}>{status.label}</span>
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-600 dark:text-gray-300">
                        {formatDateTime(row.lastUsedAt, 'Chưa dùng')}
                        {row.lastUsedIp && <p className="mt-0.5 text-xs text-gray-500">{row.lastUsedIp}</p>}
                      </td>
                      <td className="px-5 py-4 text-sm text-gray-600 dark:text-gray-300">
                        {formatDateTime(row.expiresAt, 'Không hết hạn')}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isRevoked || rotateMutation.isPending}
                            onClick={() => setPending({ kind: 'rotate', credential: row })}
                            aria-label={`Xoay vòng token ${row.name}`}
                            className="rounded-lg bg-brand-500/10 px-3 py-1.5 text-xs font-medium text-brand-600 transition-colors hover:bg-brand-500/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-brand-400"
                          >
                            Xoay vòng
                          </button>
                          <button
                            type="button"
                            disabled={isRevoked}
                            onClick={() => setPending({ kind: 'revoke', credential: row })}
                            aria-label={`Thu hồi ${row.name}`}
                            className="rounded-lg bg-error-500/10 px-3 py-1.5 text-xs font-medium text-error-600 transition-colors hover:bg-error-500/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-error-500"
                          >
                            Thu hồi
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

        {!isLoading && !isError && credentials.length > 0 && (
          <div className="border-t border-gray-100 dark:border-gray-800">
            <Pagination
              meta={meta}
              onPageChange={setPage}
              onLimitChange={(next) => {
                setLimit(next);
                setPage(1);
              }}
              isDisabled={isFetching}
              itemLabel="tài khoản AI"
            />
          </div>
        )}
      </div>

      {/* Hộp tạo credential */}
      <Modal isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} isBackdropClosable={false} className="max-w-lg p-6">
        <h2 className="mb-4 text-lg font-bold text-gray-800 dark:text-white">Tạo tài khoản AI</h2>
        <form onSubmit={handleSubmit(onCreateSubmit)} className="space-y-4" noValidate>
          <div>
            <label htmlFor="agent-name" className={FORM_LABEL_CLASS}>Tên credential</label>
            <input id="agent-name" {...register('name')} className={MODAL_INPUT_CLASS} placeholder="Dify chăm sóc" />
            {errors.name && <p className="mt-1 text-xs text-error-500">{errors.name.message}</p>}
          </div>
          <div>
            <label htmlFor="agent-description" className={FORM_LABEL_CLASS}>Mô tả (không bắt buộc)</label>
            <input id="agent-description" {...register('description')} className={MODAL_INPUT_CLASS} />
            {errors.description && <p className="mt-1 text-xs text-error-500">{errors.description.message}</p>}
          </div>
          <div>
            <label htmlFor="agent-display-name" className={FORM_LABEL_CLASS}>Tên hiển thị của tài khoản AI</label>
            <input id="agent-display-name" {...register('serviceUserDisplayName')} className={MODAL_INPUT_CLASS} placeholder="Trợ lý AI - Dify" />
            <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
              Tên này được chép vào nhật ký và audit lúc ghi, nên đặt đúng ngay từ đầu.
            </p>
            {errors.serviceUserDisplayName && <p className="mt-1 text-xs text-error-500">{errors.serviceUserDisplayName.message}</p>}
          </div>
          <Controller
            control={control}
            name="role"
            render={({ field }) => (
              <ChoiceGroup legend="Vai trò" isRequired options={ROLE_OPTIONS} value={field.value} onChange={field.onChange} gridClass="grid-cols-2" />
            )}
          />
          <Controller
            control={control}
            name="teamIds"
            render={({ field }) => (
              <MultiChoiceChips
                legend="Nhóm"
                options={teamOptions}
                values={field.value}
                onChange={field.onChange}
                emptyMessage={teams.isLoading ? 'Đang tải nhóm…' : 'Chưa có nhóm nào.'}
                hint="Phạm vi khách theo nhóm. Vai trò Quản lý sẽ được thêm làm quản lý của các nhóm đã chọn."
              />
            )}
          />
          <Controller
            control={control}
            name="scopes"
            render={({ field }) => (
              <MultiChoiceChips legend="Quyền tool" isRequired options={SCOPE_OPTIONS} values={field.value} onChange={(next) => field.onChange(next as AgentScope[])} />
            )}
          />
          {errors.scopes && <p className="-mt-2 text-xs text-error-500">{errors.scopes.message}</p>}
          <div>
            <label htmlFor="agent-expires" className={FORM_LABEL_CLASS}>Hết hạn vào cuối ngày (không bắt buộc)</label>
            <input id="agent-expires" type="date" {...register('expiresOn')} className={MODAL_INPUT_CLASS} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIsCreateOpen(false)}
              className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
            >
              {createMutation.isPending ? 'Đang tạo...' : 'Tạo và nhận token'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Xác nhận xoay vòng / thu hồi */}
      <ConfirmDialog
        isOpen={pending !== null}
        title={pending?.kind === 'rotate' ? 'Xoay vòng token?' : 'Thu hồi credential?'}
        description={
          pending?.kind === 'rotate'
            ? `Token hiện tại của "${pending.credential.name}" hết hiệu lực ngay. Harness phải dùng token mới, token mới chỉ hiện một lần.`
            : `"${pending?.credential.name}" sẽ không đổi được token nữa và không thể khôi phục. JWT đã cấp còn sống tối đa vài phút.`
        }
        confirmLabel={pending?.kind === 'rotate' ? 'Xoay vòng' : 'Thu hồi'}
        tone={pending?.kind === 'revoke' ? 'danger' : 'primary'}
        onConfirm={confirmPending}
        onCancel={() => setPending(null)}
      />

      {/*
        Hộp hiện token một lần. Chỉ đóng được sau khi đã sao chép hoặc bấm "Tôi đã lưu token":
        Esc/nhấp nền không được làm mất token duy nhất chưa ai lưu. Đóng là xóa token khỏi state.
      */}
      <Modal
        isOpen={issued !== null}
        onClose={() => {
          if (isCopied) closeToken();
        }}
        showCloseButton={false}
        isBackdropClosable={false}
        className="max-w-lg p-6"
      >
        <div role="alertdialog" aria-modal="true" aria-labelledby="agent-token-title" className="space-y-4">
          <h2 id="agent-token-title" className="text-lg font-bold text-gray-800 dark:text-white">
            {issued?.kind === 'rotate' ? 'Token mới' : 'Token của tài khoản AI'}: {issued?.credentialName}
          </h2>
          <p role="alert" className="rounded-lg bg-warning-50 px-4 py-3 text-sm text-warning-700 dark:bg-warning-500/10 dark:text-warning-500">
            Token chỉ hiện đúng một lần. Sau khi đóng hộp này không ai xem lại được, chỉ có thể xoay vòng để lấy token mới. Hãy sao chép và lưu vào nơi an toàn ngay.
          </p>
          <input
            readOnly
            aria-label="Token"
            value={issued?.token ?? ''}
            onFocus={(event) => event.currentTarget.select()}
            className={`${MODAL_INPUT_CLASS} font-mono`}
          />
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => void copyToken()}
              className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/5"
            >
              {isCopied ? 'Đã sao chép' : 'Sao chép token'}
            </button>
            <button
              type="button"
              onClick={closeToken}
              className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600"
            >
              Tôi đã lưu token
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default AgentCredentialsScreen;

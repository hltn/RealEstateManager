/**
 * React Query cho token AI theo tài khoản (kế hoạch 02 §4 B1). Một bộ hook cho cả `/me/agent-tokens` lẫn `/users/:id/agent-tokens`:
 * khóa cache gồm đích (`me` hoặc id tài khoản) nên Admin chuyển giữa các tài khoản không lẫn dữ liệu.
 * Token thô KHÔNG bao giờ vào cache: mutationFn đẩy nó ra `onIssued` rồi chỉ trả bản ghi đã bỏ token.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '@crm/api/http/crmErrors';
import type { Paginated } from '@crm/api/types';
import {
  createAgentCredential,
  deleteAgentCredential,
  fetchAgentCredentials,
  rotateAgentCredential,
  setAgentCredentialEnabled,
  updateAgentCredential,
} from '../api/agentCredentials.api';
import type {
  AgentCredential,
  AgentCredentialWithToken,
  AgentTokenOwnerRef,
  CreateAgentCredentialPayload,
  UpdateAgentCredentialPayload,
} from '../types/agentCredential';

type CredentialList = Paginated<AgentCredential>;

export const agentCredentialsKey = (owner: AgentTokenOwnerRef) => ['agent-credentials', owner.kind === 'me' ? 'me' : owner.userId] as const;

export const useAgentCredentials = (owner: AgentTokenOwnerRef) =>
  useQuery({
    queryKey: agentCredentialsKey(owner),
    queryFn: ({ signal }) => fetchAgentCredentials(owner, signal ?? undefined),
  });

/**
 * Lời lỗi tiếng Việt từ `ApiError` đã chuẩn hóa. 409/400 giữ nguyên lời backend vì nó nói rõ lý do (đủ 10 token, trùng tên,
 * hạn dùng sai...); 401 và 404 dùng câu riêng vì hướng xử lý của người dùng khác (đăng nhập lại, tải lại danh sách).
 */
export const describeAgentTokenError = (error: unknown, fallback: string): string => {
  const apiError = toApiError(error);
  if (apiError.statusCode === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (apiError.statusCode === 404) return 'Token không còn tồn tại. Vui lòng tải lại danh sách.';
  return apiError.message || fallback;
};

/** Token vừa cấp, chỉ sống trong state của màn. */
export interface IssuedToken {
  credentialName: string;
  token: string;
  kind: 'create' | 'rotate';
}

const stripToken = ({ token, ...credential }: AgentCredentialWithToken): { token: string; credential: AgentCredential } => ({ token, credential });

interface ActionOptions {
  onIssued: (issued: IssuedToken) => void;
  onError: (message: string) => void;
  onSuccess?: (message: string) => void;
}

export const useAgentCredentialActions = (owner: AgentTokenOwnerRef, { onIssued, onError, onSuccess }: ActionOptions) => {
  const queryClient = useQueryClient();
  const key = agentCredentialsKey(owner);
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: key });

  const create = useMutation({
    mutationFn: async (payload: CreateAgentCredentialPayload) => {
      const { token, credential } = stripToken(await createAgentCredential(owner, payload));
      onIssued({ credentialName: credential.name, token, kind: 'create' });
      return credential;
    },
    onError: (error) => onError(describeAgentTokenError(error, 'Không thể tạo token.')),
    onSettled: invalidate,
  });

  const update = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateAgentCredentialPayload }) => updateAgentCredential(owner, id, payload),
    onError: (error) => onError(describeAgentTokenError(error, 'Không thể lưu thay đổi.')),
    onSuccess: () => onSuccess?.('Đã lưu thay đổi token.'),
    onSettled: invalidate,
  });

  const rotate = useMutation({
    mutationFn: async (id: string) => {
      const { token, credential } = stripToken(await rotateAgentCredential(owner, id));
      onIssued({ credentialName: credential.name, token, kind: 'rotate' });
      return credential;
    },
    onError: (error) => onError(describeAgentTokenError(error, 'Không thể xoay vòng token.')),
    onSettled: invalidate,
  });

  /** Bật/tắt dùng Optimistic UI: dòng đổi trạng thái ngay, lỗi thì hoàn về. */
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => setAgentCredentialEnabled(owner, id, enabled),
    onMutate: async ({ id, enabled }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<CredentialList>(key);
      queryClient.setQueryData<CredentialList>(key, (old) =>
        old ? { ...old, data: old.data.map((row) => (row._id === id ? { ...row, status: enabled ? 'ACTIVE' : 'DISABLED' } : row)) } : old,
      );
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      onError(describeAgentTokenError(error, 'Không thể đổi trạng thái token.'));
    },
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteAgentCredential(owner, id),
    onError: (error) => onError(describeAgentTokenError(error, 'Không thể xóa token.')),
    onSuccess: () => onSuccess?.('Đã xóa token. Token cũ không đổi được nữa.'),
    onSettled: invalidate,
  });

  return { create, update, rotate, toggle, remove };
};

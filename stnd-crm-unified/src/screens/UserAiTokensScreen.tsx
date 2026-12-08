import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import PageMeta from '../components/common/PageMeta';
import { AiTokenManager } from '../components/aiTokens/AiTokenManager';
import { fetchUsers } from '../api/users.api';
import { TokenPermissionNote } from './AiTokensScreen';

/**
 * `/users/:id/ai-tokens` — Admin xem và quản lý token AI của một tài khoản khác (tạo/sửa/bật tắt/xóa). Route bọc RoleGuard ADMIN;
 * người khác vào sẽ thấy "không có quyền" ngay ở route, và backend vẫn trả 403 nên đây không phải lớp bảo vệ duy nhất.
 */
const UserAiTokensScreen: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const users = useQuery({ queryKey: ['users', 'directory'], queryFn: ({ signal }) => fetchUsers(1, 200, signal ?? undefined) });
  const owner = useMemo(() => users.data?.data.find((user) => user._id === id) ?? null, [users.data, id]);
  const ownerRef = useMemo(() => ({ kind: 'user' as const, userId: id }), [id]);

  return (
    <div className="space-y-6">
      <PageMeta title="Token AI của tài khoản" description="Quản lý token AI của một tài khoản" />
      <div>
        <Link to="/users" className="text-sm text-brand-500 hover:underline">
          ← Quay lại quản lý tài khoản
        </Link>
        <h1 className="mt-2 text-xl font-bold text-gray-800 dark:text-white">Token AI</h1>
      </div>
      <div
        role="status"
        className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/10 dark:text-warning-500"
      >
        {users.isLoading ? (
          <span className="inline-block h-4 w-56 animate-pulse rounded bg-warning-200/60" aria-label="Đang tải tên tài khoản" />
        ) : (
          <>
            Đang xem token của <strong>{owner?.displayName ?? id}</strong>
            {owner?.email ? ` (${owner.email})` : ''}. Với tư cách Admin, bạn tạo, sửa, bật/tắt và xóa được token của tài khoản này.
          </>
        )}
      </div>
      <TokenPermissionNote />
      <AiTokenManager owner={ownerRef} />
    </div>
  );
};

export default UserAiTokensScreen;

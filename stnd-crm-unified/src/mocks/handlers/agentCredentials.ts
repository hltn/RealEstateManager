import { getDefaultCrmStore } from '@crm/store/crmStore';
import { useAuthStore } from '../../stores/auth.store';
import { AGENT_SCOPES, MAX_AGENT_TOKENS_PER_OWNER, type AgentCredential, type AgentScope } from '../../types/agentCredential';
import { UserRole } from '../../types/user';
import { hasAnyRole, hasCrmRole } from '../../utils/userRoles';
import type { MockResponse, MockRoute } from '../types';
import { fail, isoMinutesAgo, mockObjectId, ok } from '../utils';
import { asRecord, readString } from './shared';

/**
 * [Prototype] Token AI THEO TÀI KHOẢN (kế hoạch 02 §3.5): `/me/agent-tokens` cho chủ tài khoản và `/users/:userId/agent-tokens` cho Admin.
 * Dữ liệu nằm trong bộ nhớ tab (mất khi tải lại trang). Token giả dạng `rem_...` và, như backend thật, chỉ có trong response
 * tạo/xoay vòng; danh sách chỉ trả tiền tố. Luật: tối đa 10 token chưa xóa mỗi tài khoản, tên không trùng trong cùng chủ,
 * token của người khác trả 404 (không dò được), chỉ vai trò CRM có token, chỉ Admin đi qua `/users/:userId/...` cho người khác.
 */

const fakeToken = (): string => `rem_${mockObjectId()}${mockObjectId()}`.slice(0, 48);
const store = () => getDefaultCrmStore();

interface StoredCredential extends AgentCredential {
  /** Xóa mềm: không còn trong danh sách và không tính vào giới hạn. */
  deletedAt: string | null;
}

const seed = (partial: Partial<StoredCredential> & Pick<StoredCredential, '_id' | 'ownerId' | 'name' | 'tokenPrefix' | 'scopes'>): StoredCredential => ({
  description: '',
  status: 'ACTIVE',
  expiresAt: null,
  lastUsedAt: null,
  lastUsedIp: null,
  createdBy: partial.ownerId,
  rateLimit: null,
  createdAt: isoMinutesAgo(60 * 24 * 3),
  deletedAt: null,
  ...partial,
});

/** Mẫu cho 3 tài khoản của prototype: Thảo (chủ workflow Simona), Tuấn, Hạnh (Quản lý). */
let credentials: StoredCredential[] = [
  seed({ _id: 'tok-thao-dify', ownerId: 'thao', name: 'Dify chăm sóc Simona', description: 'Agent chạy workflow chăm sóc hằng ngày', tokenPrefix: 'rem_9fQ2', scopes: ['READ', 'PROPOSE', 'WRITE_APPOINTMENT'], lastUsedAt: isoMinutesAgo(12), lastUsedIp: '10.0.0.8', createdAt: isoMinutesAgo(60 * 24 * 9) }),
  seed({ _id: 'tok-thao-claude', ownerId: 'thao', name: 'Claude Code (thử nghiệm)', tokenPrefix: 'rem_Lm7x', scopes: ['READ'], expiresAt: isoMinutesAgo(-60 * 24 * 20), createdAt: isoMinutesAgo(60 * 24 * 2) }),
  seed({ _id: 'tok-thao-old', ownerId: 'thao', name: 'Bot thử cũ', tokenPrefix: 'rem_Zp03', scopes: ['READ', 'WRITE_CARE_LOG'], status: 'DISABLED', lastUsedAt: isoMinutesAgo(60 * 24 * 6), lastUsedIp: '10.0.0.9', createdAt: isoMinutesAgo(60 * 24 * 30) }),
  seed({ _id: 'tok-tuan-n8n', ownerId: 'tuan', name: 'n8n nhắc việc', tokenPrefix: 'rem_Kd41', scopes: ['READ', 'WRITE_CARE_LOG'], lastUsedAt: isoMinutesAgo(60 * 5), lastUsedIp: '10.0.0.21' }),
  seed({ _id: 'tok-hanh-report', ownerId: 'hanh', name: 'Báo cáo nhóm', tokenPrefix: 'rem_Tb88', scopes: ['READ'], lastUsedAt: isoMinutesAgo(60 * 30), lastUsedIp: '10.0.0.30' }),
  seed({ _id: 'tok-hanh-expired', ownerId: 'hanh', name: 'Thử Gemini', tokenPrefix: 'rem_Qw19', scopes: ['READ', 'PROPOSE'], expiresAt: isoMinutesAgo(60 * 24 * 4), createdAt: isoMinutesAgo(60 * 24 * 40) }),
];

const toDto = ({ deletedAt: _deletedAt, ...credential }: StoredCredential): AgentCredential => credential;

const isScope = (value: unknown): value is AgentScope => AGENT_SCOPES.includes(value as AgentScope);

/** Đọc `scopes` từ body: sai kiểu/giá trị lạ/rỗng -> null (400). */
const readScopes = (body: unknown): AgentScope[] | null => {
  const scopes = asRecord(body).scopes;
  if (!Array.isArray(scopes) || scopes.length === 0 || !scopes.every(isScope)) return null;
  return [...new Set(scopes)];
};

const isFailure = <T extends object>(value: T | MockResponse): value is MockResponse => 'status' in value && 'data' in value;

/** Hạn dùng: bỏ trống/`null` = không hết hạn; có thì phải là ISO ở tương lai (`undefined` = không đổi). */
const readExpiry = (body: unknown, path: string): { value: string | null | undefined } | MockResponse => {
  const record = asRecord(body);
  if (!('expiresAt' in record)) return { value: undefined };
  if (record.expiresAt === null || record.expiresAt === '') return { value: null };
  const text = readString(body, 'expiresAt');
  const time = text ? Date.parse(text) : Number.NaN;
  if (Number.isNaN(time) || time <= Date.now()) return fail(400, 'Hạn dùng phải ở tương lai', path);
  return { value: new Date(time).toISOString() };
};

/** Tên token 1–100 ký tự sau khi cắt khoảng trắng. */
const readName = (body: unknown): string | null => {
  const name = readString(body, 'name')?.trim();
  return name && name.length <= 100 ? name : null;
};

/** Chủ token được thao tác trong request này. */
interface OwnerScope {
  ownerId: string;
}

/** Xác định chủ token từ route + người đang đăng nhập; lỗi quyền trả sẵn response. */
const resolveOwner = (ownerParam: string | null, path: string): OwnerScope | MockResponse => {
  const actor = useAuthStore.getState().user;
  if (!actor) return fail(401, 'Chưa đăng nhập', path);
  if (!hasCrmRole(actor)) return fail(403, 'Tài khoản không có vai trò CRM nên không dùng được token AI', path);
  if (ownerParam === null || ownerParam === actor._id) return { ownerId: actor._id };
  if (!hasAnyRole(actor, [UserRole.ADMIN])) return fail(403, 'Chỉ Admin quản lý token của tài khoản khác', path);
  const owner = store().getState().state.users.find((user) => user.id === ownerParam);
  if (!owner) return fail(404, 'Không tìm thấy tài khoản', path);
  if (!owner.roles.some((role) => role === 'ADMIN' || role === 'MANAGER' || role === 'STAFF')) {
    return fail(409, 'Tài khoản này không có vai trò CRM nên không có token AI', path);
  }
  return { ownerId: owner.id };
};

const live = (ownerId: string): StoredCredential[] => credentials.filter((item) => item.ownerId === ownerId && !item.deletedAt);
/** Token thuộc đúng chủ và chưa xóa; không thì 404 (cả khi tồn tại nhưng của người khác). */
const findOwned = (ownerId: string, id: string): StoredCredential | undefined => live(ownerId).find((item) => item._id === id);
const replace = (next: StoredCredential): void => {
  credentials = credentials.map((item) => (item._id === next._id ? next : item));
};
const NOT_FOUND = 'Không tìm thấy token';

/** Dựng cùng một bộ route cho một tiền tố: `/me` (không có tham số chủ) hoặc `/users/:userId` (nhóm đầu của `params` là id chủ). */
const buildRoutes = (prefix: string, hasOwnerParam: boolean): MockRoute[] => {
  const base = `${prefix}/agent-tokens`;
  const ownerOf = (params: string[], path: string) => resolveOwner(hasOwnerParam ? params[0] : null, path);
  const idOf = (params: string[]) => params[hasOwnerParam ? 1 : 0];

  return [
    {
      method: 'GET',
      pattern: new RegExp(`^${base}$`),
      handler: ({ params, path }) => {
        const owner = ownerOf(params, path);
        if (isFailure(owner)) return owner;
        const items = live(owner.ownerId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toDto);
        return ok({ data: items, meta: { total: items.length, page: 1, limit: MAX_AGENT_TOKENS_PER_OWNER, totalPages: 1 } });
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^${base}$`),
      handler: ({ params, body, path }) => {
        const owner = ownerOf(params, path);
        if (isFailure(owner)) return owner;
        const name = readName(body);
        const scopes = readScopes(body);
        const expiry = readExpiry(body, path);
        if (!name) return fail(400, 'Tên token từ 1 đến 100 ký tự', path);
        if (!scopes) return fail(400, 'Chọn ít nhất một nhóm tool hợp lệ', path);
        if (isFailure(expiry)) return expiry;
        const mine = live(owner.ownerId);
        if (mine.length >= MAX_AGENT_TOKENS_PER_OWNER) return fail(409, `Mỗi tài khoản có tối đa ${MAX_AGENT_TOKENS_PER_OWNER} token. Hãy xóa bớt token không dùng.`, path);
        if (mine.some((item) => item.name.toLowerCase() === name.toLowerCase())) return fail(409, 'Tên token đã tồn tại trong tài khoản này', path);
        const token = fakeToken();
        const created: StoredCredential = {
          _id: mockObjectId(),
          ownerId: owner.ownerId,
          name,
          description: readString(body, 'description')?.trim() ?? '',
          tokenPrefix: token.slice(0, 8),
          scopes,
          status: 'ACTIVE',
          expiresAt: expiry.value ?? null,
          lastUsedAt: null,
          lastUsedIp: null,
          createdBy: useAuthStore.getState().user?._id ?? owner.ownerId,
          rateLimit: null,
          createdAt: new Date().toISOString(),
          deletedAt: null,
        };
        credentials = [created, ...credentials];
        return { data: { data: { ...toDto(created), token } }, status: 201 };
      },
    },
    {
      method: 'PATCH',
      pattern: new RegExp(`^${base}/([^/]+)$`),
      handler: ({ params, body, path }) => {
        const owner = ownerOf(params, path);
        if (isFailure(owner)) return owner;
        const current = findOwned(owner.ownerId, idOf(params));
        if (!current) return fail(404, NOT_FOUND, path);
        const record = asRecord(body);
        let name = current.name;
        if ('name' in record) {
          const next = readName(body);
          if (!next) return fail(400, 'Tên token từ 1 đến 100 ký tự', path);
          if (live(owner.ownerId).some((item) => item._id !== current._id && item.name.toLowerCase() === next.toLowerCase())) return fail(409, 'Tên token đã tồn tại trong tài khoản này', path);
          name = next;
        }
        let scopes = current.scopes;
        if ('scopes' in record) {
          const next = readScopes(body);
          if (!next) return fail(400, 'Chọn ít nhất một nhóm tool hợp lệ', path);
          scopes = next;
        }
        const expiry = readExpiry(body, path);
        if (isFailure(expiry)) return expiry;
        const updated: StoredCredential = {
          ...current,
          name,
          scopes,
          description: 'description' in record ? (readString(body, 'description')?.trim() ?? '') : current.description,
          expiresAt: expiry.value === undefined ? current.expiresAt : expiry.value,
        };
        replace(updated);
        return ok({ data: toDto(updated) });
      },
    },
    {
      method: 'POST',
      pattern: new RegExp(`^${base}/([^/]+)/rotate$`),
      handler: ({ params, path }) => {
        const owner = ownerOf(params, path);
        if (isFailure(owner)) return owner;
        const current = findOwned(owner.ownerId, idOf(params));
        if (!current) return fail(404, NOT_FOUND, path);
        const token = fakeToken();
        const rotated: StoredCredential = { ...current, tokenPrefix: token.slice(0, 8), lastUsedAt: null, lastUsedIp: null };
        replace(rotated);
        return { data: { data: { ...toDto(rotated), token } }, status: 201 };
      },
    },
    ...(['enable', 'disable'] as const).map(
      (action): MockRoute => ({
        method: 'POST',
        pattern: new RegExp(`^${base}/([^/]+)/${action}$`),
        handler: ({ params, path }) => {
          const owner = ownerOf(params, path);
          if (isFailure(owner)) return owner;
          const current = findOwned(owner.ownerId, idOf(params));
          if (!current) return fail(404, NOT_FOUND, path);
          const updated: StoredCredential = { ...current, status: action === 'enable' ? 'ACTIVE' : 'DISABLED' };
          replace(updated);
          return { data: { data: toDto(updated) }, status: 201 };
        },
      }),
    ),
    {
      method: 'DELETE',
      pattern: new RegExp(`^${base}/([^/]+)$`),
      handler: ({ params, path }) => {
        const owner = ownerOf(params, path);
        if (isFailure(owner)) return owner;
        const current = findOwned(owner.ownerId, idOf(params));
        if (!current) return fail(404, NOT_FOUND, path);
        replace({ ...current, deletedAt: new Date().toISOString() });
        return { data: null, status: 204 };
      },
    },
  ];
};

export const agentCredentialsRoutes: MockRoute[] = [...buildRoutes('/me', false), ...buildRoutes('/users/([^/]+)', true)];

import { getDefaultCrmStore } from '@crm/store/crmStore';
import type { AgentCredential, AgentCredentialServiceUser, AgentScope } from '../../types/agentCredential';
import type { MockRoute } from '../types';
import { fail, isoMinutesAgo, mockObjectId, ok, paginate } from '../utils';
import { asRecord, readString } from './shared';

/**
 * [Prototype] `/agent-credentials` — màn "Tài khoản AI" (chỉ Admin). Dữ liệu mẫu tĩnh nằm trong bộ nhớ tab (mất khi tải lại trang).
 * Token giả có dạng `rem_...` và, như backend thật, chỉ có trong response tạo/xoay vòng; danh sách chỉ trả tiền tố.
 */

const fakeToken = (): string => `rem_${mockObjectId()}${mockObjectId()}`.slice(0, 48);

const store = () => getDefaultCrmStore();

/** Tóm tắt user dịch vụ; tên nhóm lấy từ store mock để khớp nhóm đang có ở Cài đặt CRM. */
const serviceUserOf = (displayName: string, role: 'STAFF' | 'MANAGER', teamIds: string[]): AgentCredentialServiceUser => {
  const teams = store().getState().state.teams;
  return { displayName, role, teams: teamIds.map((id) => ({ id, name: teams.find((team) => team.id === id)?.name ?? '' })) };
};

let credentials: AgentCredential[] = [
  {
    _id: 'agent-cred-dify',
    name: 'Dify chăm sóc',
    description: 'Workflow chăm sóc khách hằng ngày',
    serviceUserId: 'agent-user-dify',
    serviceUser: serviceUserOf('Trợ lý AI - Dify', 'MANAGER', []),
    tokenPrefix: 'rem_9fQ2',
    scopes: ['READ', 'WRITE_CARE_LOG'],
    status: 'ACTIVE',
    expiresAt: null,
    revokedAt: null,
    lastUsedAt: isoMinutesAgo(12),
    lastUsedIp: '10.0.0.8',
    createdBy: 'u-admin',
    rateLimit: null,
    createdAt: isoMinutesAgo(60 * 24 * 9),
  },
  {
    _id: 'agent-cred-claude',
    name: 'Claude Code (thử nghiệm)',
    description: '',
    serviceUserId: 'agent-user-claude',
    serviceUser: serviceUserOf('Trợ lý AI - Claude', 'STAFF', []),
    tokenPrefix: 'rem_Lm7x',
    scopes: ['READ'],
    status: 'ACTIVE',
    expiresAt: isoMinutesAgo(-60 * 24 * 20),
    revokedAt: null,
    lastUsedAt: null,
    lastUsedIp: null,
    createdBy: 'u-admin',
    rateLimit: null,
    createdAt: isoMinutesAgo(60 * 24 * 2),
  },
  {
    _id: 'agent-cred-old',
    name: 'Bot thử cũ',
    description: '',
    serviceUserId: 'agent-user-old',
    serviceUser: serviceUserOf('Trợ lý AI - Cũ', 'STAFF', []),
    tokenPrefix: 'rem_Zp03',
    scopes: ['READ'],
    status: 'REVOKED',
    expiresAt: null,
    revokedAt: isoMinutesAgo(60 * 24 * 5),
    lastUsedAt: isoMinutesAgo(60 * 24 * 6),
    lastUsedIp: '10.0.0.9',
    createdBy: 'u-admin',
    rateLimit: null,
    createdAt: isoMinutesAgo(60 * 24 * 30),
  },
];

const findIndex = (id: string): number => credentials.findIndex((credential) => credential._id === id);
const isScope = (value: unknown): value is AgentScope => value === 'READ' || value === 'WRITE_CARE_LOG' || value === 'PROPOSE';

export const agentCredentialsRoutes: MockRoute[] = [
  {
    method: 'GET',
    pattern: /^\/agent-credentials$/,
    handler: ({ query }) => ok(paginate(credentials, query)),
  },
  {
    method: 'POST',
    pattern: /^\/agent-credentials$/,
    handler: ({ body, path }) => {
      const record = asRecord(body);
      const name = readString(body, 'name')?.trim();
      const displayName = readString(body, 'serviceUserDisplayName')?.trim();
      const role = readString(body, 'role');
      if (!name || !displayName || (role !== 'STAFF' && role !== 'MANAGER')) return fail(400, 'Dữ liệu không hợp lệ', path);
      const teamIds = Array.isArray(record.teamIds) ? (record.teamIds as string[]) : [];
      const scopes = Array.isArray(record.scopes) ? (record.scopes as unknown[]).filter(isScope) : (['READ'] as AgentScope[]);
      const token = fakeToken();
      const credential: AgentCredential = {
        _id: mockObjectId(),
        name,
        description: readString(body, 'description') ?? '',
        serviceUserId: mockObjectId(),
        serviceUser: serviceUserOf(displayName, role, teamIds),
        tokenPrefix: token.slice(0, 8),
        scopes,
        status: 'ACTIVE',
        expiresAt: readString(body, 'expiresAt') ?? null,
        revokedAt: null,
        lastUsedAt: null,
        lastUsedIp: null,
        createdBy: 'u-admin',
        rateLimit: null,
        createdAt: new Date().toISOString(),
      };
      credentials = [credential, ...credentials];
      return { data: { data: { ...credential, token } }, status: 201 };
    },
  },
  {
    method: 'POST',
    pattern: /^\/agent-credentials\/([^/]+)\/rotate$/,
    handler: ({ params, path }) => {
      const index = findIndex(params[0]);
      if (index < 0) return fail(404, 'Không tìm thấy credential', path);
      if (credentials[index].status === 'REVOKED') return fail(409, 'Credential đã bị thu hồi, không thể xoay vòng token', path);
      const token = fakeToken();
      credentials = credentials.map((credential, i) => (i === index ? { ...credential, tokenPrefix: token.slice(0, 8) } : credential));
      return { data: { data: { ...credentials[index], token } }, status: 201 };
    },
  },
  {
    method: 'POST',
    pattern: /^\/agent-credentials\/([^/]+)\/revoke$/,
    handler: ({ params, path }) => {
      const index = findIndex(params[0]);
      if (index < 0) return fail(404, 'Không tìm thấy credential', path);
      if (credentials[index].status !== 'REVOKED') {
        credentials = credentials.map((credential, i) => (i === index ? { ...credential, status: 'REVOKED', revokedAt: new Date().toISOString() } : credential));
      }
      return { data: { data: credentials[index] }, status: 201 };
    },
  },
];

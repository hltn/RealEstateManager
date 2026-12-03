/**
 * INTEGRATION — Agent credential (MCP bước 1) qua AuthModule + AgentCredentialsModule THẬT (guard toàn cục,
 * ValidationPipe, GlobalExceptionFilter) trên MongoDB Replica Set thật (in-memory).
 * Cookie plugin bị giả lập (không chạy được dưới Jest CJS), giống push-device-revocation.integration.spec.
 * Lưu ý: endpoint đổi token bị Throttle cố định 20 lần/phút/IP, nên spec này giữ tổng số lần gọi dưới mức đó.
 */
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Types } from 'mongoose';
import { GlobalExceptionFilter } from '../../common/filters/global-exception.filter';
import { createMemoryReplSet } from '../../shared/database/memory-replset.fixture';
import { FeatureFlagModule } from '../../shared/feature-flags/feature-flag.module';
import { createRedisClientStub } from '../../shared/redis/redis-client.fixture';
import { REDIS_CLIENT } from '../../shared/redis/redis.constants';
import { AuthModule } from '../auth/auth.module';
import { CrmAuditLogService } from '../crm/audit-logs/crm-audit-log.service';
import { CrmActorService } from '../crm/common/access/crm-actor.service';
import { CrmRateLimitService } from '../crm/common/security/crm-rate-limit.service';
import { CrmModule } from '../crm/crm.module';
import { CrmSeedService } from '../crm/seed/crm-seed.service';
import { AgentCredentialsModule } from './agent-credentials.module';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
/** Thông điệp 401 chung: mọi lý do từ chối đổi token phải giống hệt nhau (không lộ credential có tồn tại hay không). */
const GENERIC_401 = 'Invalid agent token';

describe('Agent credential (AuthModule + AgentCredentialsModule thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;
  let jwt: JwtService;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  const send = async (
    method: 'GET' | 'POST',
    url: string,
    token: string | null,
    payload?: unknown,
  ) => {
    const res = await app.inject({
      method,
      url: `/api/v1${url}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: payload as never,
    });
    return {
      status: res.statusCode,
      body: res.body ? JSON.parse(res.body) : undefined,
    };
  };

  const insertUser = async (email: string, role: string) => {
    const { insertedId } = await connection.collection('users').insertOne({
      email,
      password: await argon2.hash(PASSWORD),
      displayName: `User ${email}`,
      role,
      roles: [role],
      status: 'ACTIVE',
      teamId: null,
      teamIds: [],
      deletedAt: null,
      lastLoginAt: null,
    });
    return insertedId.toHexString();
  };

  const login = async (email: string): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: PASSWORD },
    });
    return JSON.parse(res.body).accessToken as string;
  };

  const createCredential = async (overrides: Record<string, unknown> = {}) =>
    send('POST', '/agent-credentials', tokens.admin, {
      name: 'Dify chăm sóc',
      serviceUserDisplayName: 'Trợ lý AI - Dify',
      role: 'STAFF',
      ...overrides,
    });

  const insertTeam = async (name: string, code: string) => {
    const { insertedId } = await connection.collection('teams').insertOne({
      name,
      code,
      managerIds: [],
      isActive: true,
      revision: 0,
      deletedAt: null,
    });
    return insertedId.toHexString();
  };

  const teamManagerIds = async (teamId: string): Promise<string[]> => {
    const team = (await connection
      .collection('teams')
      .findOne({ _id: new Types.ObjectId(teamId) })) as any;
    return (team.managerIds as Types.ObjectId[]).map(String);
  };

  const exchange = (token: string) =>
    send('POST', '/auth/agent-tokens/exchange', null, { token });

  const rawCredential = (id: string) =>
    connection
      .collection('agent_credentials')
      .findOne({ _id: new Types.ObjectId(id) }) as Promise<any>;

  const auditRows = (entityId: string) =>
    connection
      .collection('crm_audit_logs')
      .find({ entityId: new Types.ObjectId(entityId) })
      .toArray() as Promise<any[]>;

  beforeAll(async () => {
    process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
    // CRM thật để chứng minh scope chặn/cho qua trên route care-logs thật.
    process.env.CRM_ENABLED = 'true';
    process.env.CRM_PII_ENCRYPTION_KEY = 'ab'.repeat(32);
    replSet = await createMemoryReplSet();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: 'qa-agent-credential-secret' })],
        }),
        MongooseModule.forRoot(replSet.getUri()),
        FeatureFlagModule,
        AuthModule,
        AgentCredentialsModule,
        CrmModule,
      ],
    })
      // Không cần Redis thật: tránh tự kết nối Redis của máy.
      .overrideProvider(REDIS_CLIENT)
      .useValue(createRedisClientStub())
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    const fastify = app.getHttpAdapter().getInstance() as unknown as {
      decorateReply: (name: string, value: unknown) => void;
      decorateRequest: (name: string, value: unknown) => void;
      addHook: (
        name: 'onRequest',
        fn: (req: any, reply: unknown, done: () => void) => void,
      ) => void;
    };
    fastify.decorateReply('setCookie', function (this: unknown) {
      return this;
    });
    fastify.decorateReply('clearCookie', function (this: unknown) {
      return this;
    });
    fastify.decorateRequest('cookies', null);
    fastify.addHook('onRequest', (req, _reply, done) => {
      req.cookies = {};
      done();
    });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    connection = app.get<Connection>(getConnectionToken());
    jwt = app.get(JwtService);
    await Promise.all(
      connection.modelNames().map((name) => connection.model(name).init()),
    );

    await app.get(CrmSeedService).seedAll();

    ids.admin = await insertUser('admin@agent.test', 'ADMIN');
    ids.staff = await insertUser('staff@agent.test', 'STAFF');
    ids.manager = await insertUser('manager@agent.test', 'MANAGER');
    tokens.admin = await login('admin@agent.test');
    tokens.staff = await login('staff@agent.test');
    tokens.manager = await login('manager@agent.test');
  });

  afterAll(async () => {
    delete process.env.AUTH_LOGIN_THROTTLE_LIMIT;
    delete process.env.CRM_ENABLED;
    delete process.env.CRM_PII_ENCRYPTION_KEY;
    await app?.close();
    await replSet?.stop();
  });

  describe('tạo credential', () => {
    it('trả token rem_ đúng một lần; DB chỉ lưu băm, danh sách không lộ token/băm', async () => {
      const res = await createCredential();
      expect(res.status).toBe(201);
      const { token, _id, serviceUserId } = res.body.data;
      expect(token).toMatch(/^rem_[A-Za-z0-9_-]{43}$/);
      expect(res.body.data.tokenHash).toBeUndefined();

      const stored = await rawCredential(_id);
      expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored.tokenHash).not.toContain(token);
      expect(JSON.stringify(stored)).not.toContain(token);
      expect(stored.tokenPrefix).toBe(token.slice(0, 8));
      expect(stored.scopes).toEqual(['READ']);
      expect(stored.status).toBe('ACTIVE');

      const list = await send('GET', '/agent-credentials', tokens.admin);
      expect(list.status).toBe(200);
      expect(list.body.meta.total).toBeGreaterThanOrEqual(1);
      const raw = JSON.stringify(list.body);
      expect(raw).not.toContain('tokenHash');
      expect(raw).not.toContain(stored.tokenHash);
      expect(raw).not.toContain(token);

      // User dịch vụ được tạo cùng lúc, có cờ, không có email thật.
      const user = (await connection
        .collection('users')
        .findOne({ _id: new Types.ObjectId(serviceUserId) })) as any;
      expect(user.isServiceAccount).toBe(true);
      expect(user.role).toBe('STAFF');
      expect(user.displayName).toBe('Trợ lý AI - Dify');
      expect(user.email).toMatch(/^agent-[0-9a-f]{16}@agents\.invalid$/);
    });

    it('ghi audit AGENT_CREDENTIAL_CREATED, không chứa token hay băm', async () => {
      const res = await createCredential({ name: 'Audit check' });
      const rows = await auditRows(res.body.data._id);
      expect(rows).toHaveLength(1);
      expect(rows[0].action).toBe('AGENT_CREDENTIAL_CREATED');
      expect(rows[0].entityType).toBe('AGENT_CREDENTIAL');
      expect(rows[0].actorId.toHexString()).toBe(ids.admin);
      const stored = await rawCredential(res.body.data._id);
      const raw = JSON.stringify(rows);
      expect(raw).not.toContain(res.body.data.token);
      expect(raw).not.toContain(stored.tokenHash);
    });

    it('chỉ cho role STAFF hoặc MANAGER (ADMIN bị từ chối, không tạo gì)', async () => {
      const before = await connection.collection('users').countDocuments();
      const res = await createCredential({ role: 'ADMIN' });
      expect(res.status).toBe(400);
      expect(await connection.collection('users').countDocuments()).toBe(
        before,
      );
    });

    it('MANAGER kèm nhóm: user dịch vụ vào managerIds của MỌI nhóm (để thấy khách như Quản lý), có trong audit', async () => {
      const teamA = await insertTeam('Nhóm AI A', 'AIA');
      const teamB = await insertTeam('Nhóm AI B', 'AIB');
      const res = await createCredential({
        name: 'Manager scope',
        role: 'MANAGER',
        teamIds: [teamA, teamB],
      });
      expect(res.status).toBe(201);
      const { serviceUserId, _id } = res.body.data;

      expect(await teamManagerIds(teamA)).toEqual([serviceUserId]);
      expect(await teamManagerIds(teamB)).toEqual([serviceUserId]);

      // Hệ quả thật: phạm vi Quản lý do CrmActorService dựng cho đúng user dịch vụ này.
      const actor = await app
        .get(CrmActorService)
        .resolve({ sub: serviceUserId });
      expect(actor.managedTeamIds.map(String).sort()).toEqual(
        [teamA, teamB].sort(),
      );

      const [row] = await auditRows(_id);
      expect(row.changes).toContainEqual(
        expect.objectContaining({
          field: 'managerOfTeamIds',
          to: [teamA, teamB],
        }),
      );
    });

    it('STAFF kèm nhóm: chỉ thuộc nhóm, KHÔNG thành Quản lý nhóm', async () => {
      const team = await insertTeam('Nhóm AI staff', 'AIS');
      const res = await createCredential({
        name: 'Staff scope',
        role: 'STAFF',
        teamIds: [team],
      });
      expect(res.status).toBe(201);
      expect(await teamManagerIds(team)).toEqual([]);
      const [row] = await auditRows(res.body.data._id);
      expect(JSON.stringify(row.changes)).not.toContain('managerOfTeamIds');
    });

    it('nhóm không tồn tại: 404, không tạo user/credential, không đụng nhóm khác', async () => {
      const team = await insertTeam('Nhóm AI 404', 'AI4');
      const users = await connection.collection('users').countDocuments();
      const res = await createCredential({
        role: 'MANAGER',
        teamIds: [team, new Types.ObjectId().toHexString()],
      });
      expect(res.status).toBe(404);
      expect(await connection.collection('users').countDocuments()).toBe(users);
      expect(await teamManagerIds(team)).toEqual([]);
    });

    it('MANAGER: audit lỗi thì managerIds của nhóm cũng hoàn tác (cùng transaction)', async () => {
      const team = await insertTeam('Nhóm AI rollback', 'AIR');
      const audit = app.get(CrmAuditLogService);
      const spy = jest
        .spyOn(audit, 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      const res = await createCredential({
        name: 'Manager rollback',
        role: 'MANAGER',
        teamIds: [team],
      });
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(await teamManagerIds(team)).toEqual([]);
    });

    it('danh sách và response tạo kèm user dịch vụ: tên, vai trò, nhóm (có tên nhóm)', async () => {
      const team = await insertTeam('Nhóm AI list', 'AIL');
      const created = await createCredential({
        name: 'Hiển thị nhóm',
        role: 'MANAGER',
        teamIds: [team],
      });
      expect(created.body.data.serviceUser).toEqual({
        displayName: 'Trợ lý AI - Dify',
        role: 'MANAGER',
        teams: [{ id: team, name: 'Nhóm AI list' }],
      });
      const list = await send(
        'GET',
        '/agent-credentials?limit=100',
        tokens.admin,
      );
      const item = list.body.data.find(
        (row: { _id: string }) => row._id === created.body.data._id,
      );
      expect(item.serviceUser).toEqual(created.body.data.serviceUser);
    });

    it('ghi audit lỗi thì user dịch vụ và credential đều bị hoàn tác (cùng transaction)', async () => {
      const audit = app.get(CrmAuditLogService);
      const spy = jest
        .spyOn(audit, 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      const users = await connection.collection('users').countDocuments();
      const creds = await connection
        .collection('agent_credentials')
        .countDocuments();
      const res = await createCredential({ name: 'Rollback' });
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(await connection.collection('users').countDocuments()).toBe(users);
      expect(
        await connection.collection('agent_credentials').countDocuments(),
      ).toBe(creds);
    });
  });

  describe('đổi token lấy JWT ngắn hạn', () => {
    it('credential ACTIVE: trả JWT của user dịch vụ kèm agentCredentialId, scopes, expiresIn; ghi lastUsed', async () => {
      const created = await createCredential({
        name: 'Exchange ok',
        scopes: ['READ', 'WRITE_CARE_LOG'],
      });
      const { token, _id, serviceUserId } = created.body.data;
      const res = await exchange(token);
      expect(res.status).toBe(201);
      expect(res.body.scopes).toEqual(['READ', 'WRITE_CARE_LOG']);
      expect(res.body.expiresIn).toBe(600);
      const payload = jwt.verify(res.body.accessToken);
      expect(payload.sub).toBe(serviceUserId);
      expect(payload.agentCredentialId).toBe(_id);
      expect(payload.role).toBe('STAFF');

      // lastUsed ghi kiểu fire-and-forget: chờ ngắn cho tới khi thấy.
      let stored = await rawCredential(_id);
      for (let i = 0; i < 20 && !stored.lastUsedAt; i++) {
        await new Promise((r) => setTimeout(r, 50));
        stored = await rawCredential(_id);
      }
      expect(stored.lastUsedAt).toBeInstanceOf(Date);
    });

    it('user dịch vụ không đăng nhập bằng mật khẩu được: 401 y như sai mật khẩu', async () => {
      const created = await createCredential({ name: 'No password login' });
      const user = (await connection.collection('users').findOne({
        _id: new Types.ObjectId(created.body.data.serviceUserId),
      })) as any;
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: user.email, password: PASSWORD },
      });
      const wrong = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'staff@agent.test', password: 'sai-mat-khau-1' },
      });
      expect(res.statusCode).toBe(401);
      expect(JSON.parse(res.body).message).toBe(JSON.parse(wrong.body).message);
    });

    it('thu hồi rồi đổi token: bị từ chối; thu hồi lặp lại là no-op (một audit)', async () => {
      const created = await createCredential({ name: 'Revoke me' });
      const { token, _id } = created.body.data;
      const revoked = await send(
        'POST',
        `/agent-credentials/${_id}/revoke`,
        tokens.admin,
      );
      expect(revoked.status).toBe(201);
      expect(revoked.body.data.status).toBe('REVOKED');
      expect(revoked.body.data.revokedAt).toBeTruthy();

      const res = await exchange(token);
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(GENERIC_401);

      await send('POST', `/agent-credentials/${_id}/revoke`, tokens.admin);
      const revokeAudits = (await auditRows(_id)).filter(
        (r) => r.action === 'AGENT_CREDENTIAL_REVOKED',
      );
      expect(revokeAudits).toHaveLength(1);
    });

    it('từ chối bằng đúng một thông điệp cho: token lạ, hết hạn, user dịch vụ bị khóa', async () => {
      const unknown = await exchange(`rem_${'x'.repeat(43)}`);

      const expired = await createCredential({ name: 'Expired' });
      await connection
        .collection('agent_credentials')
        .updateOne(
          { _id: new Types.ObjectId(expired.body.data._id) },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );
      const expiredRes = await exchange(expired.body.data.token);

      const blocked = await createCredential({ name: 'Blocked user' });
      await connection
        .collection('users')
        .updateOne(
          { _id: new Types.ObjectId(blocked.body.data.serviceUserId) },
          { $set: { status: 'BLOCKED' } },
        );
      const blockedRes = await exchange(blocked.body.data.token);

      for (const res of [unknown, expiredRes, blockedRes]) {
        expect(res.status).toBe(401);
        expect(res.body.message).toBe(GENERIC_401);
      }
    });
  });

  describe('xoay vòng', () => {
    it('token cũ chết ngay, token mới dùng được; audit ROTATED không chứa token/băm', async () => {
      const created = await createCredential({ name: 'Rotate me' });
      const { token: oldToken, _id } = created.body.data;
      const rotated = await send(
        'POST',
        `/agent-credentials/${_id}/rotate`,
        tokens.admin,
      );
      expect(rotated.status).toBe(201);
      const newToken = rotated.body.data.token as string;
      expect(newToken).not.toBe(oldToken);

      expect((await exchange(oldToken)).status).toBe(401);
      expect((await exchange(newToken)).status).toBe(201);

      const stored = await rawCredential(_id);
      const raw = JSON.stringify(await auditRows(_id));
      expect(raw).toContain('AGENT_CREDENTIAL_ROTATED');
      expect(raw).not.toContain(oldToken);
      expect(raw).not.toContain(newToken);
      expect(raw).not.toContain(stored.tokenHash);
    });

    it('credential đã thu hồi thì xoay vòng bị 409', async () => {
      const created = await createCredential({ name: 'Revoked rotate' });
      const { _id } = created.body.data;
      await send('POST', `/agent-credentials/${_id}/revoke`, tokens.admin);
      const res = await send(
        'POST',
        `/agent-credentials/${_id}/rotate`,
        tokens.admin,
      );
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('AGENT_CREDENTIAL_REVOKED');
    });
  });

  describe('phân quyền endpoint quản lý', () => {
    it.each([
      ['GET', '/agent-credentials'],
      ['POST', '/agent-credentials'],
      [
        'POST',
        `/agent-credentials/${new Types.ObjectId().toHexString()}/rotate`,
      ],
      [
        'POST',
        `/agent-credentials/${new Types.ObjectId().toHexString()}/revoke`,
      ],
    ] as const)(
      '%s %s: STAFF và MANAGER bị 403, không token bị 401',
      async (method, url) => {
        const body =
          method === 'POST' && url === '/agent-credentials'
            ? {
                name: 'x',
                serviceUserDisplayName: 'y',
                role: 'STAFF',
              }
            : undefined;
        expect((await send(method, url, tokens.staff, body)).status).toBe(403);
        expect((await send(method, url, tokens.manager, body)).status).toBe(
          403,
        );
        expect((await send(method, url, null, body)).status).toBe(401);
      },
    );
  });
  describe('backend tự chặn theo scope của JWT agent (không cần qua MCP)', () => {
    const careLogBody = { content: 'Gọi lại khách', contactChannel: 'CALL' };
    let customerId: string;

    /** Tạo credential với `scopes`, mời user dịch vụ vào nhóm chăm sóc của khách, đổi token thật, trả JWT agent. */
    const agentJwt = async (scopes: string[]): Promise<string> => {
      const created = await createCredential({
        name: `Scope ${scopes.join('+')}`,
        scopes,
      });
      expect(created.status).toBe(201);
      // Nhân viên chỉ thấy khách trong nhóm chăm sóc của mình: không mời thì GET/POST đều 404 chứ không tới được scope.
      const invite = await send(
        'POST',
        `/crm/customers/${customerId}/care-team/members`,
        tokens.admin,
        { userIds: [created.body.data.serviceUserId] },
      );
      expect(invite.status).toBe(201);
      const res = await exchange(created.body.data.token);
      expect(res.status).toBe(201);
      return res.body.accessToken as string;
    };

    beforeAll(async () => {
      // Redis là stub nên rate-limit CRM (mời thành viên, tạo khách) không chạy được; chỉ bỏ qua bộ đếm.
      jest
        .spyOn(CrmRateLimitService.prototype, 'consume')
        .mockResolvedValue(undefined);
      const res = await send('POST', '/crm/customers', tokens.admin, {
        fullName: 'Khách thử scope',
        phone: '0913000111',
      });
      expect(res.status).toBe(201);
      customerId = res.body.data.id;
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    it('credential chỉ READ: GET được (200), POST care-logs bị 403 AGENT_SCOPE_DENIED và không tạo nhật ký', async () => {
      const jwtRead = await agentJwt(['READ']);

      const list = await send('GET', `/crm/customers/${customerId}`, jwtRead);
      expect(list.status).toBe(200);

      const post = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        jwtRead,
        careLogBody,
      );
      expect(post.status).toBe(403);
      expect(post.body.errorCode).toBe('AGENT_SCOPE_DENIED');
      expect(
        await connection
          .collection('care_logs')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(0);

      // Đường vòng ra ngoài bảng: đăng xuất cũng bị chặn.
      const logout = await send('POST', '/auth/logout', jwtRead);
      expect(logout.status).toBe(403);
      expect(logout.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('credential READ + WRITE_CARE_LOG: POST care-logs được (201), nguồn ghi là AI; route ghi khác vẫn 403', async () => {
      const jwtWrite = await agentJwt(['READ', 'WRITE_CARE_LOG']);

      const post = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        jwtWrite,
        careLogBody,
      );
      expect(post.status).toBe(201);
      const stored = (await connection
        .collection('care_logs')
        .findOne({ _id: new Types.ObjectId(post.body.data.id) })) as any;
      expect(stored.content).toBe(careLogBody.content);

      const phone = await send(
        'POST',
        `/crm/customers/${customerId}/phone-views`,
        jwtWrite,
      );
      expect(phone.status).toBe(403);
      expect(phone.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('credential chỉ WRITE_CARE_LOG: POST được nhưng GET bị 403 (không có READ)', async () => {
      const jwtOnlyWrite = await agentJwt(['WRITE_CARE_LOG']);

      expect(
        (
          await send(
            'POST',
            `/crm/customers/${customerId}/care-logs`,
            jwtOnlyWrite,
            careLogBody,
          )
        ).status,
      ).toBe(201);
      const get = await send(
        'GET',
        `/crm/customers/${customerId}`,
        jwtOnlyWrite,
      );
      expect(get.status).toBe(403);
      expect(get.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('JWT agent cấp trước khi có claim agentScopes (ký thẳng, không scope) bị từ chối cả GET', async () => {
      const created = await createCredential({ name: 'Token cũ' });
      const legacy = jwt.sign(
        {
          sub: created.body.data.serviceUserId,
          email: 'legacy@agents.invalid',
          role: 'STAFF',
          roles: ['STAFF'],
          agentCredentialId: created.body.data._id,
        },
        { expiresIn: '10m' },
      );
      const res = await send('GET', `/crm/customers/${customerId}`, legacy);
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('người dùng thường không bị ảnh hưởng: JWT thường vẫn ghi được care-logs', async () => {
      // JWT thường (không có agentCredentialId) gọi route ghi như bình thường.
      const res = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        tokens.admin,
        careLogBody,
      );
      expect(res.status).toBe(201);
    });
  });
});

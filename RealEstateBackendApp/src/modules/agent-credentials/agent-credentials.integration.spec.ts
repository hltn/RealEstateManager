/**
 * INTEGRATION — Token AI THEO TÀI KHOẢN (kế hoạch 02, nhóm A) qua AuthModule + AgentCredentialsModule + CrmModule THẬT
 * (guard toàn cục, ValidationPipe, GlobalExceptionFilter) trên MongoDB Replica Set thật (in-memory) và Redis THẬT
 * (idempotency + rate limit CRM; `docker compose -f docker-compose.dev.yml up -d --wait`, key có tiền tố riêng mỗi lần chạy).
 * Cookie plugin bị giả lập (không chạy được dưới Jest CJS) như push-device-revocation.integration.spec; RequestContext
 * (nguồn id/tên token AI cho audit) dựng bằng hook vì spec không đi qua middleware của AppModule.
 * Lưu ý: endpoint đổi token bị Throttle cố định 20 lần/phút/IP, nên spec này giữ tổng số lần đổi dưới mức đó.
 */
import { randomUUID } from 'crypto';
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
import { requestContextStorage } from '../../common/services/request-context.service';
import { createMemoryReplSet } from '../../shared/database/memory-replset.fixture';
import { FeatureFlagModule } from '../../shared/feature-flags/feature-flag.module';
import { AuthModule } from '../auth/auth.module';
import { CrmAuditLogService } from '../crm/audit-logs/crm-audit-log.service';
import { CrmModule } from '../crm/crm.module';
import { CrmSeedService } from '../crm/seed/crm-seed.service';
import { hashAgentToken } from './agent-credential.constants';
import { AgentCredentialsModule } from './agent-credentials.module';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
const RUN_ID = randomUUID().slice(0, 8);
/** Thông điệp 401 chung: mọi lý do từ chối đổi token phải giống hệt nhau (không lộ credential có tồn tại hay không). */
const GENERIC_401 = 'Invalid agent token';
const OBJECT_ID_404 = () => new Types.ObjectId().toHexString();

describe('Token AI theo tài khoản (AuthModule + AgentCredentialsModule thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;
  let jwt: JwtService;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  const send = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    token: string | null,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const res = await app.inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      payload: payload as never,
    });
    return {
      status: res.statusCode,
      body: res.body ? JSON.parse(res.body) : undefined,
    };
  };

  const insertUser = async (
    email: string,
    role: string,
    over: Record<string, unknown> = {},
  ) => {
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
      ...over,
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

  /** Chủ tự tạo token cho mình (`/me/agent-tokens`). */
  const createMine = (
    ownerKey: string,
    overrides: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) =>
    send(
      'POST',
      '/me/agent-tokens',
      tokens[ownerKey],
      {
        name: `Token ${randomUUID().slice(0, 6)}`,
        scopes: ['READ'],
        ...overrides,
      },
      headers,
    );

  const exchange = (token: string) =>
    send('POST', '/auth/agent-tokens/exchange', null, { token });

  const rawCredential = (id: string) =>
    connection
      .collection('agent_credentials')
      .findOne({ _id: new Types.ObjectId(id) }) as Promise<any>;

  const liveCount = (ownerKey: string) =>
    connection.collection('agent_credentials').countDocuments({
      ownerId: new Types.ObjectId(ids[ownerKey]),
      deletedAt: null,
    });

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
    process.env.REDIS_KEY_PREFIX = `it-agent-cred-${RUN_ID}:`;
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
    }).compile();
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
      // Như RequestContextMiddleware của AppModule: JwtAuthGuard ghi token AI vào store này để audit đọc.
      requestContextStorage.run({ requestId: randomUUID() }, done);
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
    ids.editor = await insertUser('editor@agent.test', 'EDITOR');
    ids.limit = await insertUser('limit@agent.test', 'STAFF');
    ids.race = await insertUser('race@agent.test', 'STAFF');
    ids.promo = await insertUser('promo@agent.test', 'STAFF');
    ids.blockable = await insertUser('blockable@agent.test', 'STAFF');
    ids.demote = await insertUser('demote@agent.test', 'STAFF');
    ids.blocked = await insertUser('blocked@agent.test', 'STAFF', {
      status: 'BLOCKED',
    });
    for (const key of ['admin', 'staff', 'manager', 'limit', 'race', 'promo']) {
      tokens[key] = await login(`${key}@agent.test`);
    }
    tokens.blockable = await login('blockable@agent.test');
    tokens.demote = await login('demote@agent.test');
    tokens.editor = jwt.sign({
      sub: ids.editor,
      email: 'editor@agent.test',
      role: 'EDITOR',
      roles: ['EDITOR'],
    });
  });

  afterAll(async () => {
    delete process.env.AUTH_LOGIN_THROTTLE_LIMIT;
    delete process.env.CRM_ENABLED;
    delete process.env.CRM_PII_ENCRYPTION_KEY;
    delete process.env.REDIS_KEY_PREFIX;
    await app?.close();
    await replSet?.stop();
  });

  describe('tạo token cho chính mình (/me/agent-tokens)', () => {
    it('trả token rem_ đúng một lần; DB chỉ lưu băm; danh sách chỉ của chủ và không lộ token/băm', async () => {
      const res = await createMine('staff', { name: 'Dify chăm sóc' });
      expect(res.status).toBe(201);
      const { token, _id, ownerId } = res.body.data;
      expect(token).toMatch(/^rem_[A-Za-z0-9_-]{43}$/);
      expect(res.body.data.tokenHash).toBeUndefined();
      expect(ownerId).toBe(ids.staff);

      const stored = await rawCredential(_id);
      expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(stored)).not.toContain(token);
      expect(stored.tokenPrefix).toBe(token.slice(0, 8));
      expect(stored.scopes).toEqual(['READ']);
      expect(stored.status).toBe('ACTIVE');
      expect(String(stored.ownerId)).toBe(ids.staff);
      expect(String(stored.createdBy)).toBe(ids.staff);
      expect(stored.deletedAt).toBeNull();

      const list = await send('GET', '/me/agent-tokens', tokens.staff);
      expect(list.status).toBe(200);
      expect(list.body.meta.total).toBeGreaterThanOrEqual(1);
      expect(
        list.body.data.every((row: any) => row.ownerId === ids.staff),
      ).toBe(true);
      const raw = JSON.stringify(list.body);
      expect(raw).not.toContain('tokenHash');
      expect(raw).not.toContain(stored.tokenHash);
      expect(raw).not.toContain(token);
    });

    it('ghi audit AGENT_CREDENTIAL_CREATED với actor = chủ, không chứa token hay băm', async () => {
      const res = await createMine('staff', { name: 'Audit check' });
      const rows = await auditRows(res.body.data._id);
      expect(rows).toHaveLength(1);
      expect(rows[0].action).toBe('AGENT_CREDENTIAL_CREATED');
      expect(rows[0].entityType).toBe('AGENT_CREDENTIAL');
      expect(rows[0].actorId.toHexString()).toBe(ids.staff);
      expect(rows[0].reason).toBeNull();
      const stored = await rawCredential(res.body.data._id);
      const raw = JSON.stringify(rows);
      expect(raw).not.toContain(res.body.data.token);
      expect(raw).not.toContain(stored.tokenHash);
    });

    it.each([
      ['thiếu scopes', { scopes: undefined }],
      ['scopes rỗng', { scopes: [] }],
      ['scope lạ', { scopes: ['ADMIN'] }],
      ['tên rỗng', { name: '   ' }],
      ['expiresAt ở quá khứ', { expiresAt: '2020-01-01T00:00:00.000Z' }],
      [
        'gửi ownerId (chủ chỉ lấy từ JWT)',
        { ownerId: '65e1f0a1b2c3d4e5f6a7b8c9' },
      ],
    ])('đầu vào sai (%s) -> 400, không tạo token', async (_n, over) => {
      const before = await liveCount('staff');
      const res = await createMine('staff', { name: 'Bad input', ...over });
      expect(res.status).toBe(400);
      expect(await liveCount('staff')).toBe(before);
    });

    it('audit lỗi thì token cũng bị hoàn tác (cùng transaction)', async () => {
      const audit = app.get(CrmAuditLogService);
      const spy = jest
        .spyOn(audit, 'record')
        .mockRejectedValueOnce(new Error('audit down'));
      const before = await liveCount('staff');
      const res = await createMine('staff', { name: 'Rollback' });
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(await liveCount('staff')).toBe(before);
    });

    it('gửi lại cùng Idempotency-Key: cùng phản hồi (cùng token), chỉ MỘT token và MỘT audit', async () => {
      const key = randomUUID();
      const payload = { name: 'Idempotent', scopes: ['READ'] };
      const first = await send(
        'POST',
        '/me/agent-tokens',
        tokens.staff,
        payload,
        {
          'x-idempotency-key': key,
        },
      );
      const replay = await send(
        'POST',
        '/me/agent-tokens',
        tokens.staff,
        payload,
        {
          'x-idempotency-key': key,
        },
      );
      expect(first.status).toBe(201);
      expect(replay.status).toBe(201);
      expect(replay.body.data._id).toBe(first.body.data._id);
      expect(replay.body.data.token).toBe(first.body.data.token);
      expect(
        await connection
          .collection('agent_credentials')
          .countDocuments({ name: 'Idempotent' }),
      ).toBe(1);
      expect(await auditRows(first.body.data._id)).toHaveLength(1);
    });

    it('tài khoản không có vai trò CRM (EDITOR): 403 trên /me/agent-tokens', async () => {
      expect((await createMine('editor')).status).toBe(403);
      expect(
        (await send('GET', '/me/agent-tokens', tokens.editor)).status,
      ).toBe(403);
    });

    it('không có token đăng nhập: 401', async () => {
      expect((await send('GET', '/me/agent-tokens', null)).status).toBe(401);
    });
  });

  describe('giới hạn và tên', () => {
    it('tối đa 10 token/chủ: cái thứ 11 là 409; xóa một cái thì tạo lại được', async () => {
      const created: string[] = [];
      for (let i = 0; i < 10; i += 1) {
        const res = await createMine('limit', { name: `Giới hạn ${i}` });
        expect(res.status).toBe(201);
        created.push(res.body.data._id);
      }
      const over = await createMine('limit', { name: 'Thứ mười một' });
      expect(over.status).toBe(409);
      expect(over.body.errorCode).toBe('AGENT_CREDENTIAL_LIMIT_EXCEEDED');
      expect(await liveCount('limit')).toBe(10);

      const removed = await send(
        'DELETE',
        `/me/agent-tokens/${created[0]}`,
        tokens.limit,
      );
      expect(removed.status).toBe(204);
      expect((await createMine('limit', { name: 'Thứ mười một' })).status).toBe(
        201,
      );
    });

    it('tên trùng (không phân biệt hoa/thường, có dấu) trong cùng chủ: 409; người khác dùng được tên đó', async () => {
      expect(
        (await createMine('manager', { name: 'Claude Văn Phòng' })).status,
      ).toBe(201);
      const dup = await createMine('manager', { name: 'claude văn phòng' });
      expect(dup.status).toBe(409);
      expect(dup.body.errorCode).toBe('AGENT_CREDENTIAL_NAME_TAKEN');
      expect(
        (await createMine('promo', { name: 'Claude Văn Phòng' })).status,
      ).toBe(201);
    });

    it('đổi tên sang tên đã có trong cùng chủ: 409, giữ nguyên tên cũ', async () => {
      const a = await createMine('manager', { name: 'Tên A' });
      const b = await createMine('manager', { name: 'Tên B' });
      const clash = await send(
        'PATCH',
        `/me/agent-tokens/${b.body.data._id}`,
        tokens.manager,
        { name: 'tên a' },
      );
      expect(clash.status).toBe(409);
      expect(clash.body.errorCode).toBe('AGENT_CREDENTIAL_NAME_TAKEN');
      expect((await rawCredential(b.body.data._id)).name).toBe('Tên B');
      expect(a.status).toBe(201);
    });

    it('12 yêu cầu tạo ĐỒNG THỜI của cùng một chủ: đúng 10 thành công, 2 bị 409 (khóa ghi chống vượt giới hạn)', async () => {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_v, i) =>
          createMine('race', { name: `Song song ${i}` }),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(10);
      expect(statuses.filter((s) => s === 409)).toHaveLength(2);
      expect(await liveCount('race')).toBe(10);
    });

    it('5 yêu cầu tạo ĐỒNG THỜI cùng một tên: chỉ MỘT thành công', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          createMine('promo', { name: 'Trùng song song' }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(
        results.filter(
          (r) => r.body.errorCode === 'AGENT_CREDENTIAL_NAME_TAKEN',
        ),
      ).toHaveLength(4);
    });
  });

  describe('token của người khác: luôn 404 như không tồn tại', () => {
    let managerCredentialId: string;

    beforeAll(async () => {
      const res = await createMine('manager', { name: 'Của Quản lý riêng' });
      managerCredentialId = res.body.data._id;
    });

    it('danh sách /me chỉ thấy token của mình', async () => {
      const list = await send(
        'GET',
        '/me/agent-tokens?limit=100',
        tokens.staff,
      );
      expect(
        list.body.data.some((row: any) => row._id === managerCredentialId),
      ).toBe(false);
    });

    it.each([
      ['PATCH', '', { name: 'Đổi lén' }],
      ['POST', '/rotate', undefined],
      ['POST', '/enable', undefined],
      ['POST', '/disable', undefined],
      ['DELETE', '', undefined],
    ] as const)(
      '%s %s trên token của người khác -> 404 AGENT_CREDENTIAL_NOT_FOUND và token không đổi',
      async (method, suffix, body) => {
        const before = await rawCredential(managerCredentialId);
        const res = await send(
          method,
          `/me/agent-tokens/${managerCredentialId}${suffix}`,
          tokens.staff,
          body,
        );
        expect(res.status).toBe(404);
        expect(res.body.errorCode).toBe('AGENT_CREDENTIAL_NOT_FOUND');
        const after = await rawCredential(managerCredentialId);
        expect(after.tokenHash).toBe(before.tokenHash);
        expect(after.status).toBe('ACTIVE');
        expect(after.name).toBe(before.name);
        expect(after.deletedAt).toBeNull();
      },
    );

    it('id không tồn tại cũng 404 cùng mã', async () => {
      const res = await send(
        'DELETE',
        `/me/agent-tokens/${OBJECT_ID_404()}`,
        tokens.staff,
      );
      expect(res.status).toBe(404);
      expect(res.body.errorCode).toBe('AGENT_CREDENTIAL_NOT_FOUND');
    });
  });

  describe('Admin quản lý token của tài khoản khác (/users/:userId/agent-tokens)', () => {
    it('Admin tạo hộ nhân viên: chủ = nhân viên, createdBy = Admin, audit actor Admin kèm lý do thay chủ', async () => {
      const res = await send(
        'POST',
        `/users/${ids.promo}/agent-tokens`,
        tokens.admin,
        { name: 'Admin tạo hộ', scopes: ['READ', 'WRITE_CARE_LOG'] },
      );
      expect(res.status).toBe(201);
      expect(res.body.data.ownerId).toBe(ids.promo);
      const stored = await rawCredential(res.body.data._id);
      expect(String(stored.ownerId)).toBe(ids.promo);
      expect(String(stored.createdBy)).toBe(ids.admin);
      const [row] = await auditRows(res.body.data._id);
      expect(row.actorId.toHexString()).toBe(ids.admin);
      expect(row.reason).toBe('Admin thao tác thay chủ token');

      // Chủ thấy token này trong danh sách của mình.
      const mine = await send(
        'GET',
        '/me/agent-tokens?limit=100',
        tokens.promo,
      );
      expect(mine.body.data.some((r: any) => r._id === res.body.data._id)).toBe(
        true,
      );
    });

    it('Admin xem/sửa/tắt/bật/xoay/xóa token đúng chủ; sai chủ trong đường dẫn -> 404', async () => {
      const created = await send(
        'POST',
        `/users/${ids.promo}/agent-tokens`,
        tokens.admin,
        { name: 'Admin quản lý', scopes: ['READ'] },
      );
      const id = created.body.data._id;
      const base = `/users/${ids.promo}/agent-tokens`;

      const list = await send('GET', `${base}?limit=100`, tokens.admin);
      expect(list.body.data.some((r: any) => r._id === id)).toBe(true);
      expect(
        (
          await send('PATCH', `${base}/${id}`, tokens.admin, {
            scopes: ['READ', 'PROPOSE'],
          })
        ).status,
      ).toBe(200);
      expect(
        (await send('POST', `${base}/${id}/disable`, tokens.admin)).status,
      ).toBe(201);
      expect(
        (await send('POST', `${base}/${id}/enable`, tokens.admin)).status,
      ).toBe(201);
      expect(
        (await send('POST', `${base}/${id}/rotate`, tokens.admin)).status,
      ).toBe(201);

      const wrongOwner = await send(
        'POST',
        `/users/${ids.staff}/agent-tokens/${id}/rotate`,
        tokens.admin,
      );
      expect(wrongOwner.status).toBe(404);
      expect(wrongOwner.body.errorCode).toBe('AGENT_CREDENTIAL_NOT_FOUND');

      expect((await send('DELETE', `${base}/${id}`, tokens.admin)).status).toBe(
        204,
      );
      const actions = (await auditRows(id)).map((r) => r.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'AGENT_CREDENTIAL_CREATED',
          'AGENT_CREDENTIAL_UPDATED',
          'AGENT_CREDENTIAL_DISABLED',
          'AGENT_CREDENTIAL_ENABLED',
          'AGENT_CREDENTIAL_ROTATED',
          'AGENT_CREDENTIAL_DELETED',
        ]),
      );
    });

    it('chủ không hợp lệ: EDITOR/bị khóa -> 409 AGENT_CREDENTIAL_OWNER_INVALID; không tồn tại -> 404', async () => {
      for (const key of ['editor', 'blocked']) {
        const res = await send(
          'POST',
          `/users/${ids[key]}/agent-tokens`,
          tokens.admin,
          { name: 'Không hợp lệ', scopes: ['READ'] },
        );
        expect(res.status).toBe(409);
        expect(res.body.errorCode).toBe('AGENT_CREDENTIAL_OWNER_INVALID');
        expect(
          await connection
            .collection('agent_credentials')
            .countDocuments({ ownerId: new Types.ObjectId(ids[key]) }),
        ).toBe(0);
      }
      const missing = await send(
        'POST',
        `/users/${OBJECT_ID_404()}/agent-tokens`,
        tokens.admin,
        { name: 'Không có chủ', scopes: ['READ'] },
      );
      expect(missing.status).toBe(404);
      expect(
        (
          await send(
            'GET',
            `/users/${OBJECT_ID_404()}/agent-tokens`,
            tokens.admin,
          )
        ).status,
      ).toBe(404);
    });

    it.each([
      ['GET', `/users/${new Types.ObjectId().toHexString()}/agent-tokens`],
      ['POST', `/users/${new Types.ObjectId().toHexString()}/agent-tokens`],
      [
        'POST',
        `/users/${new Types.ObjectId().toHexString()}/agent-tokens/${new Types.ObjectId().toHexString()}/rotate`,
      ],
      [
        'DELETE',
        `/users/${new Types.ObjectId().toHexString()}/agent-tokens/${new Types.ObjectId().toHexString()}`,
      ],
    ] as const)(
      '%s %s: STAFF và MANAGER bị 403, không token bị 401',
      async (method, url) => {
        const body =
          method === 'POST' && url.endsWith('/agent-tokens')
            ? { name: 'x', scopes: ['READ'] }
            : undefined;
        expect((await send(method, url, tokens.staff, body)).status).toBe(403);
        expect((await send(method, url, tokens.manager, body)).status).toBe(
          403,
        );
        expect((await send(method, url, null, body)).status).toBe(401);
      },
    );
  });

  describe('sửa, bật/tắt, xóa mềm', () => {
    it('PATCH đổi tên/scope/hạn dùng và bỏ hạn (null); audit UPDATED chỉ có trường đổi; không đổi gì thì không thêm audit', async () => {
      const created = await createMine('staff', {
        name: 'Sửa được',
        scopes: ['READ'],
      });
      const id = created.body.data._id;
      const expiresAt = new Date(Date.now() + 86_400_000).toISOString();

      const updated = await send(
        'PATCH',
        `/me/agent-tokens/${id}`,
        tokens.staff,
        {
          name: 'Đã đổi tên',
          description: 'Mô tả mới',
          scopes: ['READ', 'WRITE_CARE_LOG'],
          expiresAt,
          rateLimit: 30,
        },
      );
      expect(updated.status).toBe(200);
      expect(updated.body.data).toMatchObject({
        name: 'Đã đổi tên',
        scopes: ['READ', 'WRITE_CARE_LOG'],
        rateLimit: 30,
      });
      const updates = (await auditRows(id)).filter(
        (r) => r.action === 'AGENT_CREDENTIAL_UPDATED',
      );
      expect(updates).toHaveLength(1);
      const fields = updates[0].changes.map((c: any) => c.field);
      expect(fields).toEqual(
        expect.arrayContaining([
          'name',
          'description',
          'scopes',
          'expiresAt',
          'rateLimit',
        ]),
      );
      expect(fields).not.toContain('tokenHash');

      const same = await send('PATCH', `/me/agent-tokens/${id}`, tokens.staff, {
        name: 'Đã đổi tên',
      });
      expect(same.status).toBe(200);
      expect(
        (await auditRows(id)).filter(
          (r) => r.action === 'AGENT_CREDENTIAL_UPDATED',
        ),
      ).toHaveLength(1);

      const cleared = await send(
        'PATCH',
        `/me/agent-tokens/${id}`,
        tokens.staff,
        { expiresAt: null },
      );
      expect(cleared.body.data.expiresAt).toBeNull();
    });

    it('expiresAt ở quá khứ khi sửa: 400 và không đổi gì', async () => {
      const created = await createMine('staff', { name: 'Hạn quá khứ' });
      const res = await send(
        'PATCH',
        `/me/agent-tokens/${created.body.data._id}`,
        tokens.staff,
        {
          expiresAt: '2020-01-01T00:00:00.000Z',
        },
      );
      expect(res.status).toBe(400);
    });

    it('tắt/bật: đảo ngược được; lặp lại là no-op (không thêm audit); tắt rồi đổi token bị 401, bật lại đổi được', async () => {
      const created = await createMine('staff', { name: 'Bật tắt' });
      const { _id: id, token } = created.body.data;
      const base = `/me/agent-tokens/${id}`;

      expect(
        (await send('POST', `${base}/enable`, tokens.staff)).body.data.status,
      ).toBe('ACTIVE');
      expect(
        (await auditRows(id)).filter(
          (r) => r.action === 'AGENT_CREDENTIAL_ENABLED',
        ),
      ).toHaveLength(0);

      const off = await send('POST', `${base}/disable`, tokens.staff);
      expect(off.body.data.status).toBe('DISABLED');
      await send('POST', `${base}/disable`, tokens.staff);
      expect(
        (await auditRows(id)).filter(
          (r) => r.action === 'AGENT_CREDENTIAL_DISABLED',
        ),
      ).toHaveLength(1);

      const denied = await exchange(token);
      expect(denied.status).toBe(401);
      expect(denied.body.message).toBe(GENERIC_401);

      expect(
        (await send('POST', `${base}/enable`, tokens.staff)).body.data.status,
      ).toBe('ACTIVE');
      expect((await exchange(token)).status).toBe(201);
    });

    it('xóa mềm: 204, khỏi danh sách, còn bản ghi có deletedAt + audit DELETED; token không đổi được; xóa lại là 404', async () => {
      const created = await createMine('manager', { name: 'Sẽ xóa' });
      const { _id: id, token } = created.body.data;
      const removed = await send(
        'DELETE',
        `/me/agent-tokens/${id}`,
        tokens.manager,
      );
      expect(removed.status).toBe(204);

      const list = await send(
        'GET',
        '/me/agent-tokens?limit=100',
        tokens.manager,
      );
      expect(list.body.data.some((r: any) => r._id === id)).toBe(false);
      expect((await rawCredential(id)).deletedAt).toBeInstanceOf(Date);
      expect(
        (await auditRows(id)).filter(
          (r) => r.action === 'AGENT_CREDENTIAL_DELETED',
        ),
      ).toHaveLength(1);

      const res = await exchange(token);
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(GENERIC_401);
      expect(
        (await send('DELETE', `/me/agent-tokens/${id}`, tokens.manager)).status,
      ).toBe(404);
    });
  });

  describe('đổi token lấy JWT ngắn hạn mang danh tính chủ', () => {
    it('token ACTIVE: JWT có sub = chủ, role hiện tại của chủ, agentCredentialId + tên + scopes, expiresIn; ghi lastUsed', async () => {
      const created = await createMine('manager', {
        name: 'Exchange ok',
        scopes: ['READ', 'WRITE_CARE_LOG'],
      });
      const { token, _id } = created.body.data;
      const res = await exchange(token);
      expect(res.status).toBe(201);
      expect(res.body.scopes).toEqual(['READ', 'WRITE_CARE_LOG']);
      expect(res.body.expiresIn).toBe(600);
      const payload = jwt.verify(res.body.accessToken);
      expect(payload.sub).toBe(ids.manager);
      expect(payload.role).toBe('MANAGER');
      expect(payload.agentCredentialId).toBe(_id);
      expect(payload.agentCredentialName).toBe('Exchange ok');

      // lastUsed ghi kiểu fire-and-forget: chờ ngắn cho tới khi thấy.
      let stored = await rawCredential(_id);
      for (let i = 0; i < 20 && !stored.lastUsedAt; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        stored = await rawCredential(_id);
      }
      expect(stored.lastUsedAt).toBeInstanceOf(Date);
    });

    it('role của JWT theo DB mỗi lần đổi: chủ được nâng quyền thì lần đổi sau mang role mới', async () => {
      const created = await createMine('promo', { name: 'Theo role chủ' });
      const { token } = created.body.data;
      const first = await exchange(token);
      expect(jwt.verify(first.body.accessToken).role).toBe('STAFF');

      await connection
        .collection('users')
        .updateOne(
          { _id: new Types.ObjectId(ids.promo) },
          { $set: { role: 'MANAGER', roles: ['MANAGER'] } },
        );
      const second = await exchange(token);
      expect(second.status).toBe(201);
      expect(jwt.verify(second.body.accessToken).role).toBe('MANAGER');
      await connection
        .collection('users')
        .updateOne(
          { _id: new Types.ObjectId(ids.promo) },
          { $set: { role: 'STAFF', roles: ['STAFF'] } },
        );
    });

    it('từ chối bằng đúng một thông điệp: token lạ, hết hạn, chủ bị khóa, chủ bị xóa, token mô hình cũ không có chủ', async () => {
      const unknown = await exchange(`rem_${'x'.repeat(43)}`);

      const expired = await createMine('staff', { name: 'Hết hạn' });
      await connection
        .collection('agent_credentials')
        .updateOne(
          { _id: new Types.ObjectId(expired.body.data._id) },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );
      const expiredRes = await exchange(expired.body.data.token);

      const blocked = await createMine('blockable', { name: 'Chủ bị khóa' });
      await connection
        .collection('users')
        .updateOne(
          { _id: new Types.ObjectId(ids.blockable) },
          { $set: { status: 'BLOCKED' } },
        );
      const blockedRes = await exchange(blocked.body.data.token);

      // Token cấp theo mô hình cũ (user dịch vụ, không có ownerId) không bao giờ đổi được.
      const legacyToken = `rem_${'L'.repeat(43)}`;
      await connection.collection('agent_credentials').insertOne({
        name: 'Legacy',
        description: '',
        ownerId: null,
        serviceUserId: new Types.ObjectId(),
        tokenHash: hashAgentToken(legacyToken),
        tokenPrefix: legacyToken.slice(0, 8),
        scopes: ['READ'],
        status: 'ACTIVE',
        expiresAt: null,
        revokedAt: null,
        deletedAt: null,
        lastUsedAt: null,
        lastUsedIp: null,
        createdBy: new Types.ObjectId(ids.admin),
        rateLimit: null,
      });
      const legacyRes = await exchange(legacyToken);

      for (const res of [unknown, expiredRes, blockedRes, legacyRes]) {
        expect(res.status).toBe(401);
        expect(res.body.message).toBe(GENERIC_401);
      }
    });

    it('chủ mất vai trò CRM (hạ xuống EDITOR) sau khi có token: lần đổi kế tiếp bị 401 cùng thông điệp chung, không cấp JWT', async () => {
      const created = await createMine('demote', { name: 'Chủ bị hạ vai trò' });
      const before = await exchange(created.body.data.token);
      expect(before.status).toBe(201);

      await connection
        .collection('users')
        .updateOne(
          { _id: new Types.ObjectId(ids.demote) },
          { $set: { role: 'EDITOR', roles: ['EDITOR'] } },
        );
      const after = await exchange(created.body.data.token);

      expect(after.status).toBe(401);
      expect(after.body.message).toBe(GENERIC_401);
      expect(after.body.data?.accessToken).toBeUndefined();
    });
  });

  describe('xoay vòng', () => {
    it('token cũ chết ngay, token mới dùng được; audit ROTATED không chứa token/băm', async () => {
      const created = await createMine('staff', { name: 'Rotate me' });
      const { token: oldToken, _id } = created.body.data;
      const rotated = await send(
        'POST',
        `/me/agent-tokens/${_id}/rotate`,
        tokens.staff,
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
  });

  describe('backend tự chặn theo scope của JWT agent và dấu vết audit', () => {
    const careLogBody = { content: 'Gọi lại khách', contactChannel: 'CALL' };
    let customerId: string;

    /** Chủ tạo token với `scopes` rồi đổi token thật, trả JWT agent + thông tin token. */
    const agentJwt = async (scopes: string[], ownerKey = 'admin') => {
      const name = `Scope ${scopes.join('+')} ${randomUUID().slice(0, 4)}`;
      const created = await createMine(ownerKey, { name, scopes });
      expect(created.status).toBe(201);
      const res = await exchange(created.body.data.token);
      expect(res.status).toBe(201);
      return {
        jwt: res.body.accessToken as string,
        credentialId: created.body.data._id as string,
        name,
      };
    };

    beforeAll(async () => {
      const res = await send('POST', '/crm/customers', tokens.admin, {
        fullName: 'Khách thử scope',
        phone: '0913000111',
      });
      expect(res.status).toBe(201);
      customerId = res.body.data.id;
    });

    it('token chỉ READ: GET được (200), POST care-logs bị 403 AGENT_SCOPE_DENIED và không tạo nhật ký', async () => {
      const read = await agentJwt(['READ']);
      expect(
        (await send('GET', `/crm/customers/${customerId}`, read.jwt)).status,
      ).toBe(200);

      const post = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        read.jwt,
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
      const logout = await send('POST', '/auth/logout', read.jwt);
      expect(logout.status).toBe(403);
      expect(logout.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('token READ + WRITE_CARE_LOG: ghi nhật ký được (201); audit actor = CHỦ, nguồn AI, kèm id + tên token; route ghi khác vẫn 403', async () => {
      const write = await agentJwt(['READ', 'WRITE_CARE_LOG']);
      const post = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        write.jwt,
        careLogBody,
      );
      expect(post.status).toBe(201);
      const stored = (await connection
        .collection('care_logs')
        .findOne({ _id: new Types.ObjectId(post.body.data.id) })) as any;
      expect(stored.content).toBe(careLogBody.content);

      const audit = (await auditRows(post.body.data.id)).find(
        (r) => r.action === 'CARE_LOG_CREATED',
      );
      expect(audit).toBeDefined();
      expect(audit.actorId.toHexString()).toBe(ids.admin);
      expect(audit.actorRole).toBe('ADMIN');
      expect(audit.source).toBe('AI');
      expect(String(audit.agentCredentialId)).toBe(write.credentialId);
      expect(audit.agentCredentialName).toBe(write.name);

      const phone = await send(
        'POST',
        `/crm/customers/${customerId}/phone-views`,
        write.jwt,
      );
      expect(phone.status).toBe(403);
      expect(phone.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('token chỉ WRITE_CARE_LOG: POST được nhưng GET bị 403 (không có READ)', async () => {
      const onlyWrite = await agentJwt(['WRITE_CARE_LOG']);
      expect(
        (
          await send(
            'POST',
            `/crm/customers/${customerId}/care-logs`,
            onlyWrite.jwt,
            careLogBody,
          )
        ).status,
      ).toBe(201);
      const get = await send(
        'GET',
        `/crm/customers/${customerId}`,
        onlyWrite.jwt,
      );
      expect(get.status).toBe(403);
      expect(get.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('AI không rộng hơn chủ: chủ là nhân viên ngoài nhóm chăm sóc thì GET khách vẫn 404 dù có scope READ', async () => {
      const staffAi = await agentJwt(['READ'], 'staff');
      const res = await send(
        'GET',
        `/crm/customers/${customerId}`,
        staffAi.jwt,
      );
      expect(res.status).toBe(404);
    });

    it('JWT agent không tự quản lý token: /me/agent-tokens và /users/:id/agent-tokens bị 403 AGENT_SCOPE_DENIED dù chủ là Admin đủ scope', async () => {
      const full = await agentJwt(['READ', 'WRITE_CARE_LOG', 'PROPOSE']);
      const attempts: Array<['GET' | 'POST', string, unknown?]> = [
        ['GET', '/me/agent-tokens'],
        ['POST', '/me/agent-tokens', { name: 'AI tự cấp', scopes: ['READ'] }],
        ['GET', `/users/${ids.staff}/agent-tokens`],
        [
          'POST',
          `/users/${ids.staff}/agent-tokens`,
          { name: 'AI tự cấp hộ', scopes: ['READ'] },
        ],
      ];
      for (const [method, url, body] of attempts) {
        const res = await send(method, url, full.jwt, body);
        expect({ url, status: res.status, code: res.body.errorCode }).toEqual({
          url,
          status: 403,
          code: 'AGENT_SCOPE_DENIED',
        });
      }
      expect(
        await connection
          .collection('agent_credentials')
          .countDocuments({ name: { $in: ['AI tự cấp', 'AI tự cấp hộ'] } }),
      ).toBe(0);
    });

    it('JWT agent cấp trước khi có claim agentScopes (ký thẳng, không scope) bị từ chối cả GET', async () => {
      const legacy = jwt.sign(
        {
          sub: ids.admin,
          email: 'admin@agent.test',
          role: 'ADMIN',
          roles: ['ADMIN'],
          agentCredentialId: new Types.ObjectId().toHexString(),
        },
        { expiresIn: '10m' },
      );
      const res = await send('GET', `/crm/customers/${customerId}`, legacy);
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('người dùng thường không bị ảnh hưởng: JWT thường vẫn ghi được care-logs, audit không có dấu vết token AI', async () => {
      const res = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        tokens.admin,
        careLogBody,
      );
      expect(res.status).toBe(201);
      const audit = (await auditRows(res.body.data.id)).find(
        (r) => r.action === 'CARE_LOG_CREATED',
      );
      expect(audit.agentCredentialId ?? null).toBeNull();
      expect(audit.agentCredentialName ?? null).toBeNull();
    });
  });
});

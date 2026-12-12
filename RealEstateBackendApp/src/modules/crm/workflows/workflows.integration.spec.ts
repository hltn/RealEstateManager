/**
 * INTEGRATION: workflow chăm sóc khách W2/W3 (tài liệu 03) qua AuthModule + AgentCredentialsModule + CrmModule THẬT
 * (guard toàn cục, ValidationPipe, GlobalExceptionFilter, @fastify/multipart) trên MongoDB Replica Set thật (in-memory) và
 * Redis THẬT (idempotency; `docker compose -f docker-compose.dev.yml up -d --wait`, key có tiền tố riêng mỗi lần chạy).
 * Spec nằm cạnh module chứ không trong `__integration__` để bộ kiểm cấu trúc (đếm đúng 28 spec crm-*) không đổi.
 * Cookie plugin bị giả lập như crm-ai-reminders.integration.spec; RequestContext dựng bằng hook.
 */
import { randomUUID } from 'crypto';
import fastifyMultipart from '@fastify/multipart';
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Types } from 'mongoose';
import { GlobalExceptionFilter } from '../../../common/filters/global-exception.filter';
import { requestContextStorage } from '../../../common/services/request-context.service';
import { createMemoryReplSet } from '../../../shared/database/memory-replset.fixture';
import { FeatureFlagModule } from '../../../shared/feature-flags/feature-flag.module';
import { AgentCredentialsModule } from '../../agent-credentials/agent-credentials.module';
import { AuthModule } from '../../auth/auth.module';
import { CrmModule } from '../crm.module';
import { CrmSeedService } from '../seed/crm-seed.service';
import { getWorkflowAssetText } from './workflow-assets';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
const RUN_ID = randomUUID().slice(0, 8);

const multipart = (
  filename: string,
  mimeType: string,
  content: Buffer,
  field = 'file',
) => {
  const boundary = `----it${randomUUID().slice(0, 8)}`;
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return {
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
};

/** File JSON hợp lệ nhỏ nhất (3 nút, có vòng), đủ để thử nhiều bản mà không kéo cả file Simona. */
const smallFile = (name: string, title = 'Gọi lần đầu') => ({
  schemaVersion: 1,
  name,
  startNode: 'N01',
  nodes: [
    { code: 'N01', title, kind: 'CALL' },
    { code: 'N02', title: 'Chờ phản hồi', kind: 'DECISION' },
    { code: 'N03', title: 'Xong', kind: 'END' },
  ],
  edges: [
    { from: 'N01', to: 'N02', label: 'đã gọi' },
    { from: 'N02', to: 'N01', label: 'chưa nghe máy' },
    { from: 'N02', to: 'N03', label: 'đồng ý' },
  ],
});

describe('Workflow CSKH: upload, xem trước, công bố, lưu trữ (module CRM thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  const send = async (
    method: 'GET' | 'POST',
    url: string,
    token: string | null,
    options: {
      payload?: unknown;
      headers?: Record<string, string>;
    } = {},
  ) => {
    const res = await app.inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
      payload: options.payload as never,
    });
    return {
      status: res.statusCode,
      body:
        res.body && res.body.startsWith('{') ? JSON.parse(res.body) : undefined,
      raw: res.body,
      headers: res.headers,
    };
  };

  /** Tải file lên bằng multipart; `key` là X-Idempotency-Key (mặc định mỗi lần một khóa mới). */
  const upload = (
    url: string,
    token: string,
    content: Buffer | string | object,
    opts: { filename?: string; mime?: string; key?: string | null } = {},
  ) => {
    const buffer = Buffer.isBuffer(content)
      ? content
      : Buffer.from(
          typeof content === 'string' ? content : JSON.stringify(content),
          'utf8',
        );
    const { payload, headers } = multipart(
      opts.filename ?? 'workflow.json',
      opts.mime ?? 'application/json',
      buffer,
    );
    const key = opts.key === undefined ? randomUUID() : opts.key;
    return send('POST', url, token, {
      payload,
      headers: { ...headers, ...(key ? { 'x-idempotency-key': key } : {}) },
    });
  };

  const create = (
    token: string,
    content: Buffer | string | object,
    opts = {},
  ) => upload('/crm/workflows', token, content, opts);
  const publish = (
    token: string,
    id: string,
    key: string | null = randomUUID(),
  ) =>
    send('POST', `/crm/workflows/${id}/publish`, token, {
      headers: key ? { 'x-idempotency-key': key } : {},
    });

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

  const auditOf = (workflowId: string) =>
    connection
      .collection('crm_audit_logs')
      .find({
        entityType: 'WORKFLOW',
        entityId: new Types.ObjectId(workflowId),
      })
      .sort({ createdAt: 1, _id: 1 })
      .toArray() as Promise<any[]>;

  const versionRows = (workflowId: string) =>
    connection
      .collection('care_workflow_versions')
      .find({ workflowId: new Types.ObjectId(workflowId) })
      .sort({ version: 1 })
      .toArray() as Promise<any[]>;

  beforeAll(async () => {
    process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
    process.env.CRM_ENABLED = 'true';
    process.env.CRM_PII_ENCRYPTION_KEY = 'ab'.repeat(32);
    process.env.REDIS_KEY_PREFIX = `it-workflows-${RUN_ID}:`;
    replSet = await createMemoryReplSet();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: 'qa-workflows-secret' })],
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
    // Giống main.ts: tầng multipart cho phép tới 5 MB, từng route tự siết lại giới hạn của mình.
    await app.register(fastifyMultipart, {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5 },
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    connection = app.get<Connection>(getConnectionToken());
    await Promise.all(
      connection.modelNames().map((name) => connection.model(name).init()),
    );
    await app.get(CrmSeedService).seedAll();

    ids.lan = await insertUser('lan@wf.test', 'STAFF');
    ids.minh = await insertUser('minh@wf.test', 'STAFF');
    ids.admin = await insertUser('admin@wf.test', 'ADMIN');
    ids.viewer = await insertUser('viewer@wf.test', 'EDITOR');
    tokens.lan = await login('lan@wf.test');
    tokens.minh = await login('minh@wf.test');
    tokens.admin = await login('admin@wf.test');
    tokens.viewer = await login('viewer@wf.test');
  });

  afterAll(async () => {
    delete process.env.AUTH_LOGIN_THROTTLE_LIMIT;
    delete process.env.CRM_ENABLED;
    delete process.env.CRM_PII_ENCRYPTION_KEY;
    delete process.env.REDIS_KEY_PREFIX;
    await app?.close();
    await replSet?.stop();
  });

  describe('hướng dẫn và file tải về', () => {
    it('guide trả giới hạn, loại nút, prompt và danh sách file; cần đăng nhập', async () => {
      expect((await send('GET', '/crm/workflows/guide', null)).status).toBe(
        401,
      );
      const res = await send('GET', '/crm/workflows/guide', tokens.lan);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        schemaVersion: 1,
        limits: { maxNodes: 200, maxEdges: 500, maxFileBytes: 2 * 1024 * 1024 },
      });
      expect(res.body.data.nodeKinds).toContain('MEETING');
      expect(res.body.data.prompt).toContain('KHÔNG BỊA');
      expect(res.body.data.files.map((f: any) => f.key)).toEqual([
        'schema',
        'sample',
        'error-sample',
      ]);
    });

    it('tải JSON Schema đúng nguyên văn file backend dùng để kiểm tra, kèm Content-Disposition; key lạ 404', async () => {
      const res = await send(
        'GET',
        '/crm/workflows/guide/files/schema',
        tokens.lan,
      );
      expect(res.status).toBe(200);
      expect(res.raw).toBe(getWorkflowAssetText('schema'));
      expect(res.headers['content-disposition']).toContain(
        'care-workflow.schema.json',
      );
      expect(String(res.headers['content-type'])).toContain('application/json');
      const unknown = await send(
        'GET',
        '/crm/workflows/guide/files/..%2Fpackage',
        tokens.lan,
      );
      expect(unknown.status).toBe(404);
    });
  });

  describe('vòng đời: tạo, xem trước, công bố, bản mới, lưu trữ', () => {
    let workflowId: string;
    let v1Snapshot: any;

    it('tải file mẫu Simona (71 nút, 91 cạnh) lên: 201, workflow DRAFT, bản 1 là bản xem trước, không cảnh báo', async () => {
      const res = await create(tokens.lan, getWorkflowAssetText('sample'), {
        filename: 'care-workflow-simona.json',
      });
      expect(res.status).toBe(201);
      const data = res.body.data;
      workflowId = data.id;
      expect(data).toMatchObject({
        status: 'DRAFT',
        currentVersion: null,
        lastVersion: 1,
        hasPreview: true,
        current: null,
      });
      expect(data.preview).toMatchObject({
        version: 1,
        status: 'DRAFT',
        nodeCount: 71,
        edgeCount: 91,
        warningCount: 0,
        startNode: 'N01',
        source: { fileName: 'care-workflow-simona.json' },
      });
      expect(data.preview.nodes).toHaveLength(71);
      expect(data.preview.edges).toHaveLength(91);
      expect(data.preview.source.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(data.versions).toHaveLength(1);

      const rows = await versionRows(workflowId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ version: 1, status: 'DRAFT' });
      expect(String(rows[0].createdBy)).toBe(ids.lan);
      const header = await connection
        .collection('care_workflows')
        .findOne({ _id: new Types.ObjectId(workflowId) });
      expect(String(header?.ownerId)).toBe(ids.lan);
    });

    it('audit WORKFLOW_CREATED ghi người thực hiện và nguồn WEB, trong cùng transaction với dữ liệu', async () => {
      const audit = await auditOf(workflowId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        entityType: 'WORKFLOW',
        action: 'WORKFLOW_CREATED',
        source: 'WEB',
        actorName: 'User lan@wf.test',
      });
      expect(String(audit[0].actorId)).toBe(ids.lan);
    });

    it('chưa công bố thì chưa có bản hiện hành; danh sách của chủ có workflow này', async () => {
      const list = await send('GET', '/crm/workflows', tokens.lan);
      expect(list.status).toBe(200);
      const row = list.body.data.find((w: any) => w.id === workflowId);
      expect(row).toMatchObject({ status: 'DRAFT', hasPreview: true });
      expect(row).not.toHaveProperty('preview');
      expect(list.body.meta).toMatchObject({ page: 1, limit: 20 });
    });

    it('công bố: bản 1 thành PUBLISHED, workflow ACTIVE, audit WORKFLOW_PUBLISHED', async () => {
      const res = await publish(tokens.lan, workflowId);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        status: 'ACTIVE',
        currentVersion: 1,
        hasPreview: false,
        preview: null,
        current: { version: 1, status: 'PUBLISHED', nodeCount: 71 },
      });
      expect(res.body.data.current.publishedAt).toBeTruthy();
      const rows = await versionRows(workflowId);
      v1Snapshot = rows[0];
      expect(v1Snapshot.status).toBe('PUBLISHED');
      expect(String(v1Snapshot.publishedBy)).toBe(ids.lan);

      const audit = await auditOf(workflowId);
      expect(audit.map((a) => a.action)).toEqual([
        'WORKFLOW_CREATED',
        'WORKFLOW_PUBLISHED',
      ]);
      expect(audit[1].changes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: 'currentVersion',
            from: null,
            to: 1,
          }),
        ]),
      );
    });

    it('công bố lần nữa khi không có bản xem trước: 409 WORKFLOW_NOTHING_TO_PUBLISH, dữ liệu không đổi', async () => {
      const res = await publish(tokens.lan, workflowId);
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('WORKFLOW_NOTHING_TO_PUBLISH');
      expect(await auditOf(workflowId)).toHaveLength(2);
    });

    it('tải bản mới: ra bản 2 xem trước, bản 1 đã công bố GIỮ NGUYÊN từng byte và vẫn là bản hiện hành', async () => {
      const res = await upload(
        `/crm/workflows/${workflowId}/versions`,
        tokens.lan,
        smallFile('Bản rút gọn'),
      );
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        status: 'ACTIVE',
        currentVersion: 1,
        lastVersion: 2,
        hasPreview: true,
        current: { version: 1, nodeCount: 71 },
        preview: { version: 2, status: 'DRAFT', nodeCount: 3, edgeCount: 3 },
      });
      expect(
        res.body.data.versions.map((v: any) => [v.version, v.status]),
      ).toEqual([
        [2, 'DRAFT'],
        [1, 'PUBLISHED'],
      ]);
      const rows = await versionRows(workflowId);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual(v1Snapshot);
    });

    it('công bố bản 2: bản hiện hành đổi sang 2, bản 1 vẫn bất biến', async () => {
      const res = await publish(tokens.lan, workflowId);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        currentVersion: 2,
        current: { version: 2, status: 'PUBLISHED' },
        preview: null,
      });
      const rows = await versionRows(workflowId);
      expect(rows[0]).toEqual(v1Snapshot);
      expect(rows[1].status).toBe('PUBLISHED');
    });

    it('hai lần công bố đồng thời: đúng một lần thắng, lần kia 409', async () => {
      await upload(
        `/crm/workflows/${workflowId}/versions`,
        tokens.lan,
        smallFile('Bản ba', 'Gọi lần ba'),
      );
      const [a, b] = await Promise.all([
        publish(tokens.lan, workflowId),
        publish(tokens.lan, workflowId),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const detail = await send(
        'GET',
        `/crm/workflows/${workflowId}`,
        tokens.lan,
      );
      expect(detail.body.data).toMatchObject({
        currentVersion: 3,
        lastVersion: 3,
      });
    });

    it('hai lần tải bản mới đồng thời không trùng số bản', async () => {
      const [a, b] = await Promise.all([
        upload(
          `/crm/workflows/${workflowId}/versions`,
          tokens.lan,
          smallFile('X'),
        ),
        upload(
          `/crm/workflows/${workflowId}/versions`,
          tokens.lan,
          smallFile('Y'),
        ),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      const numbers = (await versionRows(workflowId)).map((r) => r.version);
      expect(numbers).toEqual([1, 2, 3, 4, 5]);
    });

    it('lưu trữ: ARCHIVED, ẩn khỏi danh sách mặc định, hiện khi lọc status=ARCHIVED; audit', async () => {
      const res = await send(
        'POST',
        `/crm/workflows/${workflowId}/archive`,
        tokens.lan,
      );
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        status: 'ARCHIVED',
        currentVersion: 3,
        hasPreview: false,
      });
      expect(res.body.data.archivedAt).toBeTruthy();
      const hidden = await send('GET', '/crm/workflows', tokens.lan);
      expect(hidden.body.data.map((w: any) => w.id)).not.toContain(workflowId);
      const shown = await send(
        'GET',
        '/crm/workflows?status=ARCHIVED',
        tokens.lan,
      );
      expect(shown.body.data.map((w: any) => w.id)).toContain(workflowId);
      const audit = await auditOf(workflowId);
      expect(audit[audit.length - 1].action).toBe('WORKFLOW_ARCHIVED');
      // Bản đã công bố vẫn còn nguyên để khách đang chạy đọc được.
      expect((await versionRows(workflowId))[0]).toEqual(v1Snapshot);
    });

    it('workflow đã lưu trữ: tải bản mới, công bố, lưu trữ lại đều 409 WORKFLOW_STATE_INVALID', async () => {
      const up = await upload(
        `/crm/workflows/${workflowId}/versions`,
        tokens.lan,
        smallFile('Z'),
      );
      expect(up.status).toBe(409);
      expect(up.body.errorCode).toBe('WORKFLOW_STATE_INVALID');
      expect((await publish(tokens.lan, workflowId)).body.errorCode).toBe(
        'WORKFLOW_STATE_INVALID',
      );
      const again = await send(
        'POST',
        `/crm/workflows/${workflowId}/archive`,
        tokens.lan,
      );
      expect(again.status).toBe(409);
      expect(again.body.errorCode).toBe('WORKFLOW_STATE_INVALID');
    });
  });

  describe('chỉ chủ workflow (người khác, kể cả Quản trị, nhận 404)', () => {
    let workflowId: string;

    beforeAll(async () => {
      const res = await create(tokens.lan, smallFile('Của Lan'));
      workflowId = res.body.data.id;
    });

    it.each([
      ['Nhân viên khác', 'minh'],
      ['Quản trị', 'admin'],
    ])(
      '%s: xem, tải bản mới, công bố, lưu trữ đều 404 WORKFLOW_NOT_FOUND và không đổi gì',
      async (_name, who) => {
        const before = await versionRows(workflowId);
        const auditBefore = await auditOf(workflowId);
        const responses = [
          await send('GET', `/crm/workflows/${workflowId}`, tokens[who]),
          await upload(
            `/crm/workflows/${workflowId}/versions`,
            tokens[who],
            smallFile('Chen ngang'),
          ),
          await publish(tokens[who], workflowId),
          await send(
            'POST',
            `/crm/workflows/${workflowId}/archive`,
            tokens[who],
          ),
        ];
        for (const res of responses) {
          expect(res.status).toBe(404);
          expect(res.body.errorCode).toBe('WORKFLOW_NOT_FOUND');
        }
        expect(await versionRows(workflowId)).toEqual(before);
        expect(await auditOf(workflowId)).toHaveLength(auditBefore.length);
        const mine = await connection
          .collection('care_workflows')
          .findOne({ _id: new Types.ObjectId(workflowId) });
        expect(mine).toMatchObject({ status: 'DRAFT', lastVersion: 1 });
      },
    );

    it('danh sách của người khác không có workflow của Lan; id lạ cũng 404', async () => {
      const list = await send('GET', '/crm/workflows?limit=100', tokens.minh);
      expect(list.status).toBe(200);
      expect(list.body.data.map((w: any) => w.id)).not.toContain(workflowId);
      expect(list.body.meta.total).toBe(0);
      const ghost = await send(
        'GET',
        `/crm/workflows/${new Types.ObjectId().toHexString()}`,
        tokens.lan,
      );
      expect(ghost.status).toBe(404);
      const bad = await send('GET', '/crm/workflows/khong-phai-id', tokens.lan);
      expect(bad.status).toBe(400);
    });

    it('tài khoản ngoài CRM (EDITOR) bị chặn, chưa đăng nhập 401', async () => {
      expect((await send('GET', '/crm/workflows', tokens.viewer)).status).toBe(
        403,
      );
      expect((await send('GET', '/crm/workflows', null)).status).toBe(401);
    });

    it('token AI của chính chủ cũng bị chặn cứng toàn vùng /crm/workflows', async () => {
      const created = await send('POST', '/me/agent-tokens', tokens.lan, {
        payload: {
          name: 'AI của Lan',
          scopes: ['READ', 'PROPOSE', 'WRITE_CARE_LOG'],
        },
        headers: { 'x-idempotency-key': randomUUID() },
      });
      expect(created.status).toBe(201);
      const exchanged = await send(
        'POST',
        '/auth/agent-tokens/exchange',
        null,
        {
          payload: { token: created.body.data.token },
        },
      );
      const agentToken = exchanged.body.accessToken as string;
      expect((await send('GET', '/crm/workflows', agentToken)).status).toBe(
        403,
      );
      expect(
        (await send('GET', `/crm/workflows/${workflowId}`, agentToken)).status,
      ).toBe(403);
      expect(
        (await upload('/crm/workflows', agentToken, smallFile('AI tự tạo')))
          .status,
      ).toBe(403);
      expect((await publish(agentToken, workflowId)).status).toBe(403);
    });
  });

  describe('Idempotency-Key', () => {
    it('gửi lại tạo workflow cùng khóa: trả đúng kết quả cũ, chỉ có một workflow và một bản', async () => {
      const key = randomUUID();
      const file = smallFile('Gửi lặp');
      const first = await create(tokens.minh, file, { key });
      const second = await create(tokens.minh, file, { key });
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.body.data.id).toBe(first.body.data.id);
      const count = await connection
        .collection('care_workflows')
        .countDocuments({
          name: 'Gửi lặp',
          ownerId: new Types.ObjectId(ids.minh),
        });
      expect(count).toBe(1);
      expect(await versionRows(first.body.data.id)).toHaveLength(1);
    });

    it('cùng khóa nhưng người khác: không nhận lại kết quả của người trước (khóa gắn theo người dùng)', async () => {
      const key = randomUUID();
      const a = await create(tokens.minh, smallFile('Khóa chung A'), { key });
      const b = await create(tokens.lan, smallFile('Khóa chung B'), { key });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(b.body.data.id).not.toBe(a.body.data.id);
      expect(b.body.data.name).toBe('Khóa chung B');
    });

    it('gửi lại công bố và tải bản mới cùng khóa chỉ tác động một lần', async () => {
      const made = await create(tokens.minh, smallFile('Khóa công bố'));
      const id = made.body.data.id;
      const publishKey = randomUUID();
      const p1 = await publish(tokens.minh, id, publishKey);
      const p2 = await publish(tokens.minh, id, publishKey);
      expect([p1.status, p2.status]).toEqual([201, 201]);
      const versionKey = randomUUID();
      const u1 = await upload(
        `/crm/workflows/${id}/versions`,
        tokens.minh,
        smallFile('v2'),
        { key: versionKey },
      );
      const u2 = await upload(
        `/crm/workflows/${id}/versions`,
        tokens.minh,
        smallFile('v2'),
        { key: versionKey },
      );
      expect(u1.status).toBe(201);
      expect(u2.status).toBe(201);
      expect(await versionRows(id)).toHaveLength(2);
      const audit = await auditOf(id);
      expect(audit.map((a) => a.action)).toEqual([
        'WORKFLOW_CREATED',
        'WORKFLOW_PUBLISHED',
        'WORKFLOW_VERSION_UPLOADED',
      ]);
    });
  });

  describe('file sai: 415, 422, 413, 400', () => {
    const countWorkflows = () =>
      connection.collection('care_workflows').countDocuments({});

    it('file lỗi mẫu: 422 WORKFLOW_VALIDATION_FAILED kèm lỗi theo đường dẫn JSON và cảnh báo nút mồ côi, không ghi gì', async () => {
      const before = await countWorkflows();
      const res = await create(
        tokens.lan,
        getWorkflowAssetText('error-sample'),
        {
          filename: 'care-workflow-loi.json',
        },
      );
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('WORKFLOW_VALIDATION_FAILED');
      expect(res.body.details.errors.map((e: any) => e.path).sort()).toEqual([
        '/edges/1/to',
        '/nodes/2/code',
      ]);
      expect(res.body.details.warnings.map((w: any) => w.code)).toEqual([
        'ORPHAN_NODE',
      ]);
      expect(await countWorkflows()).toBe(before);
    });

    it('HTML, Word, JSON hỏng: 415 WORKFLOW_FORMAT_UNSUPPORTED kèm gợi ý chuyển sang JSON', async () => {
      const before = await countWorkflows();
      const cases: [Buffer | string, string, string][] = [
        [
          '<!doctype html><html><body>x</body></html>',
          'tai-lieu.html',
          'text/html',
        ],
        [
          JSON.stringify(smallFile('A')),
          'tai-lieu.docx',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ],
        ['{ hỏng', 'hong.json', 'application/json'],
        [JSON.stringify(smallFile('A')), 'a.json', 'application/pdf'],
      ];
      for (const [content, filename, mime] of cases) {
        const res = await create(tokens.lan, content, { filename, mime });
        expect(res.status).toBe(415);
        expect(res.body.errorCode).toBe('WORKFLOW_FORMAT_UNSUPPORTED');
        expect(res.body.details.hint).toContain('JSON');
      }
      expect(await countWorkflows()).toBe(before);
    });

    it('JSON chứa __proto__ hoặc trường lạ bị 422 đúng đường dẫn', async () => {
      const text =
        '{"schemaVersion":1,"name":"x","startNode":"N01","nodes":[{"code":"N01","title":"A","kind":"END","__proto__":{"admin":true}}],"edges":[],"extra":1}';
      const res = await create(tokens.lan, text);
      expect(res.status).toBe(422);
      expect(res.body.details.errors.map((e: any) => e.path)).toEqual(
        expect.arrayContaining(['/nodes/0/__proto__', '/extra']),
      );
    });

    it('file quá 2 MB: 422 khi vừa vượt, 413 FILE_TOO_LARGE khi vượt hẳn tầng multipart', async () => {
      const over = {
        ...smallFile('To'),
        description: 'x'.repeat(2 * 1024 * 1024 + 100),
      };
      const slightly = await create(tokens.lan, over);
      expect(slightly.status).toBe(422);
      expect(slightly.body.details.errors[0].message).toContain('2 MB');
      const huge = await create(
        tokens.lan,
        Buffer.alloc(3 * 1024 * 1024, 0x20),
      );
      expect(huge.status).toBe(413);
      expect(huge.body.errorCode).toBe('FILE_TOO_LARGE');
    });

    it('thiếu file hoặc không phải multipart: 400', async () => {
      const wrongField = multipart(
        'a.json',
        'application/json',
        Buffer.from('{}'),
        'khac',
      );
      const missing = await send(
        'POST',
        '/crm/workflows',
        tokens.lan,
        wrongField,
      );
      expect(missing.status).toBe(400);
      const notMultipart = await send('POST', '/crm/workflows', tokens.lan, {
        payload: { a: 1 },
      });
      expect(notMultipart.status).toBe(400);
    });

    it('tải bản mới bị lỗi file thì không sinh bản và không tăng bộ đếm', async () => {
      const made = await create(tokens.lan, smallFile('Giữ nguyên'));
      const id = made.body.data.id;
      const bad = await upload(
        `/crm/workflows/${id}/versions`,
        tokens.lan,
        '{ hỏng',
      );
      expect(bad.status).toBe(415);
      expect(await versionRows(id)).toHaveLength(1);
      const header = await connection
        .collection('care_workflows')
        .findOne({ _id: new Types.ObjectId(id) });
      expect(header?.lastVersion).toBe(1);
    });
  });

  describe('danh sách {data, meta}', () => {
    it('phân trang và lọc theo trạng thái', async () => {
      for (const name of ['P1', 'P2', 'P3']) {
        await create(tokens.admin, smallFile(name));
      }
      const page1 = await send(
        'GET',
        '/crm/workflows?limit=2&page=1',
        tokens.admin,
      );
      expect(page1.body.data).toHaveLength(2);
      expect(page1.body.meta).toEqual({
        total: 3,
        page: 1,
        limit: 2,
        totalPages: 2,
      });
      const page2 = await send(
        'GET',
        '/crm/workflows?limit=2&page=2',
        tokens.admin,
      );
      expect(page2.body.data).toHaveLength(1);
      const active = await send(
        'GET',
        '/crm/workflows?status=ACTIVE',
        tokens.admin,
      );
      expect(active.body.data).toHaveLength(0);
      const bad = await send('GET', '/crm/workflows?status=KHAC', tokens.admin);
      expect(bad.status).toBe(400);
    });
  });
});

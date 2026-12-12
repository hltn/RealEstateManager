/**
 * INTEGRATION: workflow trên MỘT khách (W5, tài liệu 03 mục 3.3) qua AuthModule + AgentCredentialsModule + CrmModule THẬT
 * trên MongoDB Replica Set thật (in-memory) và Redis thật (`docker compose -f docker-compose.dev.yml up -d --wait`).
 * Spec nằm cạnh module (như workflows.integration.spec) để bộ kiểm cấu trúc không đổi. Các mục W7/W7b thêm describe vào
 * CHÍNH file này vì dùng chung bộ dữ liệu (khách, workflow, token).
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
import { withTransaction } from '../../../shared/database/with-transaction.util';
import { FeatureFlagModule } from '../../../shared/feature-flags/feature-flag.module';
import { AgentCredentialsModule } from '../../agent-credentials/agent-credentials.module';
import { AuthModule } from '../../auth/auth.module';
import { CareTeamService } from '../care-teams/care-team.service';
import { CareRole } from '../customers/customer.constants';
import { CustomerAccessService } from '../customers/access/customer-access.service';
import { CrmModule } from '../crm.module';
import { ReminderDispatchService } from '../reminders/reminder-dispatch.service';
import { CrmSeedService } from '../seed/crm-seed.service';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
const RUN_ID = randomUUID().slice(0, 8);

const multipart = (content: Buffer) => {
  const boundary = `----it${randomUUID().slice(0, 8)}`;
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="workflow.json"\r\nContent-Type: application/json\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return {
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
};

/** 4 nút, có vòng: N01 (gọi) -> N02 (quyết định) -> N01 | N03 (hẹn gặp) -> N04 (kết thúc). */
const smallFile = (name: string) => ({
  schemaVersion: 1,
  name,
  startNode: 'N01',
  nodes: [
    { code: 'N01', title: 'Gọi lần đầu', kind: 'CALL' },
    { code: 'N02', title: 'Chờ phản hồi', kind: 'DECISION' },
    { code: 'N03', title: 'Hẹn gặp', kind: 'MEETING' },
    { code: 'N04', title: 'Xong', kind: 'END' },
  ],
  edges: [
    { from: 'N01', to: 'N02', label: 'đã gọi' },
    { from: 'N02', to: 'N01', label: 'chưa nghe máy' },
    { from: 'N02', to: 'N03', label: 'đồng ý gặp' },
    { from: 'N03', to: 'N04', label: 'đã gặp' },
  ],
});

describe('Workflow trên một khách: bật/tắt theo dõi, lọc, đổi phụ trách chính (module CRM thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let lanWorkflow: string;
  let lanWorkflowV2Only: string;
  let minhWorkflow: string;

  const send = async (
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    token: string | null,
    options: { payload?: unknown; headers?: Record<string, string> } = {},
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
    };
  };

  const insertUser = async (email: string, role: string, extra = {}) => {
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
      ...extra,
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

  /** Token AI của một tài khoản: trả JWT đã đổi (role của chủ, kèm scope). */
  const agentJwt = async (ownerKey: string, scopes: string[]) => {
    const created = await send('POST', '/me/agent-tokens', tokens[ownerKey], {
      payload: { name: `AI ${ownerKey} ${randomUUID().slice(0, 4)}`, scopes },
      headers: { 'x-idempotency-key': randomUUID() },
    });
    expect(created.status).toBe(201);
    const exchanged = await send('POST', '/auth/agent-tokens/exchange', null, {
      payload: { token: created.body.data.token },
    });
    expect(exchanged.status).toBe(201);
    return exchanged.body.accessToken as string;
  };

  const createWorkflow = async (
    ownerKey: string,
    name: string,
    isPublished = true,
  ) => {
    const { payload, headers } = multipart(
      Buffer.from(JSON.stringify(smallFile(name)), 'utf8'),
    );
    const created = await send('POST', '/crm/workflows', tokens[ownerKey], {
      payload,
      headers: { ...headers, 'x-idempotency-key': randomUUID() },
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    if (isPublished) {
      const published = await send(
        'POST',
        `/crm/workflows/${id}/publish`,
        tokens[ownerKey],
        { headers: { 'x-idempotency-key': randomUUID() } },
      );
      expect(published.status).toBe(201);
    }
    return id;
  };

  /** Khách do `ownerKey` tạo (người tạo là phụ trách chính), mời thêm các thành viên phụ. */
  const createCustomer = async (
    ownerKey: string,
    name: string,
    phone: string,
    members: string[] = [],
  ) => {
    const created = await send('POST', '/crm/customers', tokens[ownerKey], {
      payload: { fullName: name, phone },
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    if (members.length > 0) {
      const invited = await send(
        'POST',
        `/crm/customers/${id}/care-team/members`,
        tokens.admin,
        { payload: { userIds: members.map((key) => ids[key]) } },
      );
      expect(invited.status).toBe(201);
    }
    return id;
  };

  const putCare = (
    token: string,
    customerId: string,
    payload: Record<string, unknown>,
  ) =>
    send('PUT', `/crm/customers/${customerId}/agent-care`, token, { payload });
  const view = (token: string, customerId: string) =>
    send('GET', `/crm/customers/${customerId}/workflow`, token);
  const progressRows = (customerId: string) =>
    connection
      .collection('customer_workflow_progress')
      .find({ customerId: new Types.ObjectId(customerId) })
      .sort({ createdAt: 1, _id: 1 })
      .toArray() as Promise<any[]>;
  const auditRows = (customerId: string, action: string) =>
    connection
      .collection('crm_audit_logs')
      .find({ customerId: new Types.ObjectId(customerId), action })
      .toArray() as Promise<any[]>;

  beforeAll(async () => {
    process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
    process.env.CRM_ENABLED = 'true';
    process.env.CRM_PII_ENCRYPTION_KEY = 'ab'.repeat(32);
    process.env.REDIS_KEY_PREFIX = `it-cust-wf-${RUN_ID}:`;
    replSet = await createMemoryReplSet();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: 'qa-customer-workflow-secret' })],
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

    ids.lan = await insertUser('lan@cwf.test', 'STAFF');
    ids.minh = await insertUser('minh@cwf.test', 'STAFF');
    ids.stranger = await insertUser('stranger@cwf.test', 'STAFF');
    ids.manager = await insertUser('manager@cwf.test', 'MANAGER');
    ids.admin = await insertUser('admin@cwf.test', 'ADMIN');
    for (const key of ['lan', 'minh', 'stranger', 'manager', 'admin']) {
      tokens[key] = await login(`${key}@cwf.test`);
    }
    lanWorkflow = await createWorkflow('lan', 'Chăm sóc của Lan');
    lanWorkflowV2Only = await createWorkflow('lan', 'Bản nháp của Lan', false);
    minhWorkflow = await createWorkflow('minh', 'Chăm sóc của Minh');
  });

  afterAll(async () => {
    delete process.env.AUTH_LOGIN_THROTTLE_LIMIT;
    delete process.env.CRM_ENABLED;
    delete process.env.CRM_PII_ENCRYPTION_KEY;
    delete process.env.REDIS_KEY_PREFIX;
    delete process.env.AGENT_AUTO_CARE_AVAILABLE;
    await app?.close();
    await replSet?.stop();
  });

  describe('W5: bật theo dõi chỉ dành cho phụ trách chính', () => {
    let customerId: string;

    beforeAll(async () => {
      customerId = await createCustomer('lan', 'Khách W5 chính', '0913100001', [
        'minh',
        'manager',
      ]);
    });

    it('người chăm phụ, Quản lý (trong nhóm chăm sóc) và Quản trị bị từ chối 403 AGENT_CARE_NOT_PRIMARY, không ghi gì', async () => {
      for (const key of ['minh', 'manager', 'admin']) {
        const res = await putCare(tokens[key], customerId, {
          enabled: true,
          workflowId: key === 'minh' ? minhWorkflow : lanWorkflow,
        });
        expect([key, res.status, res.body.errorCode]).toEqual([
          key,
          403,
          'AGENT_CARE_NOT_PRIMARY',
        ]);
      }
      expect(await progressRows(customerId)).toHaveLength(0);
      const raw = await connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) });
      expect(raw?.agentCare).toBeUndefined();
    });

    it('khách ngoài phạm vi: 404 (không lộ khách tồn tại)', async () => {
      const res = await putCare(tokens.stranger, customerId, { enabled: true });
      expect(res.status).toBe(404);
      expect((await view(tokens.stranger, customerId)).status).toBe(404);
    });

    it('bật khi chưa chọn workflow: 409 WORKFLOW_REQUIRED', async () => {
      const res = await putCare(tokens.lan, customerId, { enabled: true });
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('WORKFLOW_REQUIRED');
    });

    it('workflow của người khác 404, chưa công bố 409 WORKFLOW_NOT_PUBLISHED', async () => {
      const others = await putCare(tokens.lan, customerId, {
        enabled: true,
        workflowId: minhWorkflow,
      });
      expect(others.status).toBe(404);
      const draft = await putCare(tokens.lan, customerId, {
        enabled: true,
        workflowId: lanWorkflowV2Only,
      });
      expect(draft.status).toBe(409);
      expect(draft.body.errorCode).toBe('WORKFLOW_NOT_PUBLISHED');
    });

    it('phụ trách chính bật theo dõi: một transaction mở tiến độ ở nút bắt đầu, audit AGENT_CARE_CHANGED, không tăng __v', async () => {
      const before = await connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) });
      const res = await putCare(tokens.lan, customerId, {
        enabled: true,
        workflowId: lanWorkflow,
      });
      expect(res.status).toBe(200);
      const data = res.body.data;
      expect(data.agentCare).toMatchObject({
        enabled: true,
        workflowId: lanWorkflow,
        version: 1,
        autoSend: false,
      });
      expect(data.state).toEqual({ kind: 'RUNNING' });
      expect(data.progress).toMatchObject({
        currentNode: 'N01',
        visited: [],
        endedAt: null,
      });
      expect(data.nextNodes.map((n: any) => n.node.code)).toEqual(['N02']);
      expect(data.canEdit).toBe(true);
      expect(data.canAct).toBe(true);
      expect(data.effectiveMode).toBe('NOTIFY');
      const rows = await progressRows(customerId);
      expect(rows).toHaveLength(1);
      expect(rows[0].endedAt).toBeNull();
      const after = await connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) });
      expect(after?.__v).toBe(before?.__v);
      expect(after?.lastUpdatedAt).toEqual(before?.lastUpdatedAt);
      const audit = await auditRows(customerId, 'AGENT_CARE_CHANGED');
      expect(audit).toHaveLength(1);
      expect(audit[0].changes.map((c: any) => c.field)).toEqual(
        expect.arrayContaining(['agentCare.enabled', 'agentCare.workflowId']),
      );
    });

    it('gọi lại đúng giá trị cũ: không ghi thêm tiến độ hay audit (idempotent)', async () => {
      const res = await putCare(tokens.lan, customerId, {
        enabled: true,
        workflowId: lanWorkflow,
      });
      expect(res.status).toBe(200);
      expect(await progressRows(customerId)).toHaveLength(1);
      expect(await auditRows(customerId, 'AGENT_CARE_CHANGED')).toHaveLength(1);
    });

    it('autoSend chỉ được LƯU; chế độ hiệu lực vẫn NOTIFY khi cờ tính năng tắt, thành AUTO khi cờ bật', async () => {
      const res = await putCare(tokens.lan, customerId, { autoSend: true });
      expect(res.status).toBe(200);
      expect(res.body.data.agentCare.autoSend).toBe(true);
      expect(res.body.data.effectiveMode).toBe('NOTIFY');
      process.env.AGENT_AUTO_CARE_AVAILABLE = 'true';
      try {
        expect(
          (await view(tokens.lan, customerId)).body.data.effectiveMode,
        ).toBe('AUTO');
        // Tắt autoSend nhưng người chăm chính bật `agentAutoCare` cũng cho AUTO.
        await putCare(tokens.lan, customerId, { autoSend: false });
        expect(
          (await view(tokens.lan, customerId)).body.data.effectiveMode,
        ).toBe('NOTIFY');
        await connection
          .collection('users')
          .updateOne(
            { _id: new Types.ObjectId(ids.lan) },
            { $set: { agentAutoCare: true } },
          );
        expect(
          (await view(tokens.lan, customerId)).body.data.effectiveMode,
        ).toBe('AUTO');
      } finally {
        delete process.env.AGENT_AUTO_CARE_AVAILABLE;
        await connection
          .collection('users')
          .updateOne(
            { _id: new Types.ObjectId(ids.lan) },
            { $unset: { agentAutoCare: '' } },
          );
      }
      expect((await view(tokens.lan, customerId)).body.data.effectiveMode).toBe(
        'NOTIFY',
      );
    });

    it('người xem được khách đều đọc được; canEdit chỉ cho phụ trách chính, canAct chỉ cho chủ workflow', async () => {
      for (const [key, canEdit, canAct] of [
        ['lan', true, true],
        ['minh', false, false],
        ['manager', false, false],
        ['admin', false, false],
      ] as const) {
        const res = await view(tokens[key], customerId);
        expect([key, res.status]).toEqual([key, 200]);
        expect([key, res.body.data.canEdit, res.body.data.canAct]).toEqual([
          key,
          canEdit,
          canAct,
        ]);
      }
    });

    it('agent: token READ của chủ workflow đọc được với canAct=true; token của người khác canAct=false; PUT agent-care bị chặn bởi scope', async () => {
      const lanAgent = await agentJwt('lan', ['READ']);
      const minhAgent = await agentJwt('minh', ['READ']);
      const mine = await view(lanAgent, customerId);
      expect(mine.status).toBe(200);
      expect(mine.body.data.canAct).toBe(true);
      const theirs = await view(minhAgent, customerId);
      expect(theirs.status).toBe(200);
      expect(theirs.body.data.canAct).toBe(false);
      const write = await putCare(lanAgent, customerId, { enabled: false });
      expect(write.status).toBe(403);
      const noRead = await agentJwt('lan', ['PROPOSE']);
      expect((await view(noRead, customerId)).status).toBe(403);
    });

    it('đổi sang workflow khác lúc đang bật: đóng tiến độ cũ REPLACED, mở dòng mới; tắt thì DISABLED và autoSend về false', async () => {
      const second = await createWorkflow('lan', 'Chăm sóc thứ hai');
      const swapped = await putCare(tokens.lan, customerId, {
        workflowId: second,
      });
      expect(swapped.status).toBe(200);
      expect(swapped.body.data.agentCare.workflowId).toBe(second);
      let rows = await progressRows(customerId);
      expect(rows.map((r) => r.endedReason)).toEqual(['REPLACED', null]);

      await putCare(tokens.lan, customerId, { autoSend: true });
      const off = await putCare(tokens.lan, customerId, { enabled: false });
      expect(off.status).toBe(200);
      expect(off.body.data.state).toEqual({ kind: 'OFF' });
      expect(off.body.data.agentCare).toMatchObject({
        enabled: false,
        workflowId: second,
        autoSend: false,
      });
      expect(off.body.data.closedProgress).toHaveLength(2);
      rows = await progressRows(customerId);
      expect(rows.map((r) => r.endedReason)).toEqual(['REPLACED', 'DISABLED']);
    });
  });

  describe('W5: bộ lọc agentCare', () => {
    let watched: string;
    let unwatched: string;
    let legacy: string;

    beforeAll(async () => {
      watched = await createCustomer(
        'lan',
        'Khách đang theo dõi',
        '0913100010',
      );
      unwatched = await createCustomer(
        'lan',
        'Khách tắt theo dõi',
        '0913100011',
      );
      legacy = await createCustomer(
        'lan',
        'Khách cũ không có agentCare',
        '0913100012',
      );
      expect(
        (
          await putCare(tokens.lan, watched, {
            enabled: true,
            workflowId: lanWorkflow,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await putCare(tokens.lan, unwatched, {
            enabled: true,
            workflowId: lanWorkflow,
          })
        ).status,
      ).toBe(200);
      expect(
        (await putCare(tokens.lan, unwatched, { enabled: false })).status,
      ).toBe(200);
    });

    const listIds = async (query: string) => {
      const res = await send(
        'GET',
        `/crm/customers?${query}&limit=100`,
        tokens.lan,
      );
      expect(res.status).toBe(200);
      return res.body.data.map((c: any) => c.id) as string[];
    };

    it('agentCare=true chỉ trả khách đang theo dõi; false gồm cả khách tắt và khách cũ thiếu trường', async () => {
      const on = await listIds('agentCare=true');
      expect(on).toContain(watched);
      expect(on).not.toContain(unwatched);
      expect(on).not.toContain(legacy);
      const off = await listIds('agentCare=false');
      expect(off).toEqual(expect.arrayContaining([unwatched, legacy]));
      expect(off).not.toContain(watched);
      const all = await listIds('');
      expect(all).toEqual(expect.arrayContaining([watched, unwatched, legacy]));
    });

    it('list-counts nhận cùng bộ lọc; mục danh sách có agentCare (khách cũ trả giá trị mặc định)', async () => {
      const sum = (res: any) =>
        Object.values(res.body.data as Record<string, number>).reduce(
          (a: number, b) => a + (typeof b === 'number' ? b : 0),
          0,
        );
      const total = await send('GET', '/crm/customers/list-counts', tokens.lan);
      const on = await send(
        'GET',
        '/crm/customers/list-counts?agentCare=true',
        tokens.lan,
      );
      const off = await send(
        'GET',
        '/crm/customers/list-counts?agentCare=false',
        tokens.lan,
      );
      expect(on.status).toBe(200);
      expect(off.status).toBe(200);
      expect(sum(on) + sum(off)).toBe(sum(total));
      expect(sum(on)).toBeGreaterThan(0);

      const list = await send('GET', '/crm/customers?limit=100', tokens.lan);
      const byId = new Map<string, any>(
        list.body.data.map((c: any) => [c.id, c]),
      );
      expect(byId.get(watched).agentCare).toMatchObject({
        enabled: true,
        workflowId: lanWorkflow,
        workflowName: 'Chăm sóc của Lan',
      });
      expect(byId.get(legacy).agentCare).toEqual({
        enabled: false,
        workflowId: null,
        workflowName: null,
        version: null,
        autoSend: false,
      });
    });

    it('giá trị không phải boolean: 400', async () => {
      const res = await send(
        'GET',
        '/crm/customers?agentCare=maybe',
        tokens.lan,
      );
      expect(res.status).toBe(400);
    });
  });

  describe('W5: đổi phụ trách chính tắt theo dõi trong cùng transaction', () => {
    it('watch và autoSend về false, tiến độ đóng PRIMARY_CHANGED, có audit; người phụ trách mới không thừa kế workflow đang chạy', async () => {
      const customerId = await createCustomer(
        'lan',
        'Khách đổi phụ trách',
        '0913100020',
        ['minh'],
      );
      expect(
        (
          await putCare(tokens.lan, customerId, {
            enabled: true,
            workflowId: lanWorkflow,
            autoSend: true,
          })
        ).status,
      ).toBe(200);

      // Quy tắc v1.0.5: phụ trách chính khóa vĩnh viễn qua API nên chỉ có thể đổi bằng đường nội bộ (sửa dữ liệu cũ,
      // việc sau này). Gọi thẳng cổng duy nhất `applyInSession` để khóa hành vi "mọi đường đổi PRIMARY đi qua đây".
      const careTeam = app.get(CareTeamService);
      const ctx = await app
        .get(CustomerAccessService)
        .resolve({ sub: ids.admin });
      const now = new Date();
      await withTransaction(connection, (session) =>
        careTeam.applyInSession(
          ctx,
          customerId,
          {
            authorize: () => undefined,
            plan: (team) => ({
              careTeam: team.map((member) => ({
                ...member,
                role: member.userId.equals(new Types.ObjectId(ids.minh))
                  ? CareRole.PRIMARY
                  : CareRole.MEMBER,
                addedAt: now,
              })),
              addedUserIds: [],
              removedUserIds: [],
              primaryChanged: true,
            }),
            source: 'WEB',
            origin: 'TEAM_ADD',
          },
          session,
        ),
      );

      const raw = await connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) });
      expect(String(raw?.primaryAssigneeId)).toBe(ids.minh);
      expect(raw?.agentCare).toMatchObject({
        enabled: false,
        workflowId: null,
        version: null,
        autoSend: false,
      });
      const rows = await progressRows(customerId);
      expect(rows).toHaveLength(1);
      expect(rows[0].endedReason).toBe('PRIMARY_CHANGED');
      expect(rows[0].endedAt).not.toBeNull();
      expect(await auditRows(customerId, 'AGENT_CARE_CHANGED')).toHaveLength(2);

      const asMinh = await view(tokens.minh, customerId);
      expect(asMinh.body.data).toMatchObject({
        state: { kind: 'OFF' },
        canEdit: true,
        canAct: false,
      });
      const asLan = await view(tokens.lan, customerId);
      expect(asLan.body.data.canEdit).toBe(false);
      // Người mới không thừa kế workflow của người cũ: bật mà không chọn workflow là 409; chọn workflow của người cũ là 404.
      const reuse = await putCare(tokens.minh, customerId, { enabled: true });
      expect(reuse.status).toBe(409);
      const stolen = await putCare(tokens.minh, customerId, {
        enabled: true,
        workflowId: lanWorkflow,
      });
      expect(stolen.status).toBe(404);
      const own = await putCare(tokens.minh, customerId, {
        enabled: true,
        workflowId: minhWorkflow,
      });
      expect(own.status).toBe(200);
      expect(own.body.data.canAct).toBe(true);
    });

    it('đổi người chăm khi khách chưa bật theo dõi không đụng tới agentCare', async () => {
      const customerId = await createCustomer(
        'lan',
        'Khách chưa watch',
        '0913100021',
        ['minh'],
      );
      const careTeam = app.get(CareTeamService);
      const ctx = await app
        .get(CustomerAccessService)
        .resolve({ sub: ids.admin });
      await withTransaction(connection, (session) =>
        careTeam.applyInSession(
          ctx,
          customerId,
          {
            authorize: () => undefined,
            plan: (team) => ({
              careTeam: team.map((member) => ({
                ...member,
                role: member.userId.equals(new Types.ObjectId(ids.minh))
                  ? CareRole.PRIMARY
                  : CareRole.MEMBER,
              })),
              addedUserIds: [],
              removedUserIds: [],
              primaryChanged: true,
            }),
            source: 'WEB',
            origin: 'TEAM_ADD',
          },
          session,
        ),
      );
      const raw = await connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) });
      expect(raw?.agentCare).toBeUndefined();
      expect(await auditRows(customerId, 'AGENT_CARE_CHANGED')).toHaveLength(0);
    });
  });

  describe('W6: gán workflow / bật tắt theo dõi hàng loạt', () => {
    const bulk = (
      token: string,
      type: string,
      customerIds: string[],
      payload: object,
    ) =>
      send('POST', '/crm/customer-bulk-operations', token, {
        payload: { type, customerIds, payload },
        headers: { 'x-idempotency-key': randomUUID() },
      });
    let mine1: string;
    let mine2: string;
    let others: string;

    beforeAll(async () => {
      mine1 = await createCustomer('lan', 'Bulk W6 một', '0913200001');
      mine2 = await createCustomer('lan', 'Bulk W6 hai', '0913200002');
      others = await createCustomer('minh', 'Bulk W6 của Minh', '0913200003', [
        'lan',
      ]);
    });

    it('ASSIGN_WORKFLOW: khách mình chăm chính được gán và bật, khách người khác báo NOT_PRIMARY_ASSIGNEE (HTTP 200)', async () => {
      const res = await bulk(
        tokens.lan,
        'ASSIGN_WORKFLOW',
        [mine1, mine2, others],
        {
          workflowId: lanWorkflow,
        },
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        succeeded: [mine1, mine2],
        failed: [{ customerId: others, errorCode: 'NOT_PRIMARY_ASSIGNEE' }],
      });
      for (const id of [mine1, mine2]) {
        const state = await view(tokens.lan, id);
        expect(state.body.data.agentCare).toMatchObject({
          enabled: true,
          workflowId: lanWorkflow,
          autoSend: false,
        });
        const rows = await progressRows(id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ currentNode: 'N01', endedAt: null });
        expect(await auditRows(id, 'AGENT_CARE_CHANGED')).toHaveLength(1);
      }
      expect(await progressRows(others)).toHaveLength(0);
    });

    it('workflow của người khác hoặc chưa công bố: lỗi cả lô, không khách nào bị đụng', async () => {
      const foreign = await bulk(tokens.lan, 'ASSIGN_WORKFLOW', [mine1], {
        workflowId: minhWorkflow,
      });
      expect([foreign.status, foreign.body.errorCode]).toEqual([
        404,
        'WORKFLOW_NOT_FOUND',
      ]);
      const draft = await createWorkflow('lan', `Nháp W6 ${RUN_ID}`, false);
      const unpublished = await bulk(tokens.lan, 'ASSIGN_WORKFLOW', [mine1], {
        workflowId: draft,
      });
      expect([unpublished.status, unpublished.body.errorCode]).toEqual([
        409,
        'WORKFLOW_NOT_PUBLISHED',
      ]);
      expect(await progressRows(mine1)).toHaveLength(1);
    });

    it('SET_AGENT_CARE tắt: đóng tiến độ DISABLED; bật lại khách có workflow; bật khách chưa có workflow báo NO_WORKFLOW', async () => {
      const empty = await createCustomer('lan', 'Bulk W6 trống', '0913200004');
      const off = await bulk(tokens.lan, 'SET_AGENT_CARE', [mine1, mine2], {
        enabled: false,
      });
      expect(off.body.data).toEqual({ succeeded: [mine1, mine2], failed: [] });
      const rows = await progressRows(mine1);
      expect(rows[0]).toMatchObject({ endedReason: 'DISABLED' });

      const on = await bulk(
        tokens.lan,
        'SET_AGENT_CARE',
        [mine1, empty, others],
        { enabled: true },
      );
      expect(on.body.data).toEqual({
        succeeded: [mine1],
        failed: [
          { customerId: empty, errorCode: 'NO_WORKFLOW' },
          { customerId: others, errorCode: 'NOT_PRIMARY_ASSIGNEE' },
        ],
      });
      expect(
        (await progressRows(mine1)).filter((r) => !r.endedAt),
      ).toHaveLength(1);
    });

    it('Quản trị không phải phụ trách chính nên cũng bị bỏ qua; payload thiếu: 400', async () => {
      const res = await bulk(tokens.admin, 'SET_AGENT_CARE', [mine1], {
        enabled: false,
      });
      expect(res.body.data.failed).toEqual([
        { customerId: mine1, errorCode: 'NOT_PRIMARY_ASSIGNEE' },
      ]);
      const missing = await bulk(tokens.lan, 'ASSIGN_WORKFLOW', [mine1], {});
      expect([missing.status, missing.body.errorCode]).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
    });
  });

  describe('W7: agent ghi bước chăm theo workflow (POST workflow/steps)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    let lanAgent: string;
    let minhAgent: string;
    let readOnlyAgent: string;

    const step = (
      token: string,
      customerId: string,
      payload: Record<string, unknown>,
      key: string | null = randomUUID(),
    ) =>
      send('POST', `/crm/customers/${customerId}/workflow/steps`, token, {
        payload,
        headers: key ? { 'x-idempotency-key': key } : {},
      });
    const notice = (nodeCode: string, extra: Record<string, unknown> = {}) => ({
      nodeCode,
      kind: 'CARE_MESSAGE',
      delivery: 'NOTIFY_STAFF',
      text: `Nhắn khách ở ${nodeCode}\nXin chào anh/chị`,
      ...extra,
    });
    const watchedCustomer = async (name: string, phone: string) => {
      const id = await createCustomer('lan', name, phone, ['minh', 'manager']);
      const res = await putCare(tokens.lan, id, {
        enabled: true,
        workflowId: lanWorkflow,
      });
      expect(res.status).toBe(200);
      return id;
    };
    const careLogs = (customerId: string) =>
      connection
        .collection('care_logs')
        .find({ customerId: new Types.ObjectId(customerId) })
        .toArray() as Promise<any[]>;
    const noticeRows = (customerId: string) =>
      connection
        .collection('notifications')
        .find({
          type: 'WORKFLOW_NOTICE',
          'data.customerId': new Types.ObjectId(customerId),
        })
        .toArray() as Promise<any[]>;
    const reminderRows = (customerId: string) =>
      connection
        .collection('reminders')
        .find({
          type: 'WORKFLOW_NOTICE',
          customerId: new Types.ObjectId(customerId),
        })
        .toArray() as Promise<any[]>;
    const rawCustomer = (customerId: string) =>
      connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) }) as Promise<any>;

    beforeAll(async () => {
      lanAgent = await agentJwt('lan', ['READ', 'PROPOSE']);
      minhAgent = await agentJwt('minh', ['READ', 'PROPOSE']);
      readOnlyAgent = await agentJwt('lan', ['READ']);
    });

    it('NOTIFY_STAFF gửi ngay: ghi tiến độ + nhật ký AGENT_NOTICE nguyên văn + audit, thông báo cả nhóm chăm sóc, không đụng lastCareLogAt', async () => {
      const customerId = await watchedCustomer('Khách W7 ngay', '0913300001');
      const res = await step(lanAgent, customerId, notice('N02'));
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        nodeCode: 'N02',
        kind: 'CARE_MESSAGE',
        delivery: 'NOTIFIED',
        currentNode: 'N02',
        notice: { mode: 'IMMEDIATE' },
      });
      expect(res.body.data.nextNodes.map((n: any) => n.nodeCode)).toEqual([
        'N01',
        'N03',
      ]);

      const [progress] = await progressRows(customerId);
      expect(progress.currentNode).toBe('N02');
      expect(progress.visited).toHaveLength(1);
      expect(progress.visited[0]).toMatchObject({
        nodeCode: 'N02',
        kind: 'CARE_MESSAGE',
        delivery: 'NOTIFIED',
        text: 'Nhắn khách ở N02\nXin chào anh/chị',
        tokenName: expect.stringContaining('AI lan'),
      });

      const logs = await careLogs(customerId);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        source: 'AGENT_NOTICE',
        content: 'Nhắn khách ở N02\nXin chào anh/chị',
        contactChannel: 'OTHER',
        workflowRef: { nodeCode: 'N02', version: 1 },
      });
      expect(String(logs[0]._id)).toBe(res.body.data.careLogId);
      expect(String(logs[0].authorId)).toBe(ids.lan);

      // Dấu vết bất biến: chủ token sửa và Quản trị xóa đều 403, nhật ký vẫn còn, canEdit false.
      // Gắn vào test này (không tách test riêng) để không vượt hạn mức 100 req/phút của API chung.
      const logUrl = `/api/v1/crm/customers/${customerId}/care-logs/${res.body.data.careLogId}`;
      const edited = await app.inject({
        method: 'PATCH',
        url: logUrl,
        headers: { authorization: `Bearer ${tokens.lan}` },
        payload: { content: 'Sửa lại nội dung' },
      });
      expect(edited.statusCode).toBe(403);
      const removed = await app.inject({
        method: 'DELETE',
        url: logUrl,
        headers: { authorization: `Bearer ${tokens.admin}` },
      });
      expect(removed.statusCode).toBe(403);
      const [kept] = await careLogs(customerId);
      expect(kept.content).toBe('Nhắn khách ở N02\nXin chào anh/chị');
      expect(kept.deletedAt ?? null).toBeNull();

      // Tin của AI không phải lần chăm sóc của nhân viên.
      expect((await rawCustomer(customerId)).lastCareLogAt ?? null).toBeNull();

      const rows = await noticeRows(customerId);
      expect(rows.map((r) => String(r.userId)).sort()).toEqual(
        [ids.lan, ids.minh, ids.manager].sort(),
      );
      expect(rows[0]).toMatchObject({
        type: 'WORKFLOW_NOTICE',
        data: {
          deepLink: `/crm/customers/${customerId}/workflow?node=N02&version=1`,
          workflow: {
            customerName: 'Khách W7 ngay',
            nodeCode: 'N02',
            version: 1,
            scheduledAt: null,
            text: 'Nhắn khách ở N02\nXin chào anh/chị',
          },
        },
      });

      const audits = await auditRows(customerId, 'WORKFLOW_STEP_RECORDED');
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ source: 'AI' });
      // Audit không chứa nội dung tin của AI.
      expect(JSON.stringify(audits[0])).not.toContain('Xin chào');
    });

    it('gửi lặp: cùng X-Idempotency-Key trả lại kết quả cũ, khác khóa thì 409 WORKFLOW_STEP_DUPLICATED, không ghi đôi', async () => {
      const customerId = await watchedCustomer('Khách W7 lặp', '0913300002');
      const key = randomUUID();
      const first = await step(lanAgent, customerId, notice('N02'), key);
      const replay = await step(lanAgent, customerId, notice('N02'), key);
      expect([first.status, replay.status]).toEqual([201, 201]);
      expect(replay.body).toEqual(first.body);
      const duplicate = await step(lanAgent, customerId, notice('N02'));
      expect([duplicate.status, duplicate.body.errorCode]).toEqual([
        409,
        'WORKFLOW_STEP_DUPLICATED',
      ]);
      expect((await progressRows(customerId))[0].visited).toHaveLength(1);
      expect(await careLogs(customerId)).toHaveLength(1);
      expect(await noticeRows(customerId)).toHaveLength(3);
    });

    it('nút đích không đi tới được từ nút hiện tại (hoặc không tồn tại, hoặc sai mã điều kiện): 409 WORKFLOW_STEP_INVALID, không ghi gì', async () => {
      const customerId = await watchedCustomer(
        'Khách W7 sai nút',
        '0913300003',
      );
      for (const payload of [
        notice('N04'),
        notice('N09'),
        notice('N02', { conditionCode: 'N01#khongco' }),
      ]) {
        const res = await step(lanAgent, customerId, payload);
        expect([res.status, res.body.errorCode]).toEqual([
          409,
          'WORKFLOW_STEP_INVALID',
        ]);
      }
      expect((await progressRows(customerId))[0]).toMatchObject({
        currentNode: 'N01',
        visited: [],
      });
      expect(await careLogs(customerId)).toHaveLength(0);
      expect(await noticeRows(customerId)).toHaveLength(0);
    });

    it('khách chưa theo dõi: 409 AGENT_CARE_NOT_ENABLED; token không thuộc chủ workflow: 403 AGENT_NOT_WORKFLOW_OWNER', async () => {
      const plain = await createCustomer(
        'lan',
        'Khách W7 chưa watch',
        '0913300004',
        ['minh'],
      );
      const notEnabled = await step(lanAgent, plain, notice('N02'));
      expect([notEnabled.status, notEnabled.body.errorCode]).toEqual([
        409,
        'AGENT_CARE_NOT_ENABLED',
      ]);

      const watched = await watchedCustomer('Khách W7 chủ khác', '0913300005');
      const foreign = await step(minhAgent, watched, notice('N02'));
      expect([foreign.status, foreign.body.errorCode]).toEqual([
        403,
        'AGENT_NOT_WORKFLOW_OWNER',
      ]);
      expect(await careLogs(watched)).toHaveLength(0);
      expect((await progressRows(watched))[0].visited).toHaveLength(0);
    });

    it('chỉ token AI scope PROPOSE: người dùng thường 403, token chỉ READ bị chặn 403 AGENT_SCOPE_DENIED', async () => {
      const customerId = await watchedCustomer('Khách W7 quyền', '0913300006');
      const human = await step(tokens.lan, customerId, notice('N02'));
      expect(human.status).toBe(403);
      const readOnly = await step(readOnlyAgent, customerId, notice('N02'));
      expect([readOnly.status, readOnly.body.errorCode]).toEqual([
        403,
        'AGENT_SCOPE_DENIED',
      ]);
      expect(await careLogs(customerId)).toHaveLength(0);
    });

    it('thân sai: kind/delivery lạ, text rỗng, scheduledAt không phải ISO hoặc quá 90 ngày: 400', async () => {
      const customerId = await watchedCustomer(
        'Khách W7 thân sai',
        '0913300007',
      );
      const farFuture = new Date(Date.now() + 120 * DAY_MS).toISOString();
      for (const payload of [
        notice('N02', { kind: 'APPOINTMENT' }),
        notice('N02', { delivery: 'NOTIFIED' }),
        notice('N02', { text: '   ' }),
        notice('N02', { nodeCode: 'x1' }),
        notice('N02', { scheduledAt: 'mai nhe' }),
        notice('N02', { scheduledAt: farFuture }),
        notice('N02', { extra: 1 }),
      ]) {
        const res = await step(lanAgent, customerId, payload);
        expect([res.status, res.body.errorCode]).toEqual([
          400,
          'VALIDATION_FAILED',
        ]);
      }
      expect(await careLogs(customerId)).toHaveLength(0);
    });

    describe('chế độ gửi', () => {
      afterEach(() => {
        delete process.env.AGENT_AUTO_CARE_AVAILABLE;
      });

      it('SENT_BY_AGENT khi tính năng chưa khả dụng: 409 AGENT_AUTO_UNAVAILABLE', async () => {
        const customerId = await watchedCustomer(
          'Khách W7 auto tắt',
          '0913300008',
        );
        const res = await step(
          lanAgent,
          customerId,
          notice('N02', { delivery: 'SENT_BY_AGENT' }),
        );
        expect([res.status, res.body.errorCode]).toEqual([
          409,
          'AGENT_AUTO_UNAVAILABLE',
        ]);
      });

      it('chế độ NOTIFY: SENT_BY_AGENT lệch chế độ 409 AGENT_MODE_MISMATCH; REMINDER + SENT_BY_AGENT cũng lệch', async () => {
        process.env.AGENT_AUTO_CARE_AVAILABLE = 'true';
        const customerId = await watchedCustomer('Khách W7 lệch', '0913300009');
        for (const payload of [
          notice('N02', { delivery: 'SENT_BY_AGENT' }),
          notice('N02', { kind: 'REMINDER', delivery: 'SENT_BY_AGENT' }),
        ]) {
          const res = await step(lanAgent, customerId, payload);
          expect([res.status, res.body.errorCode]).toEqual([
            409,
            'AGENT_MODE_MISMATCH',
          ]);
        }
        expect(await noticeRows(customerId)).toHaveLength(0);
      });

      it('chế độ AUTO: SENT_BY_AGENT ghi nhật ký + tiến độ nhưng KHÔNG phát thông báo; NOTIFY_STAFF lệch chế độ', async () => {
        process.env.AGENT_AUTO_CARE_AVAILABLE = 'true';
        const customerId = await watchedCustomer('Khách W7 auto', '0913300010');
        const auto = await putCare(tokens.lan, customerId, { autoSend: true });
        expect(auto.status).toBe(200);

        const mismatch = await step(lanAgent, customerId, notice('N02'));
        expect([mismatch.status, mismatch.body.errorCode]).toEqual([
          409,
          'AGENT_MODE_MISMATCH',
        ]);

        const res = await step(
          lanAgent,
          customerId,
          notice('N02', { delivery: 'SENT_BY_AGENT' }),
        );
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({
          delivery: 'SENT_BY_AGENT',
          notice: { mode: 'NONE' },
        });
        expect((await progressRows(customerId))[0].visited[0]).toMatchObject({
          delivery: 'SENT_BY_AGENT',
        });
        expect(await careLogs(customerId)).toHaveLength(1);
        expect(await noticeRows(customerId)).toHaveLength(0);
        expect(await reminderRows(customerId)).toHaveLength(0);
      });
    });

    describe('hẹn giờ nhắn khách', () => {
      it('giờ tương lai: tạo nhắc WORKFLOW_NOTICE, chưa thông báo; đến giờ job gửi cho cả nhóm đúng một lần', async () => {
        const customerId = await watchedCustomer(
          'Khách W7 hẹn giờ',
          '0913300011',
        );
        const at = new Date(Date.now() + DAY_MS);
        const res = await step(
          lanAgent,
          customerId,
          notice('N02', { scheduledAt: at.toISOString() }),
        );
        expect(res.status).toBe(201);
        expect(res.body.data.notice).toMatchObject({
          mode: 'SCHEDULED',
          fireAt: at.toISOString(),
        });
        expect(await noticeRows(customerId)).toHaveLength(0);
        const reminders = await reminderRows(customerId);
        expect(reminders).toHaveLength(1);
        expect(reminders[0]).toMatchObject({
          status: 'PENDING',
          source: 'AI',
          workflow: { nodeCode: 'N02', version: 1 },
        });
        expect(String(reminders[0]._id)).toBe(res.body.data.notice.reminderId);

        const dispatch = app.get(ReminderDispatchService);
        await dispatch.dispatchDue(new Date(at.getTime() + 60_000));
        await dispatch.dispatchDue(new Date(at.getTime() + 120_000));
        const rows = await noticeRows(customerId);
        expect(rows.map((r) => String(r.userId)).sort()).toEqual(
          [ids.lan, ids.minh, ids.manager].sort(),
        );
        expect(rows[0].data.workflow).toMatchObject({
          nodeCode: 'N02',
          text: 'Nhắn khách ở N02\nXin chào anh/chị',
        });
      });

      it('đóng tiến độ (tắt theo dõi) trước giờ hẹn thì nhắc bị hủy, không có thông báo', async () => {
        const customerId = await watchedCustomer('Khách W7 hủy', '0913300012');
        const at = new Date(Date.now() + DAY_MS);
        const res = await step(
          lanAgent,
          customerId,
          notice('N02', { scheduledAt: at.toISOString() }),
        );
        expect(res.status).toBe(201);
        const off = await putCare(tokens.lan, customerId, { enabled: false });
        expect(off.status).toBe(200);
        await app
          .get(ReminderDispatchService)
          .dispatchDue(new Date(at.getTime() + 60_000));
        expect(await noticeRows(customerId)).toHaveLength(0);
        expect((await reminderRows(customerId))[0].status).toBe('CANCELED');
      });

      it('tối đa 3 thông báo hẹn giờ đang chờ trên một khách: bước thứ 4 bị 409 AI_REMINDER_LIMIT_EXCEEDED và không ghi gì', async () => {
        const customerId = await watchedCustomer(
          'Khách W7 giới hạn',
          '0913300013',
        );
        const at = new Date(Date.now() + DAY_MS).toISOString();
        for (const node of ['N02', 'N01', 'N02']) {
          const ok = await step(
            lanAgent,
            customerId,
            notice(node, { scheduledAt: at }),
          );
          expect([node, ok.status]).toEqual([node, 201]);
        }
        const over = await step(
          lanAgent,
          customerId,
          notice('N01', { scheduledAt: at }),
        );
        expect([over.status, over.body.errorCode]).toEqual([
          409,
          'AI_REMINDER_LIMIT_EXCEEDED',
        ]);
        expect((await progressRows(customerId))[0].visited).toHaveLength(3);
        expect(await careLogs(customerId)).toHaveLength(3);
        expect(await reminderRows(customerId)).toHaveLength(3);
      });
    });

    it('AGENT_NOTICE không tính là "lần chăm cuối": xóa nhật ký của nhân viên thì lastCareLogAt về null dù nhật ký AI còn', async () => {
      const customerId = await watchedCustomer(
        'Khách W7 lần chăm',
        '0913300014',
      );
      const human = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        tokens.lan,
        {
          payload: { content: 'Gọi khách lần đầu', contactChannel: 'CALL' },
          headers: { 'x-idempotency-key': randomUUID() },
        },
      );
      expect(human.status).toBe(201);
      const before = (await rawCustomer(customerId)).lastCareLogAt as Date;
      expect(before).toBeInstanceOf(Date);

      expect((await step(lanAgent, customerId, notice('N02'))).status).toBe(
        201,
      );
      expect((await rawCustomer(customerId)).lastCareLogAt).toEqual(before);

      const removed = await app.inject({
        method: 'DELETE',
        url: `/api/v1/crm/customers/${customerId}/care-logs/${human.body.data.id}`,
        headers: { authorization: `Bearer ${tokens.lan}` },
      });
      expect(removed.statusCode).toBe(204);
      expect((await rawCustomer(customerId)).lastCareLogAt ?? null).toBeNull();
      expect(await careLogs(customerId)).toHaveLength(2);
    });
  });

  describe('W7b: agent tạo lịch hẹn ở nút MEETING (POST workflow/appointments)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    let lanAgent: string;
    let lanStepAgent: string;
    let minhAgent: string;

    const startAtIn = (days: number) =>
      new Date(Date.now() + days * DAY_MS).toISOString();
    const book = (
      token: string,
      customerId: string,
      payload: Record<string, unknown>,
      key: string | null = randomUUID(),
    ) =>
      send(
        'POST',
        `/crm/customers/${customerId}/workflow/appointments`,
        token,
        {
          payload,
          headers: key ? { 'x-idempotency-key': key } : {},
        },
      );
    const meeting = (extra: Record<string, unknown> = {}) => ({
      nodeCode: 'N03',
      type: 'SITE_VISIT',
      startAt: startAtIn(3),
      location: 'Văn phòng dự án',
      note: 'Khách muốn xem căn góc',
      ...extra,
    });
    /** Khách đang theo dõi, đã đi qua N02 nên N03 (MEETING) nằm trong nextNodes. */
    const customerAtDecision = async (name: string, phone: string) => {
      const id = await createCustomer('lan', name, phone, ['minh', 'manager']);
      expect(
        (
          await putCare(tokens.lan, id, {
            enabled: true,
            workflowId: lanWorkflow,
          })
        ).status,
      ).toBe(200);
      const moved = await send(
        'POST',
        `/crm/customers/${id}/workflow/steps`,
        lanStepAgent,
        {
          payload: {
            nodeCode: 'N02',
            kind: 'CARE_MESSAGE',
            delivery: 'NOTIFY_STAFF',
            text: 'Hỏi khách có muốn xem nhà',
          },
          headers: { 'x-idempotency-key': randomUUID() },
        },
      );
      expect(moved.status).toBe(201);
      return id;
    };
    const rowsOf = (collection: string, filter: Record<string, unknown>) =>
      connection.collection(collection).find(filter).toArray() as Promise<
        any[]
      >;
    const rawCustomer = (customerId: string) =>
      connection
        .collection('customers')
        .findOne({ _id: new Types.ObjectId(customerId) }) as Promise<any>;
    const appointmentRows = (customerId: string) =>
      rowsOf('appointments', { customerId: new Types.ObjectId(customerId) });
    const logRows = (customerId: string) =>
      rowsOf('care_logs', { customerId: new Types.ObjectId(customerId) });
    const created = (customerId: string) =>
      rowsOf('notifications', {
        type: 'AGENT_APPOINTMENT_CREATED',
        'data.customerId': new Types.ObjectId(customerId),
      });

    beforeAll(async () => {
      lanAgent = await agentJwt('lan', ['READ', 'WRITE_APPOINTMENT']);
      lanStepAgent = await agentJwt('lan', ['READ', 'PROPOSE']);
      minhAgent = await agentJwt('minh', ['WRITE_APPOINTMENT']);
    });

    it('tạo lịch ở nút MEETING: lịch + tiến độ + nhật ký AGENT_NOTICE + audit nguồn AI + thông báo cả nhóm, người thực hiện mặc định là người chăm chính', async () => {
      const customerId = await customerAtDecision('Khách W7b ok', '0913400001');
      const startAt = startAtIn(3);
      const res = await book(lanAgent, customerId, meeting({ startAt }));
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        nodeCode: 'N03',
        kind: 'APPOINTMENT',
        delivery: 'NONE',
        currentNode: 'N03',
        startAt,
        assigneeIds: [ids.lan],
        notice: { mode: 'IMMEDIATE' },
      });
      expect(res.body.data.nextNodes.map((n: any) => n.nodeCode)).toEqual([
        'N04',
      ]);

      const [appointment] = await appointmentRows(customerId);
      expect(String(appointment._id)).toBe(res.body.data.appointmentId);
      expect(appointment).toMatchObject({
        type: 'SITE_VISIT',
        status: 'SCHEDULED',
        location: 'Văn phòng dự án',
        deletedAt: null,
      });
      expect(appointment.assigneeIds.map(String)).toEqual([ids.lan]);
      expect(String(appointment.createdBy)).toBe(ids.lan);

      const [progress] = await progressRows(customerId);
      expect(progress.currentNode).toBe('N03');
      expect(progress.visited).toHaveLength(2);
      expect(progress.visited[1]).toMatchObject({
        nodeCode: 'N03',
        kind: 'APPOINTMENT',
        delivery: 'NONE',
        tokenName: expect.stringContaining('AI lan'),
      });
      expect(String(progress.visited[1].appointmentId)).toBe(
        res.body.data.appointmentId,
      );

      const noticeLogs = (await logRows(customerId)).filter(
        (log) => String(log._id) === res.body.data.careLogId,
      );
      expect(noticeLogs).toHaveLength(1);
      expect(noticeLogs[0]).toMatchObject({
        source: 'AGENT_NOTICE',
        workflowRef: { nodeCode: 'N03', version: 1 },
      });
      expect(noticeLogs[0].content).toMatch(
        /^\[N03\] Agent đã tạo lịch hẹn lúc .+ \(.+\)$/,
      );

      // Audit lịch hẹn mang nguồn AI và dấu vết token (dùng chung nơi ghi audit của lịch hẹn nhân viên).
      const [appointmentAudit] = await auditRows(
        customerId,
        'APPOINTMENT_CREATED',
      );
      expect(appointmentAudit).toMatchObject({
        source: 'AI',
        agentCredentialName: expect.stringContaining('AI lan'),
      });
      const stepAudits = await auditRows(customerId, 'WORKFLOW_STEP_RECORDED');
      expect(stepAudits.map((a) => a.source)).toEqual(['AI', 'AI']);

      // Thông báo: đúng một lượt cho mỗi người trong nhóm, và KHÔNG có thông báo WORKFLOW_NOTICE thứ hai (không bắn đôi).
      const rows = await created(customerId);
      expect(rows.map((r) => String(r.userId)).sort()).toEqual(
        [ids.lan, ids.minh, ids.manager].sort(),
      );
      expect(rows[0].data.deepLink).toBe(
        `/crm/customers/${customerId}/workflow?node=N03&version=1`,
      );
      expect(String(rows[0].data.appointmentId)).toBe(
        res.body.data.appointmentId,
      );
      const stepNotices = await rowsOf('notifications', {
        type: 'WORKFLOW_NOTICE',
        'data.customerId': new Types.ObjectId(customerId),
      });
      expect(stepNotices).toHaveLength(3);

      // Cùng transaction với việc đồng bộ khách và nhắc đến giờ hẹn (luật lịch hẹn hiện có được giữ).
      expect((await rawCustomer(customerId)).nextAppointmentAt).toBeInstanceOf(
        Date,
      );
      const dueReminders = await rowsOf('reminders', {
        customerId: new Types.ObjectId(customerId),
        type: 'APPOINTMENT',
      });
      expect(dueReminders.length).toBeGreaterThan(0);
      // Lịch hẹn của AI không phải lần chăm của nhân viên.
      expect((await rawCustomer(customerId)).lastCareLogAt ?? null).toBeNull();

      // Nguồn AI được lưu trên lịch (chỉ route này ghi) và lộ ở chi tiết lẫn danh sách, cả cho người xem khác (Minh).
      expect(appointment.aiSource).toMatchObject({
        tokenName: expect.stringContaining('AI lan'),
        version: 1,
        nodeCode: 'N03',
      });
      expect(String(appointment.aiSource.workflowId)).toBe(lanWorkflow);
      const detail = await send(
        'GET',
        `/crm/appointments/${res.body.data.appointmentId}`,
        tokens.minh,
      );
      expect(detail.status).toBe(200);
      expect(detail.body.data.aiSource).toEqual({
        tokenName: expect.stringContaining('AI lan'),
        workflowId: lanWorkflow,
        version: 1,
        nodeCode: 'N03',
      });
      expect(detail.body.data.aiSource).not.toHaveProperty('credentialId');
      const listed = await send(
        'GET',
        `/crm/appointments?customerId=${customerId}&from=${startAtIn(0).slice(0, 10)}&to=${startAtIn(10).slice(0, 10)}`,
        tokens.minh,
      );
      expect(listed.status).toBe(200);
      expect(
        listed.body.data.find((a: any) => a.id === res.body.data.appointmentId)
          ?.aiSource?.nodeCode,
      ).toBe('N03');
      // Người phụ trách xem khách của workflow người khác vẫn thấy TÊN workflow (không thấy nút/bước ở danh sách).
      const customerList = await send(
        'GET',
        '/crm/customers?limit=100',
        tokens.minh,
      );
      const mine = customerList.body.data.find((c: any) => c.id === customerId);
      expect(mine.agentCare.workflowName).toBe('Chăm sóc của Lan');
      expect(JSON.stringify(mine.agentCare)).not.toMatch(/nodes|steps/);

      // Lịch nhân viên tự tạo trên cùng khách không có nhãn AI.
      const manual = await send('POST', '/crm/appointments', tokens.lan, {
        payload: {
          customerId,
          type: 'SITE_VISIT',
          startAt: startAtIn(5),
          location: 'Văn phòng',
        },
        headers: { 'x-idempotency-key': randomUUID() },
      });
      expect(manual.status).toBe(201);
      expect(manual.body.data.aiSource).toBeNull();
    });

    it('gửi lặp: cùng X-Idempotency-Key trả lại kết quả cũ, khác khóa thì 409 WORKFLOW_STEP_DUPLICATED, chỉ có MỘT lịch hẹn', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b lặp',
        '0913400002',
      );
      const key = randomUUID();
      const payload = meeting();
      const first = await book(lanAgent, customerId, payload, key);
      const replay = await book(lanAgent, customerId, payload, key);
      expect([first.status, replay.status]).toEqual([201, 201]);
      expect(replay.body).toEqual(first.body);
      const duplicate = await book(lanAgent, customerId, meeting());
      expect([duplicate.status, duplicate.body.errorCode]).toEqual([
        409,
        'WORKFLOW_STEP_DUPLICATED',
      ]);
      expect(await appointmentRows(customerId)).toHaveLength(1);
      expect(await created(customerId)).toHaveLength(3);
    });

    it('chỉ định người thực hiện: assigneeIds hợp lệ được dùng thay cho mặc định', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b minh',
        '0913400003',
      );
      const res = await book(
        lanAgent,
        customerId,
        meeting({ assigneeIds: [ids.minh] }),
      );
      expect(res.status).toBe(201);
      expect(res.body.data.assigneeIds).toEqual([ids.minh]);
    });

    it('người thực hiện ngoài nhóm chăm sóc: 400 USER_NOT_ASSIGNABLE, không để lại lịch hẹn, tiến độ hay nhật ký (rollback)', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b rollback',
        '0913400004',
      );
      const logsBefore = (await logRows(customerId)).length;
      const res = await book(
        lanAgent,
        customerId,
        meeting({ assigneeIds: [ids.stranger] }),
      );
      expect([res.status, res.body.errorCode]).toEqual([
        400,
        'USER_NOT_ASSIGNABLE',
      ]);
      expect(await appointmentRows(customerId)).toHaveLength(0);
      const [progress] = await progressRows(customerId);
      expect(progress.currentNode).toBe('N02');
      expect(progress.visited).toHaveLength(1);
      expect(await logRows(customerId)).toHaveLength(logsBefore);
      expect(await created(customerId)).toHaveLength(0);
    });

    it('giờ hẹn ở quá khứ: 400 và không ghi gì', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b quá khứ',
        '0913400005',
      );
      const res = await book(
        lanAgent,
        customerId,
        meeting({ startAt: startAtIn(-2) }),
      );
      expect(res.status).toBe(400);
      expect(await appointmentRows(customerId)).toHaveLength(0);
      expect((await progressRows(customerId))[0].currentNode).toBe('N02');
    });

    it('nút không phải MEETING (N01 là CALL, đi tới được) bị từ chối kèm lý do NOT_MEETING_NODE', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b sai nút',
        '0913400006',
      );
      const res = await book(
        lanAgent,
        customerId,
        meeting({ nodeCode: 'N01' }),
      );
      expect([res.status, res.body.errorCode]).toEqual([
        409,
        'WORKFLOW_STEP_INVALID',
      ]);
      expect(res.body.details).toMatchObject({ reason: 'NOT_MEETING_NODE' });
      expect(await appointmentRows(customerId)).toHaveLength(0);
    });

    it('nút MEETING chưa nằm trong nextNodes (khách mới bật, đang ở N01): 409 WORKFLOW_STEP_INVALID kèm nút đi tiếp được', async () => {
      const customerId = await createCustomer(
        'lan',
        'Khách W7b xa nút',
        '0913400007',
        ['minh'],
      );
      await putCare(tokens.lan, customerId, {
        enabled: true,
        workflowId: lanWorkflow,
      });
      const res = await book(lanAgent, customerId, meeting());
      expect([res.status, res.body.errorCode]).toEqual([
        409,
        'WORKFLOW_STEP_INVALID',
      ]);
      expect(res.body.details).toMatchObject({
        currentNode: 'N01',
        nextNodes: ['N02'],
      });
      expect(await appointmentRows(customerId)).toHaveLength(0);
    });

    it('nút không có trong workflow: 409 WORKFLOW_STEP_INVALID', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b nút lạ',
        '0913400008',
      );
      const res = await book(
        lanAgent,
        customerId,
        meeting({ nodeCode: 'N99' }),
      );
      expect([res.status, res.body.errorCode]).toEqual([
        409,
        'WORKFLOW_STEP_INVALID',
      ]);
    });

    it('khách chưa theo dõi: 409 AGENT_CARE_NOT_ENABLED; token không thuộc chủ workflow: 403 AGENT_NOT_WORKFLOW_OWNER', async () => {
      const notWatched = await createCustomer(
        'lan',
        'Khách W7b chưa bật',
        '0913400009',
      );
      const off = await book(lanAgent, notWatched, meeting());
      expect([off.status, off.body.errorCode]).toEqual([
        409,
        'AGENT_CARE_NOT_ENABLED',
      ]);
      const customerId = await customerAtDecision(
        'Khách W7b không chủ',
        '0913400010',
      );
      const foreign = await book(minhAgent, customerId, meeting());
      expect([foreign.status, foreign.body.errorCode]).toEqual([
        403,
        'AGENT_NOT_WORKFLOW_OWNER',
      ]);
      expect(await appointmentRows(customerId)).toHaveLength(0);
    });

    it('scope: thiếu WRITE_APPOINTMENT (kể cả có PROPOSE) bị guard chặn AGENT_SCOPE_DENIED; người dùng thường 403', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b scope',
        '0913400011',
      );
      const denied = await book(lanStepAgent, customerId, meeting());
      expect([denied.status, denied.body.errorCode]).toEqual([
        403,
        'AGENT_SCOPE_DENIED',
      ]);
      const human = await book(tokens.lan, customerId, meeting());
      expect(human.status).toBe(403);
      expect(await appointmentRows(customerId)).toHaveLength(0);
    });

    it('scope WRITE_APPOINTMENT không mở route khác: không tạo lịch hẹn thô, không ghi bước, không đọc', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b hẹp',
        '0913400012',
      );
      const onlyAppointment = await agentJwt('lan', ['WRITE_APPOINTMENT']);
      const raw = await send('POST', '/crm/appointments', onlyAppointment, {
        payload: { customerId, type: 'MEETING', startAt: startAtIn(2) },
        headers: { 'x-idempotency-key': randomUUID() },
      });
      const stepRoute = await send(
        'POST',
        `/crm/customers/${customerId}/workflow/steps`,
        onlyAppointment,
        { payload: { nodeCode: 'N01' } },
      );
      const read = await view(onlyAppointment, customerId);
      for (const res of [raw, stepRoute, read]) {
        expect([res.status, res.body.errorCode]).toEqual([
          403,
          'AGENT_SCOPE_DENIED',
        ]);
      }
    });

    it('thân sai: trường lạ (customerId, assigneeId cũ), mã nút sai, thiếu giờ hẹn đều 400', async () => {
      const customerId = await customerAtDecision(
        'Khách W7b 400',
        '0913400013',
      );
      for (const extra of [
        { customerId },
        { assigneeId: ids.lan },
        { nodeCode: 'X1' },
        { type: 'KHONG_CO' },
        { startAt: 'ngày mai' },
        { conditionCode: 'N02#co hoa' },
      ]) {
        const res = await book(lanAgent, customerId, meeting(extra));
        expect([res.status, JSON.stringify(extra)]).toEqual([
          400,
          JSON.stringify(extra),
        ]);
      }
      const { startAt: _drop, ...noStart } = meeting();
      expect((await book(lanAgent, customerId, noStart)).status).toBe(400);
      expect(await appointmentRows(customerId)).toHaveLength(0);
    });

    it('hạn mức 20 lần/giờ theo token: lần thứ 21 bị 429 RATE_LIMITED', async () => {
      const spender = await agentJwt('lan', ['WRITE_APPOINTMENT']);
      const notWatched = await createCustomer(
        'lan',
        'Khách W7b hạn mức',
        '0913400014',
      );
      const statuses: number[] = [];
      for (let i = 0; i < 21; i += 1) {
        statuses.push(
          (await book(spender, notWatched, meeting(), null)).status,
        );
      }
      expect(statuses.slice(0, 20).every((s) => s === 409)).toBe(true);
      expect(statuses[20]).toBe(429);
    });
  });
});

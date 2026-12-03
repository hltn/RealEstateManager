/**
 * INTEGRATION — `/crm/agent-proposals` (MCP Giai đoạn 3: AI ĐỀ XUẤT, nhân viên xác nhận) qua AuthModule +
 * AgentCredentialsModule + CrmModule THẬT (guard toàn cục, bảng scope, ValidationPipe, GlobalExceptionFilter) trên MongoDB
 * Replica Set thật (in-memory) và Redis THẬT (idempotency + rate limit; `docker compose -f docker-compose.dev.yml up -d
 * --wait`, key có tiền tố riêng mỗi lần chạy). Cookie plugin bị giả lập như agent-credentials.integration.spec.
 * Lưu ý: đổi token bị Throttle cố định 20 lần/phút/IP nên spec giữ tổng số lần đổi dưới mức đó.
 */
import { randomUUID } from 'crypto';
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
import { createMemoryReplSet } from '../../../shared/database/memory-replset.fixture';
import { FeatureFlagModule } from '../../../shared/feature-flags/feature-flag.module';
import { AgentCredentialsModule } from '../../agent-credentials/agent-credentials.module';
import { AuthModule } from '../../auth/auth.module';
import { CrmModule } from '../crm.module';
import { CrmSeedService } from '../seed/crm-seed.service';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
const RUN_ID = randomUUID().slice(0, 8);
const AI_NAME = 'Trợ lý AI - Đề xuất';
const DAY_MS = 24 * 60 * 60 * 1000;

type Res = { status: number; body: any };

describe('/crm/agent-proposals (AI đề xuất, người xác nhận, module CRM thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let agent: { token: string; serviceUserId: string; credentialId: string };
  /** Số lần agent chính đã gọi POST: hạn mức 20/giờ/credential nên xoay sang credential mới trước khi chạm trần. */
  let agentUses = 0;

  const send = async (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    token: string | null,
    payload?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Res> => {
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

  /** Mời nhiều người trong MỘT request (hạn mức CARE_TEAM_INVITE 30/phút/người tính theo request, không theo người). */
  const invite = async (userIds: string[], customerId: string) => {
    const res = await send(
      'POST',
      `/crm/customers/${customerId}/care-team/members`,
      tokens.admin,
      { userIds },
    );
    expect(res.status).toBe(201);
  };

  /** Tạo credential, đổi token thật, trả JWT agent; `joinCustomerId` mời user dịch vụ vào nhóm chăm sóc để thấy khách. */
  const agentJwt = async (scopes: string[]) => {
    const created = await send('POST', '/agent-credentials', tokens.admin, {
      name: `Scope ${scopes.join('+')} ${randomUUID().slice(0, 4)}`,
      serviceUserDisplayName: AI_NAME,
      role: 'STAFF',
      scopes,
    });
    expect(created.status).toBe(201);
    const { serviceUserId, _id: credentialId, token } = created.body.data;
    const exchanged = await send('POST', '/auth/agent-tokens/exchange', null, {
      token,
    });
    expect(exchanged.status).toBe(201);
    return {
      token: exchanged.body.accessToken as string,
      serviceUserId: serviceUserId as string,
      credentialId: credentialId as string,
    };
  };

  /** Khách riêng cho từng ca (mỗi khách chỉ có tối đa 10 thành viên phụ, và các ca không dẫm lên version của nhau). */
  const newCustomer = async (name: string, members?: string[]) => {
    if (!members && agentUses >= 12) {
      agent = await agentJwt(['READ', 'PROPOSE']);
      agentUses = 0;
    }
    const created = await send('POST', '/crm/customers', tokens.admin, {
      fullName: name,
      phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    });
    expect(created.status).toBe(201);
    const customerId = created.body.data.id as string;
    await invite(members ?? [ids.staffA, agent.serviceUserId], customerId);
    return customerId;
  };

  const detail = async (customerId: string) =>
    (await send('GET', `/crm/customers/${customerId}`, tokens.admin)).body.data;

  const propose = (
    token: string,
    payload: unknown,
    key: string | null = randomUUID(),
  ): Promise<Res> => {
    if (token === agent.token) agentUses += 1;
    return send(
      'POST',
      '/crm/agent-proposals',
      token,
      payload,
      key ? { 'x-idempotency-key': key } : {},
    );
  };

  const statusBody = (customerId: string, version: number, code = 'NET') => ({
    kind: 'CUSTOMER_STATUS',
    customerId,
    payload: { statusCode: code, version },
    reason: 'Khách vừa nhắn muốn được tư vấn thêm về căn hộ',
  });

  const appointmentBody = (customerId: string, over = {}) => ({
    kind: 'APPOINTMENT',
    customerId,
    payload: {
      type: 'SITE_VISIT',
      startAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
      title: 'Xem nhà mẫu theo đề nghị của khách',
      ...over,
    },
    reason: 'Khách hẹn đi xem nhà mẫu cuối tuần',
  });

  const confirm = (token: string, id: string, clientType = 'web') =>
    send('POST', `/crm/agent-proposals/${id}/confirm`, token, undefined, {
      'x-client-type': clientType,
    });
  const reject = (token: string, id: string, reason?: string) =>
    send(
      'POST',
      `/crm/agent-proposals/${id}/reject`,
      token,
      reason === undefined ? {} : { reason },
    );

  const audits = (entityType: string, entityId: string, action?: string) =>
    connection
      .collection('crm_audit_logs')
      .find({
        entityType,
        entityId: new Types.ObjectId(entityId),
        ...(action && { action }),
      })
      .toArray() as Promise<any[]>;

  const storedProposal = (id: string) =>
    connection
      .collection('agent_proposals')
      .findOne({ _id: new Types.ObjectId(id) }) as Promise<any>;

  beforeAll(async () => {
    process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
    process.env.CRM_ENABLED = 'true';
    process.env.CRM_PII_ENCRYPTION_KEY = 'ab'.repeat(32);
    process.env.REDIS_KEY_PREFIX = `it-ai-prop-${RUN_ID}:`;
    replSet = await createMemoryReplSet();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: 'qa-ai-proposals-secret' })],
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
    await Promise.all(
      connection.modelNames().map((name) => connection.model(name).init()),
    );
    await app.get(CrmSeedService).seedAll();

    const teams = connection.collection('teams');
    const teamX = await teams.insertOne({
      name: 'Nhóm X',
      code: 'PRX',
      deletedAt: null,
    });
    const teamY = await teams.insertOne({
      name: 'Nhóm Y',
      code: 'PRY',
      deletedAt: null,
    });
    ids.teamX = String(teamX.insertedId);
    ids.admin = await insertUser('admin@prop.test', 'ADMIN');
    ids.staffA = await insertUser('staffa@prop.test', 'STAFF');
    ids.staffOut = await insertUser('staffout@prop.test', 'STAFF');
    ids.mgrIn = await insertUser('mgrin@prop.test', 'MANAGER', {
      teamIds: [teamX.insertedId],
    });
    ids.mgrOut = await insertUser('mgrout@prop.test', 'MANAGER', {
      teamIds: [teamY.insertedId],
    });
    ids.editor = await insertUser('editor@prop.test', 'EDITOR');
    // Quản lý của nhóm = có tên trong `managerIds` của nhóm (không phải chỉ có role MANAGER).
    await teams.updateOne(
      { _id: teamX.insertedId },
      { $set: { managerIds: [new Types.ObjectId(ids.mgrIn)] } },
    );
    await teams.updateOne(
      { _id: teamY.insertedId },
      { $set: { managerIds: [new Types.ObjectId(ids.mgrOut)] } },
    );
    for (const key of ['admin', 'staffA', 'staffOut', 'mgrIn', 'mgrOut']) {
      tokens[key] = await login(`${key.toLowerCase()}@prop.test`);
    }
    tokens.editor = await login('editor@prop.test');
    agent = await agentJwt(['READ', 'PROPOSE']);
  });

  afterAll(async () => {
    delete process.env.AUTH_LOGIN_THROTTLE_LIMIT;
    delete process.env.CRM_ENABLED;
    delete process.env.CRM_PII_ENCRYPTION_KEY;
    delete process.env.REDIS_KEY_PREFIX;
    await app?.close();
    await replSet?.stop();
  });

  describe('AI tạo đề xuất (không đổi khách/lịch hẹn)', () => {
    it('201 CUSTOMER_STATUS: lưu PENDING, audit nguồn AI, báo người chăm sóc chính, KHÔNG đổi khách', async () => {
      const customerId = await newCustomer('Khách đề xuất tình trạng');
      const before = await detail(customerId);
      const res = await propose(
        agent.token,
        statusBody(customerId, before.version),
      );

      expect(res.status).toBe(201);
      const data = res.body.data;
      expect(data).toMatchObject({
        kind: 'CUSTOMER_STATUS',
        customerId,
        status: 'PENDING',
        payload: { statusCode: 'NET', version: before.version },
        proposedBy: { id: agent.serviceUserId, displayName: AI_NAME },
        decidedBy: null,
        resultRef: null,
        failureCode: null,
      });
      expect(data.payload.statusId).toEqual(expect.any(String));
      expect(data.summary).toContain('Khách net');
      expect(new Date(data.expiresAt).getTime()).toBeGreaterThan(
        Date.now() + 6 * DAY_MS,
      );

      const after = await detail(customerId);
      expect(after.version).toBe(before.version);
      expect(after.status.code).toBe(before.status.code);

      const audit = await audits('AGENT_PROPOSAL', data.id);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: 'PROPOSAL_CREATED',
        source: 'AI',
      });
      expect(String(audit[0].actorId)).toBe(agent.serviceUserId);

      // Người nhận là người chăm sóc chính (người tạo khách = admin), không phải nhân viên nào khác.
      const notes = (await connection
        .collection('notifications')
        .find({ dedupeKey: `AGENT_PROPOSAL:${data.id}` })
        .toArray()) as any[];
      expect(notes).toHaveLength(1);
      expect(String(notes[0].userId)).toBe(ids.admin);
      expect(notes[0].body).not.toMatch(/09\d{8}/);
    });

    it('201 CUSTOMER_CRITERIA và APPOINTMENT', async () => {
      const customerId = await newCustomer('Khách đề xuất tiêu chí và lịch');
      const v = (await detail(customerId)).version;
      const criteria = await propose(agent.token, {
        kind: 'CUSTOMER_CRITERIA',
        customerId,
        payload: {
          version: v,
          demand: { isDone: true, description: 'Căn 2 phòng ngủ' },
        },
        reason: 'Khách nói rõ nhu cầu trong tin nhắn',
      });
      expect(criteria.status).toBe(201);
      expect(criteria.body.data.summary).toBe('Cập nhật tiêu chí: nhu cầu');

      const appointment = await propose(
        agent.token,
        appointmentBody(customerId),
      );
      expect(appointment.status).toBe(201);
      expect(appointment.body.data.payload).not.toHaveProperty('customerId');
      expect(appointment.body.data.summary).toContain('Xem nhà mẫu');
      expect(
        await connection
          .collection('appointments')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(0);
      expect((await detail(customerId)).criteriaDone.demand).toBe(false);
    });

    it('payload sai -> 400 VALIDATION_FAILED với field payload.*, không tạo đề xuất', async () => {
      const customerId = await newCustomer('Khách payload sai');
      const v = (await detail(customerId)).version;
      const cases: Array<[Record<string, unknown>, string]> = [
        [
          { ...statusBody(customerId, v), payload: { statusCode: 'NET' } },
          'payload.version',
        ],
        [
          {
            ...statusBody(customerId, v),
            payload: { statusCode: 'NET', version: v, fullName: 'X' },
          },
          'payload.fullName',
        ],
        [
          {
            ...statusBody(customerId, v),
            payload: { statusCode: 'KHONG_CO', version: v },
          },
          'payload.statusCode',
        ],
        [
          appointmentBody(customerId, { startAt: '2020-01-01T00:00:00.000Z' }),
          'payload.startAt',
        ],
      ];
      for (const [body, field] of cases) {
        const res = await propose(agent.token, body);
        expect(res.status).toBe(400);
        expect(res.body.errorCode).toBe('VALIDATION_FAILED');
        expect(res.body.details.field).toBe(field);
      }
      const bad = await propose(agent.token, {
        ...statusBody(customerId, v),
        reason: '',
      });
      expect(bad.status).toBe(400);
      expect(
        await connection
          .collection('agent_proposals')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(0);
    });

    it('version cũ -> 409 VERSION_CONFLICT (AI phải đọc lại khách), không tạo đề xuất', async () => {
      const customerId = await newCustomer('Khách version cũ');
      const v = (await detail(customerId)).version;
      const res = await propose(agent.token, statusBody(customerId, v + 5));
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('VERSION_CONFLICT');
    });

    it('khách ngoài phạm vi của agent -> 404 CUSTOMER_NOT_FOUND', async () => {
      const customerId = await newCustomer('Khách agent không thấy', [
        ids.staffA,
      ]);
      const res = await propose(agent.token, statusBody(customerId, 0));
      expect(res.status).toBe(404);
      expect(res.body.errorCode).toBe('CUSTOMER_NOT_FOUND');
    });

    it('tối đa 3 đề xuất chờ cùng loại/khách: lần 4 -> 409 AGENT_PROPOSAL_LIMIT_EXCEEDED; loại khác vẫn tạo được; xử lý một cái thì tạo tiếp được', async () => {
      const customerId = await newCustomer('Khách đầy hàng đợi');
      const v = (await detail(customerId)).version;
      const criteria = (n: number) => ({
        kind: 'CUSTOMER_CRITERIA',
        customerId,
        payload: { version: v, timing: { description: `Mốc ${n}` } },
        reason: `Lần ${n}`,
      });
      const created: string[] = [];
      for (let i = 1; i <= 3; i += 1) {
        const res = await propose(agent.token, criteria(i));
        expect(res.status).toBe(201);
        created.push(res.body.data.id);
      }
      const over = await propose(agent.token, criteria(4));
      expect(over.status).toBe(409);
      expect(over.body.errorCode).toBe('AGENT_PROPOSAL_LIMIT_EXCEEDED');
      expect(
        (await propose(agent.token, appointmentBody(customerId))).status,
      ).toBe(201);

      expect((await reject(tokens.staffA, created[0])).status).toBe(200);
      expect((await propose(agent.token, criteria(5))).status).toBe(201);
    });

    it('cùng Idempotency-Key: đúng MỘT đề xuất, hai phản hồi giống nhau', async () => {
      const customerId = await newCustomer('Khách gửi lặp');
      const v = (await detail(customerId)).version;
      const key = randomUUID();
      const [a, b] = await Promise.all([
        propose(agent.token, statusBody(customerId, v), key),
        propose(agent.token, statusBody(customerId, v), key),
      ]);
      const again = await propose(agent.token, statusBody(customerId, v), key);
      for (const r of [a, b, again]) {
        expect([201, 409]).toContain(r.status);
      }
      expect(again.status).toBe(201);
      expect(again.body.data.id).toBe(
        [a, b].find((r) => r.status === 201)?.body.data.id,
      );
      expect(
        await connection
          .collection('agent_proposals')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(1);
    });

    it('người dùng thường gọi POST -> 403 INSUFFICIENT_ROLE; credential chỉ READ -> 403 AGENT_SCOPE_DENIED', async () => {
      const customerId = await newCustomer('Khách chặn quyền');
      const human = await propose(tokens.staffA, statusBody(customerId, 0));
      expect(human.status).toBe(403);
      expect(human.body.errorCode).toBe('INSUFFICIENT_ROLE');

      const readOnly = await agentJwt(['READ']);
      const res = await propose(readOnly.token, statusBody(customerId, 0));
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('AGENT_SCOPE_DENIED');
      expect(
        await connection
          .collection('agent_proposals')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(0);
    });

    it('quá 20 yêu cầu/giờ/credential -> 429 RATE_LIMITED', async () => {
      const limited = await agentJwt(['READ', 'PROPOSE']);
      const customerId = await newCustomer('Khách giới hạn tốc độ', [
        limited.serviceUserId,
      ]);
      // Payload sai (400) vẫn tốn hạn mức vì đếm trước khi kiểm tra.
      let last = 0;
      let consumed = 0;
      while (consumed < 25 && last !== 429) {
        const res = await propose(limited.token, {
          ...statusBody(customerId, 0),
          payload: {},
        });
        last = res.status;
        consumed += 1;
        if (res.status === 429) {
          expect(res.body.errorCode).toBe('RATE_LIMITED');
        }
      }
      expect(last).toBe(429);
      expect(consumed).toBe(21);
    });
  });

  describe('xem đề xuất (danh sách và chi tiết)', () => {
    it('{ data, meta }, lọc status/kind/customerId; agent có READ xem được; staff chỉ thấy khách của mình', async () => {
      const customerId = await newCustomer('Khách xem danh sách');
      const v = (await detail(customerId)).version;
      const s = await propose(agent.token, statusBody(customerId, v));
      const a = await propose(agent.token, appointmentBody(customerId));
      expect(s.status).toBe(201);
      expect(a.status).toBe(201);

      const byCustomer = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}`,
        tokens.admin,
      );
      expect(byCustomer.status).toBe(200);
      expect(byCustomer.body.meta).toMatchObject({ total: 2, page: 1 });
      expect(byCustomer.body.data.map((p: any) => p.id)).toEqual([
        a.body.data.id,
        s.body.data.id,
      ]);
      expect(byCustomer.body.data[0].customerName).toBe('Khách xem danh sách');

      const filtered = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}&kind=APPOINTMENT&status=PENDING`,
        tokens.staffA,
      );
      expect(filtered.body.data.map((p: any) => p.id)).toEqual([
        a.body.data.id,
      ]);
      const none = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}&status=CONFIRMED`,
        tokens.admin,
      );
      expect(none.body.data).toEqual([]);

      const asAgent = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}`,
        agent.token,
      );
      expect(asAgent.status).toBe(200);
      expect(asAgent.body.meta.total).toBe(2);

      const outsider = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}`,
        tokens.staffOut,
      );
      expect(outsider.status).toBe(200);
      expect(outsider.body.data).toEqual([]);
      expect(outsider.body.meta.total).toBe(0);

      const one = await send(
        'GET',
        `/crm/agent-proposals/${s.body.data.id}`,
        tokens.staffA,
      );
      expect(one.status).toBe(200);
      expect(one.body.data.id).toBe(s.body.data.id);
      const hidden = await send(
        'GET',
        `/crm/agent-proposals/${s.body.data.id}`,
        tokens.staffOut,
      );
      expect(hidden.status).toBe(404);
    });

    it('EDITOR không có quyền CRM -> 403', async () => {
      const res = await send('GET', '/crm/agent-proposals', tokens.editor);
      expect(res.status).toBe(403);
    });
  });

  describe('nhân viên xác nhận', () => {
    it('CUSTOMER_STATUS: đổi tình trạng bằng quyền người xác nhận; audit khách do NGƯỜI làm kèm proposalId; xác nhận lại là no-op', async () => {
      const customerId = await newCustomer('Khách xác nhận tình trạng');
      const v = (await detail(customerId)).version;
      const proposal = (await propose(agent.token, statusBody(customerId, v)))
        .body.data;

      const res = await confirm(tokens.staffA, proposal.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'CONFIRMED',
        decidedBy: { id: ids.staffA },
        resultRef: { entityType: 'CUSTOMER', entityId: customerId },
      });

      const after = await detail(customerId);
      expect(after.status.code).toBe('NET');
      expect(after.version).toBe(v + 1);

      const changed = await audits('CUSTOMER', customerId, 'STATUS_CHANGED');
      expect(changed).toHaveLength(1);
      expect(String(changed[0].actorId)).toBe(ids.staffA);
      expect(changed[0].source).toBe('WEB');
      const fields = changed[0].changes.map((c: any) => c.field);
      expect(fields).toEqual(
        expect.arrayContaining(['status', 'proposalId', 'proposedBy']),
      );
      expect(
        changed[0].changes.find((c: any) => c.field === 'proposalId').to,
      ).toBe(proposal.id);

      const decided = await audits(
        'AGENT_PROPOSAL',
        proposal.id,
        'PROPOSAL_CONFIRMED',
      );
      expect(decided).toHaveLength(1);
      expect(String(decided[0].actorId)).toBe(ids.staffA);

      const again = await confirm(tokens.staffA, proposal.id);
      expect(again.status).toBe(200);
      expect(again.body.data.status).toBe('CONFIRMED');
      expect((await detail(customerId)).version).toBe(v + 1);
      expect(
        await audits('CUSTOMER', customerId, 'STATUS_CHANGED'),
      ).toHaveLength(1);
      expect(
        await audits('AGENT_PROPOSAL', proposal.id, 'PROPOSAL_CONFIRMED'),
      ).toHaveLength(1);

      // Đã xác nhận thì không từ chối được nữa.
      const late = await reject(tokens.staffA, proposal.id);
      expect(late.status).toBe(409);
      expect(late.body.errorCode).toBe('AGENT_PROPOSAL_NOT_PENDING');
    });

    it('CUSTOMER_CRITERIA: tiêu chí thật sự được cập nhật', async () => {
      const customerId = await newCustomer('Khách xác nhận tiêu chí');
      const v = (await detail(customerId)).version;
      const proposal = (
        await propose(agent.token, {
          kind: 'CUSTOMER_CRITERIA',
          customerId,
          payload: {
            version: v,
            demand: { isDone: true, description: 'Căn 2 phòng ngủ' },
          },
          reason: 'Khách nói rõ nhu cầu',
        })
      ).body.data;
      const res = await confirm(tokens.admin, proposal.id);
      expect(res.status).toBe(200);
      const after = await detail(customerId);
      expect(after.criteria.demand).toMatchObject({
        isDone: true,
        description: 'Căn 2 phòng ngủ',
      });
      const changed = await audits('CUSTOMER', customerId, 'CRITERIA_UPDATED');
      expect(changed).toHaveLength(1);
      expect(String(changed[0].actorId)).toBe(ids.admin);
      expect(changed[0].changes.map((c: any) => c.field)).toContain(
        'proposalId',
      );
    });

    it('APPOINTMENT: lịch hẹn do NGƯỜI XÁC NHẬN tạo (createdBy = người xác nhận), resultRef trỏ tới lịch', async () => {
      const customerId = await newCustomer('Khách xác nhận lịch hẹn');
      const proposal = (await propose(agent.token, appointmentBody(customerId)))
        .body.data;
      const res = await confirm(tokens.staffA, proposal.id, 'mobile');
      expect(res.status).toBe(200);
      expect(res.body.data.resultRef.entityType).toBe('APPOINTMENT');

      const rows = (await connection
        .collection('appointments')
        .find({ customerId: new Types.ObjectId(customerId) })
        .toArray()) as any[];
      expect(rows).toHaveLength(1);
      expect(String(rows[0]._id)).toBe(res.body.data.resultRef.entityId);
      expect(String(rows[0].createdBy)).toBe(ids.staffA);
      expect(rows[0].createdBy).not.toEqual(
        new Types.ObjectId(agent.serviceUserId),
      );
      expect(rows[0].title).toBe('Xem nhà mẫu theo đề nghị của khách');

      const created = await audits(
        'APPOINTMENT',
        String(rows[0]._id),
        'APPOINTMENT_CREATED',
      );
      expect(created).toHaveLength(1);
      expect(String(created[0].actorId)).toBe(ids.staffA);
      expect(created[0].source).toBe('MOBILE');
      expect(created[0].changes.map((c: any) => c.field)).toContain(
        'proposalId',
      );
    });

    it('hai người xác nhận cùng lúc: thực thi đúng MỘT lần (một lịch hẹn, một audit), cả hai nhận 200 CONFIRMED', async () => {
      const customerId = await newCustomer('Khách bấm đúp');
      const proposal = (await propose(agent.token, appointmentBody(customerId)))
        .body.data;
      const [a, b, c] = await Promise.all([
        confirm(tokens.staffA, proposal.id),
        confirm(tokens.admin, proposal.id),
        confirm(tokens.staffA, proposal.id),
      ]);
      expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
      for (const r of [a, b, c]) expect(r.body.data.status).toBe('CONFIRMED');
      expect(
        await connection
          .collection('appointments')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(1);
      expect(
        await audits('AGENT_PROPOSAL', proposal.id, 'PROPOSAL_CONFIRMED'),
      ).toHaveLength(1);
    });

    it('khách bị sửa sau khi đề xuất: xác nhận -> 409 VERSION_CONFLICT, đề xuất FAILED (có failureCode + audit), khách không đổi, không xác nhận lại được', async () => {
      const customerId = await newCustomer('Khách bị sửa giữa chừng');
      const v = (await detail(customerId)).version;
      const proposal = (await propose(agent.token, statusBody(customerId, v)))
        .body.data;
      const edit = await send(
        'PATCH',
        `/crm/customers/${customerId}`,
        tokens.admin,
        { version: v, fullName: 'Khách đã đổi tên' },
      );
      expect(edit.status).toBe(200);

      const res = await confirm(tokens.staffA, proposal.id);
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('VERSION_CONFLICT');

      const stored = await storedProposal(proposal.id);
      expect(stored).toMatchObject({
        status: 'FAILED',
        failureCode: 'VERSION_CONFLICT',
      });
      expect(String(stored.decidedById)).toBe(ids.staffA);
      const failed = await audits(
        'AGENT_PROPOSAL',
        proposal.id,
        'PROPOSAL_FAILED',
      );
      expect(failed).toHaveLength(1);
      expect(
        await audits('AGENT_PROPOSAL', proposal.id, 'PROPOSAL_CONFIRMED'),
      ).toHaveLength(0);
      const after = await detail(customerId);
      expect(after.status.code).not.toBe('NET');

      const shown = await send(
        'GET',
        `/crm/agent-proposals/${proposal.id}`,
        tokens.staffA,
      );
      expect(shown.body.data).toMatchObject({
        status: 'FAILED',
        failureCode: 'VERSION_CONFLICT',
      });
      const retry = await confirm(tokens.staffA, proposal.id);
      expect(retry.status).toBe(409);
      expect(retry.body.errorCode).toBe('AGENT_PROPOSAL_NOT_PENDING');
    });

    it('quy tắc nghiệp vụ lúc xác nhận vẫn áp dụng: lịch hẹn đã quá giờ khi xác nhận -> 400 và đề xuất FAILED', async () => {
      const customerId = await newCustomer('Khách lịch quá giờ');
      const proposal = (await propose(agent.token, appointmentBody(customerId)))
        .body.data;
      await connection.collection('agent_proposals').updateOne(
        { _id: new Types.ObjectId(proposal.id) },
        {
          $set: {
            'payload.startAt': new Date(Date.now() - DAY_MS).toISOString(),
          },
        },
      );
      const res = await confirm(tokens.staffA, proposal.id);
      expect(res.status).toBe(400);
      expect((await storedProposal(proposal.id)).status).toBe('FAILED');
      expect(
        await connection
          .collection('appointments')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(0);
    });
  });

  describe('nhân viên từ chối', () => {
    it('từ chối có lý do: REJECTED + audit, khách không đổi; từ chối lại là no-op; xác nhận sau đó -> 409 NOT_PENDING', async () => {
      const customerId = await newCustomer('Khách bị từ chối');
      const v = (await detail(customerId)).version;
      const proposal = (await propose(agent.token, statusBody(customerId, v)))
        .body.data;

      const res = await reject(tokens.staffA, proposal.id, 'Chưa đủ thông tin');
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        status: 'REJECTED',
        decisionReason: 'Chưa đủ thông tin',
        decidedBy: { id: ids.staffA },
      });
      const audit = await audits(
        'AGENT_PROPOSAL',
        proposal.id,
        'PROPOSAL_REJECTED',
      );
      expect(audit).toHaveLength(1);
      expect(audit[0].reason).toBe('Chưa đủ thông tin');
      expect((await detail(customerId)).version).toBe(v);

      expect((await reject(tokens.staffA, proposal.id)).status).toBe(200);
      expect(
        await audits('AGENT_PROPOSAL', proposal.id, 'PROPOSAL_REJECTED'),
      ).toHaveLength(1);
      const late = await confirm(tokens.staffA, proposal.id);
      expect(late.status).toBe(409);
      expect(late.body.errorCode).toBe('AGENT_PROPOSAL_NOT_PENDING');
      expect(late.body.details.status).toBe('REJECTED');
    });

    it('từ chối không cần lý do', async () => {
      const customerId = await newCustomer('Khách từ chối không lý do');
      const proposal = (await propose(agent.token, appointmentBody(customerId)))
        .body.data;
      const res = await reject(tokens.admin, proposal.id);
      expect(res.status).toBe(200);
      expect(res.body.data.decisionReason).toBeNull();
    });
  });

  describe('hết hạn', () => {
    it('đề xuất quá hạn: đọc thấy EXPIRED (lọc đúng), xác nhận/từ chối -> 409 AGENT_PROPOSAL_EXPIRED, khách không đổi, DB ghi EXPIRED', async () => {
      const customerId = await newCustomer('Khách đề xuất hết hạn');
      const v = (await detail(customerId)).version;
      const proposal = (await propose(agent.token, statusBody(customerId, v)))
        .body.data;
      await connection
        .collection('agent_proposals')
        .updateOne(
          { _id: new Types.ObjectId(proposal.id) },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );

      const shown = await send(
        'GET',
        `/crm/agent-proposals/${proposal.id}`,
        tokens.staffA,
      );
      expect(shown.body.data.status).toBe('EXPIRED');
      // GET không ghi DB: trạng thái lưu vẫn là PENDING cho tới khi có người chạm vào.
      expect((await storedProposal(proposal.id)).status).toBe('PENDING');

      const expired = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}&status=EXPIRED`,
        tokens.admin,
      );
      expect(expired.body.data.map((p: any) => p.id)).toEqual([proposal.id]);
      const pending = await send(
        'GET',
        `/crm/agent-proposals?customerId=${customerId}&status=PENDING`,
        tokens.admin,
      );
      expect(pending.body.data).toEqual([]);

      const res = await confirm(tokens.staffA, proposal.id);
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('AGENT_PROPOSAL_EXPIRED');
      expect((await storedProposal(proposal.id)).status).toBe('EXPIRED');
      const rej = await reject(tokens.staffA, proposal.id);
      expect(rej.status).toBe(409);
      expect(rej.body.errorCode).toBe('AGENT_PROPOSAL_EXPIRED');
      expect((await detail(customerId)).version).toBe(v);
    });

    it('đề xuất quá hạn không tính vào trần 3 đề xuất chờ', async () => {
      const customerId = await newCustomer('Khách trần và hết hạn');
      const v = (await detail(customerId)).version;
      const body = (n: number) => ({
        kind: 'CUSTOMER_CRITERIA',
        customerId,
        payload: { version: v, finance: { description: `Ngân sách ${n}` } },
        reason: `Lần ${n}`,
      });
      for (let i = 1; i <= 3; i += 1) {
        expect((await propose(agent.token, body(i))).status).toBe(201);
      }
      await connection
        .collection('agent_proposals')
        .updateMany(
          { customerId: new Types.ObjectId(customerId) },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );
      expect((await propose(agent.token, body(4))).status).toBe(201);
    });
  });

  describe('chỉ người dùng thật được xác nhận/từ chối', () => {
    it('JWT của Agent (kể cả có đủ scope) -> 403, đề xuất vẫn PENDING', async () => {
      const customerId = await newCustomer('Khách agent tự duyệt');
      const proposal = (await propose(agent.token, appointmentBody(customerId)))
        .body.data;
      const fullAgent = await agentJwt(['READ', 'WRITE_CARE_LOG', 'PROPOSE']);
      await invite([fullAgent.serviceUserId], customerId);

      for (const token of [agent.token, fullAgent.token]) {
        const c = await confirm(token, proposal.id);
        expect(c.status).toBe(403);
        expect(c.body.errorCode).toBe('AGENT_SCOPE_DENIED');
        const r = await reject(token, proposal.id, 'tự từ chối');
        expect(r.status).toBe(403);
        expect(r.body.errorCode).toBe('AGENT_SCOPE_DENIED');
      }
      expect((await storedProposal(proposal.id)).status).toBe('PENDING');
      expect(
        await connection
          .collection('appointments')
          .countDocuments({ customerId: new Types.ObjectId(customerId) }),
      ).toBe(0);
    });
  });

  describe('ma trận quyền khi xác nhận', () => {
    it('Admin và Manager của nhóm chủ khách xác nhận được; staff ngoài nhóm chăm sóc, Manager nhóm khác -> 404; EDITOR -> 403; không ai ngoài phạm vi làm hỏng đề xuất', async () => {
      const customerId = await newCustomer('Khách ma trận quyền');
      await connection
        .collection('customers')
        .updateOne(
          { _id: new Types.ObjectId(customerId) },
          { $set: { teamIds: [new Types.ObjectId(ids.teamX)] } },
        );
      const v = (await detail(customerId)).version;
      const statusProposal = (
        await propose(agent.token, statusBody(customerId, v))
      ).body.data;

      for (const who of ['staffOut', 'mgrOut']) {
        const res = await confirm(tokens[who], statusProposal.id);
        expect(res.status).toBe(404);
        const rej = await reject(tokens[who], statusProposal.id);
        expect(rej.status).toBe(404);
      }
      expect((await confirm(tokens.editor, statusProposal.id)).status).toBe(
        403,
      );
      expect((await storedProposal(statusProposal.id)).status).toBe('PENDING');

      const byManager = await confirm(tokens.mgrIn, statusProposal.id);
      expect(byManager.status).toBe(200);
      expect(byManager.body.data.decidedBy.id).toBe(ids.mgrIn);

      const apptProposal = (
        await propose(agent.token, appointmentBody(customerId))
      ).body.data;
      const byAdmin = await confirm(tokens.admin, apptProposal.id);
      expect(byAdmin.status).toBe(200);
      const created = (await connection
        .collection('appointments')
        .findOne({ customerId: new Types.ObjectId(customerId) })) as any;
      expect(String(created.createdBy)).toBe(ids.admin);
    });
  });
});

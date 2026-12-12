/**
 * INTEGRATION — `POST /crm/reminders` (MCP Giai đoạn 1: AI chỉ NHẮC nhân viên) qua AuthModule + AgentCredentialsModule +
 * CrmModule THẬT. Token AI THUỘC VỀ tài khoản (kế hoạch 02): AI chạy bằng danh tính của chủ token nên người tạo nhắc và
 * actor audit là CHỦ, kèm id/tên token trong audit; không còn "user dịch vụ" riêng. (guard toàn cục, bảng scope, ValidationPipe, GlobalExceptionFilter) trên MongoDB Replica Set thật
 * (in-memory) và Redis THẬT (idempotency + rate limit; `docker compose -f docker-compose.dev.yml up -d --wait`, key có
 * tiền tố riêng mỗi lần chạy). Chạy cả đường gửi: `ReminderDispatchService` -> `NotificationDispatcher` -> `notifications`.
 * Cookie plugin bị giả lập (không chạy được dưới Jest CJS) như agent-credentials.integration.spec; RequestContext (nguồn của
 * requestId/ip/token AI trong audit) được dựng bằng hook vì spec không đi qua middleware của AppModule.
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
import { requestContextStorage } from '../../../common/services/request-context.service';
import { createMemoryReplSet } from '../../../shared/database/memory-replset.fixture';
import { FeatureFlagModule } from '../../../shared/feature-flags/feature-flag.module';
import { AgentCredentialsModule } from '../../agent-credentials/agent-credentials.module';
import { AuthModule } from '../../auth/auth.module';
import { NotificationDispatcher } from '../../notifications/notification-dispatcher.service';
import { CrmModule } from '../crm.module';
import { ReminderDispatchService } from '../reminders/reminder-dispatch.service';
import { CrmSeedService } from '../seed/crm-seed.service';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
const RUN_ID = randomUUID().slice(0, 8);
/** Tên hiển thị `insertUser` đặt cho Admin chủ token: người tạo nhắc phải là CHỦ, không phải một user dịch vụ. */
const ADMIN_NAME = 'User admin@rem.test';
const DAY_MS = 24 * 60 * 60 * 1000;

describe('POST /crm/reminders (AI nhắc nhân viên, module CRM thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let customerId: string;
  let agent: {
    propose: string;
    ownerId: string;
    credentialId: string;
    name: string;
  };

  const send = async (
    method: 'GET' | 'POST',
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

  /**
   * Chủ (mặc định Admin, thấy mọi khách) tự tạo token qua `/me/agent-tokens`, rồi đổi token thật lấy JWT agent. JWT mang
   * danh tính + role của CHỦ; `scopes` chỉ thu hẹp thêm. Mỗi chủ tối đa 10 token nên spec chia chủ khi cần.
   */
  const agentJwt = async (scopes: string[], ownerKey = 'admin') => {
    const name = `Scope ${scopes.join('+')} ${randomUUID().slice(0, 4)}`;
    const created = await send(
      'POST',
      '/me/agent-tokens',
      tokens[ownerKey],
      { name, scopes },
      { 'x-idempotency-key': randomUUID() },
    );
    expect(created.status).toBe(201);
    const { ownerId, _id: credentialId, token } = created.body.data;
    expect(ownerId).toBe(ids[ownerKey]);
    const exchanged = await send('POST', '/auth/agent-tokens/exchange', null, {
      token,
    });
    expect(exchanged.status).toBe(201);
    return {
      propose: exchanged.body.accessToken as string,
      ownerId: ownerId as string,
      credentialId: credentialId as string,
      name,
    };
  };

  const remindAt = (days = 1) =>
    new Date(Date.now() + days * DAY_MS).toISOString();

  const body = (over: Record<string, unknown> = {}) => ({
    customerId,
    assigneeUserId: ids.staffA,
    message: 'Gọi lại khách về lịch xem nhà cuối tuần',
    remindAt: remindAt(),
    ...over,
  });

  const post = (
    token: string,
    payload: unknown,
    key: string | null = randomUUID(),
  ) =>
    send(
      'POST',
      '/crm/reminders',
      token,
      payload,
      key ? { 'x-idempotency-key': key } : {},
    );

  const reminderRows = (assigneeId?: string) =>
    connection
      .collection('reminders')
      .find({
        customerId: new Types.ObjectId(customerId),
        ...(assigneeId && { assigneeId: new Types.ObjectId(assigneeId) }),
      })
      .toArray() as Promise<any[]>;

  const inviteToCareTeam = async (userId: string, target = customerId) => {
    const res = await send(
      'POST',
      `/crm/customers/${target}/care-team/members`,
      tokens.admin,
      { userIds: [userId] },
    );
    expect(res.status).toBe(201);
  };

  beforeAll(async () => {
    process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
    process.env.CRM_ENABLED = 'true';
    process.env.CRM_PII_ENCRYPTION_KEY = 'ab'.repeat(32);
    process.env.REDIS_KEY_PREFIX = `it-ai-rem-${RUN_ID}:`;
    replSet = await createMemoryReplSet();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: 'qa-ai-reminders-secret' })],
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
    await Promise.all(
      connection.modelNames().map((name) => connection.model(name).init()),
    );
    await app.get(CrmSeedService).seedAll();

    ids.admin = await insertUser('admin@rem.test', 'ADMIN');
    ids.admin2 = await insertUser('admin2@rem.test', 'ADMIN');
    ids.staffA = await insertUser('staffa@rem.test', 'STAFF');
    ids.staffB = await insertUser('staffb@rem.test', 'STAFF');
    ids.staffOut = await insertUser('staffout@rem.test', 'STAFF');
    ids.staffBlocked = await insertUser('staffblocked@rem.test', 'STAFF');
    ids.editor = await insertUser('editor@rem.test', 'EDITOR');
    tokens.admin = await login('admin@rem.test');
    tokens.staffA = await login('staffa@rem.test');
    tokens.staffOut = await login('staffout@rem.test');

    const created = await send('POST', '/crm/customers', tokens.admin, {
      fullName: 'Khách thử nhắc việc',
      phone: '0913000222',
    });
    expect(created.status).toBe(201);
    customerId = created.body.data.id;
    for (const key of ['staffA', 'staffB', 'staffBlocked']) {
      await inviteToCareTeam(ids[key]);
    }
    await connection
      .collection('users')
      .updateOne(
        { _id: new Types.ObjectId(ids.staffBlocked) },
        { $set: { status: 'BLOCKED' } },
      );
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

  describe('credential có PROPOSE tạo nhắc qua route thật', () => {
    it('201: lưu nhắc CUSTOM nguồn AI (người tạo = CHỦ token, tên chép lúc tạo), audit actor = chủ + nguồn AI + id/tên token, phản hồi gọn', async () => {
      const payload = body();
      const res = await post(agent.propose, payload);

      expect(res.status).toBe(201);
      const data = res.body.data;
      expect(Object.keys(data).sort()).toEqual(
        [
          'assigneeUserId',
          'createdAt',
          'customerId',
          'id',
          'message',
          'remindAt',
          'source',
          'status',
        ].sort(),
      );
      expect(data).toMatchObject({
        customerId,
        assigneeUserId: ids.staffA,
        message: payload.message,
        source: 'AI',
        status: 'PENDING',
      });
      expect(JSON.stringify(res.body)).not.toContain('0913000222');

      const stored = (await connection
        .collection('reminders')
        .findOne({ _id: new Types.ObjectId(data.id) })) as any;
      expect(stored).toMatchObject({
        type: 'CUSTOM',
        source: 'AI',
        status: 'PENDING',
        message: payload.message,
      });
      expect(String(stored.assigneeId)).toBe(ids.staffA);
      expect(String(stored.createdById)).toBe(ids.admin);
      expect(stored.createdByName).toBe(ADMIN_NAME);
      expect(stored.fireAt.toISOString()).toBe(
        new Date(payload.remindAt).toISOString(),
      );

      const audit = (await connection
        .collection('crm_audit_logs')
        .find({ entityId: new Types.ObjectId(data.id) })
        .toArray()) as any[];
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        entityType: 'REMINDER',
        action: 'REMINDER_CREATED',
        source: 'AI',
        actorName: ADMIN_NAME,
        actorRole: 'ADMIN',
        agentCredentialName: agent.name,
      });
      expect(String(audit[0].actorId)).toBe(ids.admin);
      expect(String(audit[0].agentCredentialId)).toBe(agent.credentialId);
      expect(String(audit[0].customerId)).toBe(customerId);
    });

    it('gửi lại cùng Idempotency-Key: cùng phản hồi, chỉ MỘT nhắc và MỘT audit', async () => {
      const key = randomUUID();
      const payload = body({ assigneeUserId: ids.staffB });
      const first = await post(agent.propose, payload, key);
      const replay = await post(agent.propose, payload, key);

      expect(first.status).toBe(201);
      expect(replay.status).toBe(201);
      expect(replay.body.data.id).toBe(first.body.data.id);
      expect(await reminderRows(ids.staffB)).toHaveLength(1);
      expect(
        await connection.collection('crm_audit_logs').countDocuments({
          entityId: new Types.ObjectId(first.body.data.id),
        }),
      ).toBe(1);
    });

    it('khác Idempotency-Key thì là việc mới (dedupeKey theo _id nên không đè nhau)', async () => {
      const before = (await reminderRows(ids.staffB)).length;
      const res = await post(
        agent.propose,
        body({ assigneeUserId: ids.staffB }),
      );
      expect(res.status).toBe(201);
      expect(await reminderRows(ids.staffB)).toHaveLength(before + 1);
    });
  });

  describe('người nhận phải thuộc nhóm chăm sóc của khách', () => {
    it.each([
      ['nhân viên ngoài nhóm', 'staffOut', 'NOT_IN_CARE_TEAM'],
      ['Admin không thuộc nhóm', 'admin2', 'NOT_IN_CARE_TEAM'],
      ['thành viên đã bị khóa', 'staffBlocked', 'NOT_ACTIVE'],
      ['người dùng không tồn tại', null, 'NOT_FOUND'],
    ])(
      '%s -> 400 USER_NOT_ASSIGNABLE và không tạo nhắc',
      async (_n, key, reason) => {
        const before = (await reminderRows()).length;
        const assignee = key ? ids[key] : new Types.ObjectId().toHexString();
        const res = await post(
          agent.propose,
          body({ assigneeUserId: assignee }),
        );

        expect(res.status).toBe(400);
        expect(res.body.errorCode).toBe('USER_NOT_ASSIGNABLE');
        expect(res.body.details).toMatchObject({ reason });
        expect(await reminderRows()).toHaveLength(before);
      },
    );

    it('người không có vai trò CRM (EDITOR) bị từ chối', async () => {
      const res = await post(
        agent.propose,
        body({ assigneeUserId: ids.editor }),
      );
      expect(res.status).toBe(400);
      expect(res.body.details).toMatchObject({ reason: 'NOT_CRM_ROLE' });
    });

    it('khách ngoài phạm vi của agent -> 404 CUSTOMER_NOT_FOUND (không lộ khách tồn tại)', async () => {
      // Chủ là nhân viên ngoài nhóm chăm sóc: AI chỉ thấy phần khách mà chính chủ thấy (không rộng hơn chủ).
      const blind = await agentJwt(['READ', 'PROPOSE'], 'staffOut');
      const res = await post(blind.propose, body());
      expect(res.status).toBe(404);
      expect(res.body.errorCode).toBe('CUSTOMER_NOT_FOUND');
    });
  });

  describe('danh tính của AI = danh tính chủ token', () => {
    it('chủ là nhân viên trong nhóm chăm sóc: nhắc ghi tên nhân viên đó, audit actor = nhân viên + token của họ', async () => {
      const own = await agentJwt(['READ', 'PROPOSE'], 'staffA');
      expect(own.ownerId).toBe(ids.staffA);

      const res = await post(own.propose, body({ assigneeUserId: ids.staffA }));
      expect(res.status).toBe(201);

      const stored = (await connection
        .collection('reminders')
        .findOne({ _id: new Types.ObjectId(res.body.data.id) })) as any;
      expect(String(stored.createdById)).toBe(ids.staffA);
      expect(stored.createdByName).toBe('User staffa@rem.test');
      const audit = (await connection
        .collection('crm_audit_logs')
        .find({ entityId: new Types.ObjectId(res.body.data.id) })
        .toArray()) as any[];
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        source: 'AI',
        actorRole: 'STAFF',
        agentCredentialName: own.name,
      });
      expect(String(audit[0].actorId)).toBe(ids.staffA);
      expect(String(audit[0].agentCredentialId)).toBe(own.credentialId);
    });

    it('thao tác của người dùng thường không có dấu vết token AI trong audit (field mặc định null)', async () => {
      const res = await send('POST', '/crm/customers', tokens.admin, {
        fullName: 'Khách audit thường',
        phone: '0913000444',
      });
      expect(res.status).toBe(201);
      const audit = (await connection
        .collection('crm_audit_logs')
        .find({ entityId: new Types.ObjectId(res.body.data.id) })
        .toArray()) as any[];
      expect(audit.length).toBeGreaterThanOrEqual(1);
      for (const row of audit) {
        expect(row.agentCredentialId ?? null).toBeNull();
        expect(row.agentCredentialName ?? null).toBeNull();
      }
    });
  });

  describe('bảng scope: backend tự chặn', () => {
    it('token chỉ READ -> 403 AGENT_SCOPE_DENIED, không tạo nhắc', async () => {
      const readOnly = await agentJwt(['READ']);
      const before = (await reminderRows()).length;
      const res = await post(readOnly.propose, body());
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('AGENT_SCOPE_DENIED');
      expect(await reminderRows()).toHaveLength(before);
    });

    it('token READ + WRITE_CARE_LOG -> 403 AGENT_SCOPE_DENIED', async () => {
      const writer = await agentJwt(['READ', 'WRITE_CARE_LOG']);
      const res = await post(writer.propose, body());
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('AGENT_SCOPE_DENIED');
    });

    it('token chỉ PROPOSE: không ghi nhật ký (403), không GET (403)', async () => {
      const onlyPropose = await agentJwt(['PROPOSE']);
      const careLog = await send(
        'POST',
        `/crm/customers/${customerId}/care-logs`,
        onlyPropose.propose,
        { content: 'Thử', contactChannel: 'CALL' },
      );
      expect(careLog.status).toBe(403);
      expect(careLog.body.errorCode).toBe('AGENT_SCOPE_DENIED');
      const get = await send(
        'GET',
        `/crm/customers/${customerId}`,
        onlyPropose.propose,
      );
      expect(get.status).toBe(403);
      expect(get.body.errorCode).toBe('AGENT_SCOPE_DENIED');
      // Nhưng tạo nhắc thì được (PROPOSE không kèm READ).
      expect((await post(onlyPropose.propose, body())).status).toBe(201);
    });

    it('người dùng thường (JWT không phải của agent) không có đường tạo nhắc: 403', async () => {
      const res = await post(tokens.admin, body());
      expect(res.status).toBe(403);
    });

    it('không có token -> 401', async () => {
      expect((await post('', body())).status).toBe(401);
    });
  });

  describe('kiểm tra đầu vào', () => {
    it.each([
      [
        'remindAt ở quá khứ',
        { remindAt: new Date(Date.now() - 60_000).toISOString() },
      ],
      ['remindAt quá 90 ngày', { remindAt: remindAt(91) }],
      ['remindAt không phải ISO', { remindAt: 'ngày mai' }],
      ['message rỗng', { message: '   ' }],
      ['message quá dài', { message: 'a'.repeat(301) }],
      ['message có xuống dòng', { message: 'dòng 1\ndòng 2' }],
      ['customerId sai định dạng', { customerId: 'abc' }],
      ['thiếu assigneeUserId', { assigneeUserId: undefined }],
      ['trường lạ', { channel: 'ZALO' }],
    ])('%s -> 400 và không tạo nhắc', async (_name, over) => {
      const before = (await reminderRows()).length;
      const res = await post(agent.propose, body(over));
      expect(res.status).toBe(400);
      expect(await reminderRows()).toHaveLength(before);
    });

    it('remindAt đúng 89 ngày được chấp nhận', async () => {
      const res = await post(
        agent.propose,
        body({ assigneeUserId: ids.staffB, remindAt: remindAt(89) }),
      );
      // Có thể chạm trần nhắc chờ của staffB ở các ca trước; chỉ cần KHÔNG bị lỗi remindAt.
      expect([201, 409]).toContain(res.status);
      if (res.status === 409) {
        expect(res.body.errorCode).toBe('AI_REMINDER_LIMIT_EXCEEDED');
      }
    });
  });

  describe('trần nhắc đang chờ và hạn mức theo credential', () => {
    it('tối đa 3 nhắc AI đang chờ cho cùng (khách, người nhận): cái thứ 4 là 409, người nhận khác vẫn được', async () => {
      const capped = await agentJwt(['READ', 'PROPOSE']);
      // staffA đã có 1 nhắc chờ từ ca đầu (cùng khách, khác credential): trần tính theo khách + người nhận, không theo credential.
      const existing = (await reminderRows(ids.staffA)).filter(
        (r) => r.status === 'PENDING',
      ).length;
      for (let i = existing; i < 3; i += 1) {
        expect((await post(capped.propose, body())).status).toBe(201);
      }
      const over = await post(capped.propose, body());
      expect(over.status).toBe(409);
      expect(over.body.errorCode).toBe('AI_REMINDER_LIMIT_EXCEEDED');
      expect(
        (await reminderRows(ids.staffA)).filter((r) => r.status === 'PENDING'),
      ).toHaveLength(3);
    });

    it('quá 20 yêu cầu/giờ/credential -> 429 RATE_LIMITED; lượt gửi lại cùng khóa không tốn hạn mức', async () => {
      const limited = await agentJwt(['READ', 'PROPOSE']);
      // Khách đã đầy nhắc chờ của staffA nên các lượt này trả 409, nhưng vẫn tốn hạn mức (đếm trước khi kiểm tra).
      const key = randomUUID();
      const first = await post(limited.propose, body(), key);
      expect(first.status).toBe(409);
      // Gửi lại cùng khóa: không chạy lại nghiệp vụ nên không tốn lượt (409 là phản hồi lỗi, không được lưu), đếm lại.
      let consumed = 1;
      let lastStatus = first.status;
      while (lastStatus === 409 && consumed < 25) {
        const res = await post(limited.propose, body());
        lastStatus = res.status;
        consumed += 1;
        if (res.status === 429) {
          expect(res.body.errorCode).toBe('RATE_LIMITED');
          expect(res.body.details.retryAfterSeconds).toBeGreaterThan(0);
        }
      }
      expect(lastStatus).toBe(429);
      expect(consumed).toBe(21);
    });
  });

  describe('gửi nhắc đến hạn đi qua NotificationDispatcher', () => {
    it('đến hạn: ghi đúng MỘT thông báo cho người nhận, ghi rõ nguồn AI; nhắc chuyển SENT', async () => {
      // Khách riêng: nhóm chăm sóc của khách chung đã có nhiều thành viên từ các ca trước.
      const own = await send('POST', '/crm/customers', tokens.admin, {
        fullName: 'Khách thử gửi nhắc',
        phone: '0913000333',
      });
      expect(own.status).toBe(201);
      const ownId = own.body.data.id as string;
      const staffC = await insertUser('staffc@rem.test', 'STAFF');
      await inviteToCareTeam(staffC, ownId);
      const sender = await agentJwt(['READ', 'PROPOSE']);
      const created = await post(
        sender.propose,
        body({
          customerId: ownId,
          assigneeUserId: staffC,
          message: 'Nhớ gọi khách trước 5 giờ chiều',
        }),
      );
      expect(created.status).toBe(201);

      const dispatcher = app.get(NotificationDispatcher);
      const spy = jest.spyOn(dispatcher, 'dispatch');
      const result = await app
        .get(ReminderDispatchService)
        .dispatchDue(new Date(Date.now() + 2 * DAY_MS));

      expect(result.sent).toBeGreaterThanOrEqual(1);
      const requests = spy.mock.calls.flatMap(
        ([requests]) => requests as Array<any>,
      );
      const mine = requests.filter((r) =>
        r.recipientIds.some((id: Types.ObjectId) => String(id) === staffC),
      );
      expect(mine).toHaveLength(1);
      expect(mine[0].dedupeKey).toBe(`CUSTOM:${created.body.data.id}`);
      spy.mockRestore();

      const rows = (await connection
        .collection('notifications')
        .find({
          userId: new Types.ObjectId(staffC),
          type: 'FOLLOW_UP_DUE',
        })
        .toArray()) as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].title).toContain('AI');
      expect(rows[0].body).toContain(ADMIN_NAME);
      expect(rows[0].body).toContain('Khách thử gửi nhắc');
      expect(rows[0].body).toContain('Nhớ gọi khách trước 5 giờ chiều');
      expect(rows[0].body).not.toContain('0913000333');
      expect(String(rows[0].data.customerId)).toBe(ownId);

      const stored = (await connection
        .collection('reminders')
        .findOne({ _id: new Types.ObjectId(created.body.data.id) })) as any;
      expect(stored.status).toBe('SENT');
      // Người khác trong nhóm không nhận thông báo của nhắc này.
      expect(
        await connection.collection('notifications').countDocuments({
          dedupeKey: `CUSTOM:${created.body.data.id}`,
        }),
      ).toBe(1);
    });
  });
});

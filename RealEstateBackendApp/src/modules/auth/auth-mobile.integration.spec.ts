/**
 * INTEGRATION — Auth cho app di động (M9.1 / D6, B1-B5): `X-Client-Type: mobile` => refresh token trong body.
 *
 * Dùng AuthModule + UsersModule THẬT (guard toàn cục, ThrottlerGuard, ValidationPipe whitelist/forbidNonWhitelisted,
 * GlobalExceptionFilter) trên MongoDB Replica Set thật (in-memory) để chứng minh những điều unit test mock không chứng minh được:
 * - Web (không header / header khác) KHÔNG BAO GIỜ nhận refreshToken trong body; vẫn chỉ cookie httpOnly.
 * - Mobile: login/refresh/logout qua body, KHÔNG có header Set-Cookie nào.
 * - Reuse detection vẫn thu hồi cả họ (web: ngay lập tức; mobile: khi quá ân hạn).
 * - Ân hạn xoay token (B5): chỉ mobile, chỉ trong cửa sổ, chỉ khi phiên còn sống; bất biến ≤ 1 token sống/phiên.
 * - Thiếu/sai token => 401 đúng thông điệp hiện có; throttle login vẫn hoạt động; đổi mật khẩu thu hồi phiên thật.
 *
 * @fastify/cookie không chạy được dưới Jest CJS nên giả lập: `reply.setCookie` ghi header `Set-Cookie` thật,
 * hook onRequest parse header `Cookie` thành `req.cookies` — để assert "có/không Set-Cookie" như trên wire.
 */
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { createHash } from 'crypto';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection } from 'mongoose';
import { createMemoryReplSet } from '../../shared/database/memory-replset.util';
import { GlobalExceptionFilter } from '../../common/filters/global-exception.filter';
import { FeatureFlagModule } from '../../shared/feature-flags/feature-flag.module';
import { AuthModule } from './auth.module';
import { AuthService } from './auth.service';
import { UsersModule } from '../users/users.module';

jest.setTimeout(240_000);

const PASSWORD = 'Start@123456';
const NEW_PASSWORD = 'Changed@987654';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MOBILE = { 'x-client-type': 'mobile' };

interface Res {
  status: number;
  body: any;
  setCookie: string | string[] | undefined;
}

describe('Auth mobile D6 / B1-B5 (AuthModule + UsersModule thật)', () => {
  let replSet: MongoMemoryReplSet;
  let app: NestFastifyApplication;
  let connection: Connection;

  const hashOf = (raw: string) =>
    createHash('sha256').update(raw).digest('hex');

  const post = async (
    url: string,
    opts: {
      headers?: Record<string, string>;
      body?: unknown;
      bearer?: string;
      cookie?: string;
      ip?: string;
    } = {},
  ): Promise<Res> => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
    if (opts.cookie) headers.cookie = `refreshToken=${opts.cookie}`;
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      headers,
      payload: opts.body as never,
      remoteAddress: opts.ip,
    });
    return {
      status: res.statusCode,
      body: res.body ? JSON.parse(res.body) : undefined,
      setCookie: res.headers['set-cookie'],
    };
  };

  const cookieValue = (setCookie: Res['setCookie']): string => {
    const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    return /refreshToken=([^;]*)/.exec(first ?? '')?.[1] ?? '';
  };

  const loginMobile = (email: string, password = PASSWORD) =>
    post('/auth/login', { headers: MOBILE, body: { email, password } });
  const loginWeb = (email: string, headers?: Record<string, string>) =>
    post('/auth/login', { headers, body: { email, password: PASSWORD } });
  const refreshMobile = (refreshToken?: unknown) =>
    post('/auth/refresh', {
      headers: MOBILE,
      body: refreshToken === undefined ? undefined : { refreshToken },
    });

  const insertUser = async (email: string, role: string) => {
    const { insertedId } = await connection.collection('users').insertOne({
      email,
      password: await argon2.hash(PASSWORD),
      displayName: `User ${email}`,
      role,
      status: 'ACTIVE',
      teamId: null,
      deletedAt: null,
      lastLoginAt: null,
    });
    return insertedId.toHexString();
  };

  const tokenDoc = (raw: string) =>
    connection
      .collection('refreshtokens')
      .findOne({ tokenHash: hashOf(raw) }) as Promise<any>;
  const liveTokensOfFamily = async (raw: string) => {
    const doc = await tokenDoc(raw);
    return connection
      .collection('refreshtokens')
      .countDocuments({ familyId: doc.familyId, isRevoked: false });
  };
  /** Lùi thời điểm xoay của token để mô phỏng "đã quá ân hạn" mà không phải ngủ 30 giây. */
  const ageRotation = (raw: string, ms: number) =>
    connection
      .collection('refreshtokens')
      .updateOne(
        { tokenHash: hashOf(raw) },
        { $set: { rotatedAt: new Date(Date.now() - ms) } },
      );

  beforeAll(async () => {
    process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
    replSet = await createMemoryReplSet();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ JWT_SECRET: 'qa-auth-mobile-secret' })],
        }),
        MongooseModule.forRoot(replSet.getUri()),
        FeatureFlagModule,
        AuthModule,
        UsersModule,
      ],
    })
      // Throttle mặc định 100/phút/route sẽ chặn cả bộ test dày request; nới nó, còn @Throttle của login
      // (giới hạn đọc từ env lúc request) vẫn giữ nguyên để kiểm tra 429 thật.
      .overrideProvider('THROTTLER:MODULE_OPTIONS')
      .useValue([{ ttl: 60_000, limit: 100_000 }])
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
    fastify.decorateReply(
      'setCookie',
      function (this: any, name: string, value: string) {
        const previous = this.getHeader('set-cookie');
        const next = [
          ...(Array.isArray(previous) ? previous : previous ? [previous] : []),
          `${name}=${value}; HttpOnly; Path=/api/v1/auth`,
        ];
        this.header('set-cookie', next);
        return this;
      },
    );
    fastify.decorateReply('clearCookie', function (this: any, name: string) {
      this.header('set-cookie', `${name}=; Max-Age=0; Path=/api/v1/auth`);
      return this;
    });
    fastify.decorateRequest('cookies', null);
    fastify.addHook('onRequest', (req, _reply, done) => {
      const cookies: Record<string, string> = {};
      for (const part of String(req.headers.cookie ?? '').split(';')) {
        const [key, ...rest] = part.trim().split('=');
        if (key) cookies[key] = rest.join('=');
      }
      req.cookies = cookies;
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
  });

  afterAll(async () => {
    delete process.env.AUTH_LOGIN_THROTTLE_LIMIT;
    await app?.close();
    await replSet?.stop();
  });

  describe('Swagger', () => {
    it('tài liệu mô tả header X-Client-Type, body refresh và response mobile cho /auth/*', () => {
      const doc = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().setTitle('t').build(),
      );
      const paths: Record<string, any> = doc.paths;
      const headerOf = (route: string) =>
        (paths[route].post.parameters as Array<{ name: string; in: string }>)
          .filter((param) => param.in === 'header')
          .map((param) => param.name);

      for (const route of [
        '/api/v1/auth/login',
        '/api/v1/auth/refresh',
        '/api/v1/auth/logout',
      ]) {
        expect(headerOf(route)).toContain('X-Client-Type');
      }
      const refreshBody =
        paths['/api/v1/auth/refresh'].post.requestBody.content[
          'application/json'
        ].schema;
      expect(JSON.stringify(refreshBody)).toContain('RefreshTokenBodyDto');
      expect(
        JSON.stringify(paths['/api/v1/auth/login'].post.responses['201']),
      ).toContain('MobileAuthResponseDto');
      expect(
        JSON.stringify(paths['/api/v1/auth/refresh'].post.responses['201']),
      ).toContain('MobileRefreshResponseDto');
    });
  });

  describe('throttle login vẫn hoạt động với mobile', () => {
    it('vượt giới hạn => 429 (header mobile không né được throttle)', async () => {
      await insertUser('throttle@qa.test', 'EDITOR');
      process.env.AUTH_LOGIN_THROTTLE_LIMIT = '3';
      try {
        const statuses: number[] = [];
        for (let i = 0; i < 4; i += 1) {
          // IP riêng để bộ đếm/khoá của test này không ảnh hưởng các test khác.
          const res = await post('/auth/login', {
            headers: MOBILE,
            body: { email: 'throttle@qa.test', password: PASSWORD },
            ip: '10.9.9.9',
          });
          statuses.push(res.status);
        }
        expect(statuses).toEqual([201, 201, 201, 429]);
      } finally {
        process.env.AUTH_LOGIN_THROTTLE_LIMIT = '10000';
      }
    });
  });

  describe('B1 — login', () => {
    beforeAll(async () => {
      await insertUser('login@qa.test', 'EDITOR');
    });

    it('mobile: refreshToken (UUID) trong body, KHÔNG có Set-Cookie, access token dùng được', async () => {
      const res = await loginMobile('login@qa.test');

      expect(res.status).toBe(201);
      expect(res.body.refreshToken).toMatch(UUID_PATTERN);
      expect(res.setCookie).toBeUndefined();
      expect(res.body.user).toEqual(
        expect.objectContaining({ email: 'login@qa.test' }),
      );
      expect(JSON.stringify(res.body)).not.toMatch(/password|argon2/i);

      const me = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { authorization: `Bearer ${res.body.accessToken}` },
      });
      expect(me.statusCode).toBe(200);
    });

    it('mobile: refresh token trong body là token thật, chỉ lưu dạng hash trong DB', async () => {
      const res = await loginMobile('login@qa.test');
      const doc = await tokenDoc(res.body.refreshToken);

      expect(doc).toEqual(
        expect.objectContaining({
          isRevoked: false,
          tokenHash: expect.any(String),
        }),
      );
      expect(doc.tokenHash).not.toBe(res.body.refreshToken);
    });

    it.each([
      ['không có header', undefined],
      ['header web', { 'x-client-type': 'web' }],
      ['header rác', { 'x-client-type': 'mobile-app' }],
      ['header lặp', { 'x-client-type': 'mobile, web' }],
      ['header rỗng', { 'x-client-type': '' }],
    ])(
      'WEB (%s): refreshToken CHỈ trong cookie httpOnly, KHÔNG BAO GIỜ trong body',
      async (_label, headers) => {
        const res = await loginWeb('login@qa.test', headers);

        expect(res.status).toBe(201);
        const cookieToken = cookieValue(res.setCookie);
        expect(cookieToken).toMatch(UUID_PATTERN);
        expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'user']);
        expect(JSON.stringify(res.body)).not.toContain(cookieToken);
        expect(JSON.stringify(res.body)).not.toMatch(/refreshToken/i);
      },
    );

    it('sai mật khẩu / user lạ với header mobile => 401 như web, không rò token', async () => {
      const wrong = await loginMobile('login@qa.test', 'Wrong@123456');
      const ghost = await loginMobile('ghost@qa.test');

      for (const res of [wrong, ghost]) {
        expect(res.status).toBe(401);
        expect(res.body.message).toBe('Invalid email or password');
        expect(res.setCookie).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toMatch(/refreshToken/);
      }
    });
  });

  describe('B2 — refresh', () => {
    beforeAll(async () => {
      await insertUser('refresh@qa.test', 'EDITOR');
    });

    it('mobile: xoay token qua body, trả cặp token mới, KHÔNG Set-Cookie, token mới dùng tiếp được', async () => {
      const login = await loginMobile('refresh@qa.test');
      const first = await refreshMobile(login.body.refreshToken);

      expect(first.status).toBe(201);
      expect(first.setCookie).toBeUndefined();
      expect(first.body.accessToken).toEqual(expect.any(String));
      expect(first.body.refreshToken).toMatch(UUID_PATTERN);
      expect(first.body.refreshToken).not.toBe(login.body.refreshToken);

      const second = await refreshMobile(first.body.refreshToken);
      expect(second.status).toBe(201);
      expect(second.body.refreshToken).not.toBe(first.body.refreshToken);
      // Cùng một họ (phiên) xuyên suốt chuỗi xoay.
      expect((await tokenDoc(second.body.refreshToken)).familyId).toBe(
        (await tokenDoc(login.body.refreshToken)).familyId,
      );
    });

    it('mobile thiếu token (không body / body {} / chuỗi rỗng / null) => 401 "Invalid or expired refresh token"', async () => {
      for (const token of [undefined, null, '']) {
        const res = await refreshMobile(token);
        expect(res.status).toBe(401);
        expect(res.body.message).toBe('Invalid or expired refresh token');
        expect(res.body.statusCode).toBe(401);
      }
      const emptyObject = await post('/auth/refresh', {
        headers: MOBILE,
        body: {},
      });
      expect(emptyObject.status).toBe(401);
      expect(emptyObject.body.message).toBe('Invalid or expired refresh token');
    });

    it('mobile token sai/không tồn tại => 401 cùng thông điệp, không Set-Cookie', async () => {
      const res = await refreshMobile('00000000-0000-4000-8000-000000000000');
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid or expired refresh token');
      expect(res.setCookie).toBeUndefined();
    });

    it('mobile token sai kiểu / quá dài => 400 (DTO), trường lạ => 400', async () => {
      expect((await refreshMobile(12345)).status).toBe(400);
      expect((await refreshMobile('x'.repeat(200))).status).toBe(400);
      const extra = await post('/auth/refresh', {
        headers: MOBILE,
        body: { refreshToken: 'a', role: 'ADMIN' },
      });
      expect(extra.status).toBe(400);
    });

    it('mobile CHỈ đọc body: có cookie hợp lệ mà body thiếu => 401', async () => {
      const web = await loginWeb('refresh@qa.test');
      const res = await post('/auth/refresh', {
        headers: MOBILE,
        cookie: cookieValue(web.setCookie),
      });
      expect(res.status).toBe(401);
    });

    it('WEB: xoay qua cookie, body chỉ có accessToken, Set-Cookie token mới', async () => {
      const web = await loginWeb('refresh@qa.test');
      const oldCookie = cookieValue(web.setCookie);

      const res = await post('/auth/refresh', { cookie: oldCookie });

      expect(res.status).toBe(201);
      expect(Object.keys(res.body)).toEqual(['accessToken']);
      const newCookie = cookieValue(res.setCookie);
      expect(newCookie).toMatch(UUID_PATTERN);
      expect(newCookie).not.toBe(oldCookie);
      expect(JSON.stringify(res.body)).not.toContain(newCookie);
    });

    it('WEB không body (axios không gửi body) và body {} đều hoạt động như cũ', async () => {
      const web = await loginWeb('refresh@qa.test');
      const noBody = await post('/auth/refresh', {
        cookie: cookieValue(web.setCookie),
      });
      expect(noBody.status).toBe(201);

      const emptyBody = await post('/auth/refresh', {
        cookie: cookieValue(noBody.setCookie),
        body: {},
      });
      expect(emptyBody.status).toBe(201);
    });

    it('WEB: token chỉ nằm trong body (không cookie) => 401; thiếu cookie => 401', async () => {
      const mobile = await loginMobile('refresh@qa.test');
      const viaBody = await post('/auth/refresh', {
        body: { refreshToken: mobile.body.refreshToken },
      });
      expect(viaBody.status).toBe(401);
      expect(viaBody.body.message).toBe('Invalid or expired refresh token');
      expect((await post('/auth/refresh')).status).toBe(401);
      // Token mobile không bị tiêu hao bởi nỗ lực của web.
      expect((await refreshMobile(mobile.body.refreshToken)).status).toBe(201);
    });

    it('WEB header rác + token trong body => vẫn coi là web, không nhận token trong body', async () => {
      const web = await loginWeb('refresh@qa.test');
      const res = await post('/auth/refresh', {
        headers: { 'x-client-type': 'Mobile-Web' },
        cookie: cookieValue(web.setCookie),
      });
      expect(res.status).toBe(201);
      expect(Object.keys(res.body)).toEqual(['accessToken']);
      expect(cookieValue(res.setCookie)).toMatch(UUID_PATTERN);
    });
  });

  describe('reuse detection vẫn thu hồi cả họ', () => {
    beforeAll(async () => {
      await insertUser('reuse@qa.test', 'EDITOR');
    });

    it('WEB: dùng lại cookie cũ NGAY SAU KHI xoay => 401 reuse + thu hồi cả họ (không ân hạn cho web)', async () => {
      const web = await loginWeb('reuse@qa.test');
      const oldCookie = cookieValue(web.setCookie);
      const rotated = await post('/auth/refresh', { cookie: oldCookie });
      const newCookie = cookieValue(rotated.setCookie);

      const replay = await post('/auth/refresh', { cookie: oldCookie });
      expect(replay.status).toBe(401);
      expect(replay.body.message).toBe('Refresh token reuse detected');

      const afterwards = await post('/auth/refresh', { cookie: newCookie });
      expect(afterwards.status).toBe(401);
      expect(await liveTokensOfFamily(newCookie)).toBe(0);
    });

    it('MOBILE: token cũ dùng lại QUÁ ân hạn => 401 reuse + thu hồi cả họ (kể cả token mới nhất)', async () => {
      const login = await loginMobile('reuse@qa.test');
      const oldToken = login.body.refreshToken;
      const rotated = await refreshMobile(oldToken);
      const latest = rotated.body.refreshToken;
      await ageRotation(oldToken, 31_000);

      const replay = await refreshMobile(oldToken);
      expect(replay.status).toBe(401);
      expect(replay.body.message).toBe('Refresh token reuse detected');
      expect(replay.setCookie).toBeUndefined();

      const afterwards = await refreshMobile(latest);
      expect(afterwards.status).toBe(401);
      expect(await liveTokensOfFamily(latest)).toBe(0);
    });
  });

  describe('B5 — ân hạn xoay token (chỉ mobile)', () => {
    beforeAll(async () => {
      await insertUser('grace@qa.test', 'EDITOR');
    });

    it('mất phản hồi: thử lại token cũ trong ân hạn => 201 + token MỚI, phiên còn sống, đúng 1 token sống', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      const lostResponse = await refreshMobile(tokenA); // phản hồi này "bị mất" (token B)
      expect(lostResponse.status).toBe(201);

      const retry = await refreshMobile(tokenA);

      expect(retry.status).toBe(201);
      expect(retry.setCookie).toBeUndefined();
      const tokenC = retry.body.refreshToken;
      expect(tokenC).toMatch(UUID_PATTERN);
      expect(tokenC).not.toBe(tokenA);
      expect(tokenC).not.toBe(lostResponse.body.refreshToken);
      expect(await liveTokensOfFamily(tokenC)).toBe(1);

      // Token mới tiếp tục xoay bình thường.
      const next = await refreshMobile(tokenC);
      expect(next.status).toBe(201);
    });

    it('token B bị "mất" bị thu hồi khi A được ân hạn; nếu B xuất hiện lại trong ân hạn của nó thì vẫn được, nhưng vẫn ≤ 1 token sống', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      const tokenB = (await refreshMobile(tokenA)).body.refreshToken;
      const tokenC = (await refreshMobile(tokenA)).body.refreshToken;

      expect((await tokenDoc(tokenB)).isRevoked).toBe(true);
      const viaB = await refreshMobile(tokenB);
      expect(viaB.status).toBe(201);
      expect(await liveTokensOfFamily(tokenC)).toBe(1);
      expect((await tokenDoc(tokenC)).isRevoked).toBe(true);
    });

    it('vẫn phát hiện tái dùng sau ân hạn: A ân hạn xong, hết cửa sổ mới dùng lại => thu hồi cả họ', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      await refreshMobile(tokenA);
      const tokenC = (await refreshMobile(tokenA)).body.refreshToken;
      await ageRotation(tokenA, 31_000);

      const replay = await refreshMobile(tokenA);

      expect(replay.status).toBe(401);
      expect(replay.body.message).toBe('Refresh token reuse detected');
      expect((await refreshMobile(tokenC)).status).toBe(401);
    });

    it('M-2: hai lần thử lại SONG SONG cùng token cũ trong ân hạn đều 201, phiên sống và ĐÚNG 1 token sống (lặp 25 lần)', async () => {
      for (let i = 0; i < 25; i += 1) {
        const login = await loginMobile('grace@qa.test');
        const tokenA = login.body.refreshToken;
        await refreshMobile(tokenA);

        const [r1, r2] = await Promise.all([
          refreshMobile(tokenA),
          refreshMobile(tokenA),
        ]);

        expect([r1.status, r2.status]).toEqual([201, 201]);
        const returned = [
          r1.body.refreshToken as string,
          r2.body.refreshToken as string,
        ];
        expect(new Set(returned).size).toBe(2);
        expect(await liveTokensOfFamily(returned[0])).toBe(1);
        // Token sống duy nhất là một trong hai token vừa trả; nó xoay tiếp bình thường.
        const liveOnes: string[] = [];
        for (const token of returned) {
          if (!(await tokenDoc(token)).isRevoked) liveOnes.push(token);
        }
        expect(liveOnes).toHaveLength(1);
        expect((await refreshMobile(liveOnes[0])).status).toBe(201);
      }
    });

    it('M-1: hai refresh SONG SONG cùng token CÒN SỐNG (nhiều request cùng gặp 401) đều 201, phiên KHÔNG bị thu hồi, đúng 1 token sống (lặp 25 lần)', async () => {
      for (let i = 0; i < 25; i += 1) {
        const login = await loginMobile('grace@qa.test');
        const tokenA = login.body.refreshToken;

        const [r1, r2] = await Promise.all([
          refreshMobile(tokenA),
          refreshMobile(tokenA),
        ]);

        expect([r1.status, r2.status]).toEqual([201, 201]);
        const returned = [
          r1.body.refreshToken as string,
          r2.body.refreshToken as string,
        ];
        expect(await liveTokensOfFamily(returned[0])).toBe(1);
        const liveOnes: string[] = [];
        for (const token of returned) {
          if (!(await tokenDoc(token)).isRevoked) liveOnes.push(token);
        }
        expect(liveOnes).toHaveLength(1);
        expect((await refreshMobile(liveOnes[0])).status).toBe(201);
      }
    });

    it('M-1: ba refresh song song cùng token còn sống → phiên vẫn sống, đúng 1 token sống', async () => {
      for (let i = 0; i < 10; i += 1) {
        const login = await loginMobile('grace@qa.test');
        const tokenA = login.body.refreshToken;

        const results = await Promise.all([
          refreshMobile(tokenA),
          refreshMobile(tokenA),
          refreshMobile(tokenA),
        ]);

        expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
        expect(await liveTokensOfFamily(results[0].body.refreshToken)).toBe(1);
      }
    });

    it('M-1: WEB hai refresh song song cùng cookie → vẫn thu hồi cả họ (web không có ân hạn)', async () => {
      const web = await loginWeb('grace@qa.test');
      const cookie = cookieValue(web.setCookie);

      const [r1, r2] = await Promise.all([
        post('/auth/refresh', { cookie }),
        post('/auth/refresh', { cookie }),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([201, 401]);
      const winnerCookie = cookieValue((r1.status === 201 ? r1 : r2).setCookie);
      expect(await liveTokensOfFamily(winnerCookie)).toBe(0);
    });

    it('KNOWN LIMITATION (B5): kẻ giữ token cũ và client thật luân phiên refresh, mỗi bước trong ân hạn → không bị phát hiện; hễ một bên trễ quá ân hạn → thu hồi cả họ', async () => {
      const login = await loginMobile('grace@qa.test');
      const stolen = login.body.refreshToken;
      let legit = (await refreshMobile(stolen)).body.refreshToken;
      let thief = stolen;
      const statuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const t = await refreshMobile(thief);
        const l = await refreshMobile(legit);
        statuses.push(t.status, l.status);
        // Token của bên kia vừa bị thu hồi (còn trong ân hạn): lưu lại để dùng ở vòng sau.
        const staleLegit = legit;
        thief = t.body.refreshToken;
        legit = l.body.refreshToken;
        if (i === 2) {
          // Client thật trễ quá ân hạn với token cũ của nó → bị phát hiện, cả họ bị thu hồi.
          await ageRotation(staleLegit, 31_000);
          expect((await refreshMobile(staleLegit)).status).toBe(401);
          expect((await refreshMobile(thief)).status).toBe(401);
          expect((await refreshMobile(legit)).status).toBe(401);
        }
      }
      // Giới hạn đã biết: toàn bộ luân phiên trong ân hạn đều thành công (không phát hiện).
      expect(statuses).toEqual([201, 201, 201, 201, 201, 201]);
    });

    it('lỗi DB giữa create và CAS → 500 nhưng KHÔNG để token mồ côi: vẫn đúng 1 token sống và token cũ còn dùng được', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      const model = connection.model('RefreshToken');
      const spy = jest
        .spyOn(model, 'findOneAndUpdate')
        .mockImplementationOnce((() => {
          throw new Error('mongo hiccup');
        }) as never);
      try {
        const failed = await refreshMobile(tokenA);
        expect(failed.status).toBe(500);
      } finally {
        spy.mockRestore();
      }

      expect(await liveTokensOfFamily(tokenA)).toBe(1);
      expect((await tokenDoc(tokenA)).isRevoked).toBe(false);
      expect((await refreshMobile(tokenA)).status).toBe(201);
    });

    it('WEB không được ân hạn: xoay rồi dùng lại ngay => 401 reuse (ân hạn không rò sang web)', async () => {
      const web = await loginWeb('grace@qa.test');
      const oldCookie = cookieValue(web.setCookie);
      await post('/auth/refresh', { cookie: oldCookie });

      const replay = await post('/auth/refresh', { cookie: oldCookie });
      expect(replay.status).toBe(401);
      expect(replay.body.message).toBe('Refresh token reuse detected');
    });

    it('token mobile bị xoay rồi gửi qua WEB (cookie) => không được ân hạn', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      await refreshMobile(tokenA);

      const viaWeb = await post('/auth/refresh', { cookie: tokenA });
      expect(viaWeb.status).toBe(401);
      expect(viaWeb.body.message).toBe('Refresh token reuse detected');
    });

    it('sau LOGOUT: token cũ vừa xoay KHÔNG được ân hạn (phiên đã kết thúc)', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      const access = login.body.accessToken;
      const tokenB = (await refreshMobile(tokenA)).body.refreshToken;

      const out = await post('/auth/logout', {
        headers: MOBILE,
        bearer: access,
        body: { refreshToken: tokenB },
      });
      expect(out.status).toBe(201);

      const retryA = await refreshMobile(tokenA);
      expect(retryA.status).toBe(401);
      expect((await refreshMobile(tokenB)).status).toBe(401);
    });

    it('LOGOUT bằng token cũ vừa xoay (mất phản hồi) vẫn kết thúc cả phiên, token mới cũng chết', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      const tokenB = (await refreshMobile(tokenA)).body.refreshToken;

      await post('/auth/logout', {
        headers: MOBILE,
        bearer: login.body.accessToken,
        body: { refreshToken: tokenA },
      });

      expect((await refreshMobile(tokenB)).status).toBe(401);
    });

    it('sau khi Admin đặt lại mật khẩu (thu hồi phiên thật): token vừa xoay không được ân hạn', async () => {
      await insertUser('admin-grace@qa.test', 'ADMIN');
      const targetId = await insertUser('victim@qa.test', 'EDITOR');
      const admin = await loginWeb('admin-grace@qa.test');
      const login = await loginMobile('victim@qa.test');
      const tokenA = login.body.refreshToken;
      const tokenB = (await refreshMobile(tokenA)).body.refreshToken;

      const reset = await app.inject({
        method: 'PATCH',
        url: `/api/v1/users/${targetId}/password`,
        headers: { authorization: `Bearer ${admin.body.accessToken}` },
        payload: { newPassword: NEW_PASSWORD },
      });
      expect(reset.statusCode).toBe(200);

      const retryA = await refreshMobile(tokenA);
      expect(retryA.status).toBe(401);
      expect((await refreshMobile(tokenB)).status).toBe(401);
      // Đăng nhập lại bằng mật khẩu mới vẫn chạy (không hỏng luồng).
      const relog = await post('/auth/login', {
        headers: MOBILE,
        body: { email: 'victim@qa.test', password: NEW_PASSWORD },
      });
      expect(relog.status).toBe(201);
    });

    it('bản ghi token cũ trước khi có field rotatedAt (rotatedAt=null) => không ân hạn (tương thích ngược)', async () => {
      const login = await loginMobile('grace@qa.test');
      const tokenA = login.body.refreshToken;
      await refreshMobile(tokenA);
      await connection
        .collection('refreshtokens')
        .updateOne(
          { tokenHash: hashOf(tokenA) },
          { $unset: { rotatedAt: '' } },
        );

      const retry = await refreshMobile(tokenA);
      expect(retry.status).toBe(401);
      expect(retry.body.message).toBe('Refresh token reuse detected');
    });
  });

  describe('B3 — logout', () => {
    beforeAll(async () => {
      await insertUser('logout@qa.test', 'EDITOR');
    });

    it('mobile: thu hồi token trong body, KHÔNG Set-Cookie (kể cả lệnh xoá cookie), refresh sau đó => 401', async () => {
      const login = await loginMobile('logout@qa.test');

      const out = await post('/auth/logout', {
        headers: MOBILE,
        bearer: login.body.accessToken,
        body: { refreshToken: login.body.refreshToken },
      });

      expect(out.status).toBe(201);
      expect(out.body).toEqual({ message: 'Logged out successfully' });
      expect(out.setCookie).toBeUndefined();
      expect((await tokenDoc(login.body.refreshToken)).isRevoked).toBe(true);
      const after = await refreshMobile(login.body.refreshToken);
      expect(after.status).toBe(401);
    });

    it('mobile: thiếu token trong body vẫn 201 (idempotent) và không thu hồi gì', async () => {
      const login = await loginMobile('logout@qa.test');

      const out = await post('/auth/logout', {
        headers: MOBILE,
        bearer: login.body.accessToken,
      });

      expect(out.status).toBe(201);
      expect((await refreshMobile(login.body.refreshToken)).status).toBe(201);
    });

    it('mobile: token lạ trong body => 201 idempotent', async () => {
      const login = await loginMobile('logout@qa.test');
      const out = await post('/auth/logout', {
        headers: MOBILE,
        bearer: login.body.accessToken,
        body: { refreshToken: '00000000-0000-4000-8000-000000000000' },
      });
      expect(out.status).toBe(201);
    });

    it('m-3: logout bằng token của NGƯỜI KHÁC → 201 (không lộ token có tồn tại hay không) nhưng KHÔNG thu hồi phiên của họ', async () => {
      const attacker = await loginMobile('logout@qa.test');
      await insertUser('logout-victim@qa.test', 'EDITOR');
      const victim = await loginMobile('logout-victim@qa.test');

      const out = await post('/auth/logout', {
        headers: MOBILE,
        bearer: attacker.body.accessToken,
        body: { refreshToken: victim.body.refreshToken },
      });
      const ghost = await post('/auth/logout', {
        headers: MOBILE,
        bearer: attacker.body.accessToken,
        body: { refreshToken: '00000000-0000-4000-8000-000000000000' },
      });

      expect(out.status).toBe(201);
      expect(out.body).toEqual(ghost.body);
      expect((await tokenDoc(victim.body.refreshToken)).isRevoked).toBe(false);
      expect((await refreshMobile(victim.body.refreshToken)).status).toBe(201);
    });

    it('không có access token => 401 (route vẫn yêu cầu đăng nhập), token mobile không bị thu hồi', async () => {
      const login = await loginMobile('logout@qa.test');
      const out = await post('/auth/logout', {
        headers: MOBILE,
        body: { refreshToken: login.body.refreshToken },
      });
      expect(out.status).toBe(401);
      expect((await tokenDoc(login.body.refreshToken)).isRevoked).toBe(false);
    });

    it('WEB: đọc cookie, thu hồi, phát lệnh xoá cookie như cũ; token trong body bị bỏ qua', async () => {
      const web = await loginWeb('logout@qa.test');
      const cookie = cookieValue(web.setCookie);
      const bystander = await loginMobile('logout@qa.test');

      const out = await post('/auth/logout', {
        bearer: web.body.accessToken,
        cookie,
        body: { refreshToken: bystander.body.refreshToken },
      });

      expect(out.status).toBe(201);
      expect(String(out.setCookie)).toContain('Max-Age=0');
      expect((await tokenDoc(cookie)).isRevoked).toBe(true);
      // Web không thể thu hồi token mobile bằng cách đưa vào body.
      expect((await tokenDoc(bystander.body.refreshToken)).isRevoked).toBe(
        false,
      );
    });
  });
  describe('QA vòng 2 — thu hồi phiên xen kẽ đúng lúc cấp token (deterministic, không hồi sinh phiên)', () => {
    beforeAll(async () => {
      await insertUser('interleave@qa.test', 'EDITOR');
    });

    /**
     * Chèn một lệnh thu hồi (logout = theo familyId, đổi mật khẩu/email = theo userId) ngay TRƯỚC hoặc ngay SAU
     * lần `refreshTokenModel.create` đầu tiên của lượt refresh — mô phỏng request khác xen vào giữa.
     * Kỳ vọng: không còn token sống nào sau đó (nếu thứ tự create/CAS bị đảo, token mới lọt ra sau lệnh thu hồi).
     */
    it.each([
      ['beforeCreate', 'normal', 'family'],
      ['beforeCreate', 'normal', 'allUser'],
      ['afterCreate', 'normal', 'family'],
      ['afterCreate', 'normal', 'allUser'],
      ['beforeCreate', 'grace', 'family'],
      ['beforeCreate', 'grace', 'allUser'],
      ['afterCreate', 'grace', 'family'],
      ['afterCreate', 'grace', 'allUser'],
    ])(
      'thu hồi %s trong nhánh %s bằng %s => 401 và 0 token sống',
      async (where, flow, revoker) => {
        const login = await loginMobile('interleave@qa.test');
        const tokenA = login.body.refreshToken as string;
        if (flow === 'grace') await refreshMobile(tokenA);
        const doc = await tokenDoc(tokenA);
        const tokens = connection.collection('refreshtokens');
        const revoke = () =>
          revoker === 'family'
            ? tokens.updateMany(
                { familyId: doc.familyId },
                { $set: { isRevoked: true } },
              )
            : tokens.updateMany(
                { userId: doc.userId, isRevoked: false },
                { $set: { isRevoked: true } },
              );
        // Model là private của service: lấy qua unknown để đổi `create` tạm thời (không dùng `as any` thừa).
        const { refreshTokenModel: model } = app.get<AuthService>(
          AuthService,
        ) as unknown as {
          refreshTokenModel: {
            create: (...args: unknown[]) => Promise<unknown>;
          };
        };
        const originalCreate = model.create.bind(model);
        let fired = false;
        model.create = async (...args: unknown[]) => {
          if (fired) return originalCreate(...args);
          fired = true;
          if (where === 'beforeCreate') await revoke();
          const created = await originalCreate(...args);
          if (where === 'afterCreate') await revoke();
          return created;
        };
        let res: Res;
        try {
          res = await refreshMobile(tokenA);
        } finally {
          model.create = originalCreate;
        }

        expect(fired).toBe(true);
        expect(res.status).toBe(401);
        expect(
          await tokens.countDocuments({
            familyId: doc.familyId,
            isRevoked: false,
          }),
        ).toBe(0);
      },
    );
  });
});

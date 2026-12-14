/**
 * INTEGRATION — CORS với Fastify thật, dựng giống main.ts (enableCors(buildCorsOptions(...))).
 * Khóa hành vi mà trình duyệt thấy: origin lạ không được cấp quyền, origin đúng được cấp kèm credentials.
 * Không cần Mongo/Redis. Chạy bằng `npm run test:integration`.
 */
import { Controller, Get, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { buildCorsOptions } from './cors.config';

const ALLOWED = 'https://admin.example.com';
const EVIL = 'https://evil.example.net';

@Controller('probe')
class ProbeController {
  @Get('ping')
  ping() {
    return { ok: true };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

async function createApp(frontendUrl: string | undefined) {
  const app = await NestFactory.create<NestFastifyApplication>(
    ProbeModule,
    new FastifyAdapter(),
    { logger: false },
  );
  const config = {
    get: (key: string) => (key === 'FRONTEND_URL' ? frontendUrl : undefined),
  } as unknown as ConfigService;
  app.enableCors(buildCorsOptions(config));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe('CORS với Fastify thật', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(ALLOWED);
  });
  afterAll(async () => {
    await app.close();
  });

  it('origin đúng: được cấp origin và credentials', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/probe/ping',
      headers: { origin: ALLOWED },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('origin lạ: không được cấp access-control-allow-origin', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/probe/ping',
      headers: { origin: EVIL },
    });
    expect(res.headers['access-control-allow-origin']).not.toBe(EVIL);
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('preflight origin đúng: trả method được phép và credentials', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/probe/ping',
      headers: {
        origin: ALLOWED,
        'access-control-request-method': 'PATCH',
      },
    });
    expect(res.statusCode).toBeLessThan(300);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(String(res.headers['access-control-allow-methods'])).toContain(
      'PATCH',
    );
  });

  it('preflight origin lạ: không bao giờ phản chiếu origin lạ', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/probe/ping',
      headers: {
        origin: EVIL,
        'access-control-request-method': 'DELETE',
      },
    });
    expect(res.headers['access-control-allow-origin']).not.toBe(EVIL);
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
  });

  it('thiếu FRONTEND_URL: chỉ origin dev mặc định được cấp, origin lạ thì không', async () => {
    const devApp = await createApp(undefined);
    try {
      const ok = await devApp.inject({
        method: 'GET',
        url: '/probe/ping',
        headers: { origin: 'http://localhost:5173' },
      });
      expect(ok.headers['access-control-allow-origin']).toBe(
        'http://localhost:5173',
      );
      const bad = await devApp.inject({
        method: 'GET',
        url: '/probe/ping',
        headers: { origin: EVIL },
      });
      expect(bad.headers['access-control-allow-origin']).not.toBe(EVIL);
    } finally {
      await devApp.close();
    }
  });
});

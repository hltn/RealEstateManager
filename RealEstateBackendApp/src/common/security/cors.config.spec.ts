import { ConfigService } from '@nestjs/config';
import { buildCorsOptions, DEFAULT_CORS_ORIGIN } from './cors.config';

const configWith = (frontendUrl?: string) =>
  ({
    get: (key: string) => (key === 'FRONTEND_URL' ? frontendUrl : undefined),
  }) as unknown as ConfigService;

describe('buildCorsOptions', () => {
  it('origin là đúng FRONTEND_URL, một chuỗi duy nhất', () => {
    expect(
      buildCorsOptions(configWith('https://admin.example.com')).origin,
    ).toBe('https://admin.example.com');
  });

  it.each([[undefined], ['']])(
    'thiếu FRONTEND_URL (%p) thì dùng origin dev mặc định',
    (raw) => {
      expect(buildCorsOptions(configWith(raw)).origin).toBe(
        DEFAULT_CORS_ORIGIN,
      );
    },
  );

  it.each([['https://admin.example.com'], [undefined]])(
    'không bao giờ cho phép mọi origin (%p)',
    (raw) => {
      const { origin } = buildCorsOptions(configWith(raw));
      // `*`, `true` (phản chiếu mọi origin) hay RegExp/mảng đều làm rộng quyền khi credentials=true.
      expect(typeof origin).toBe('string');
      expect(origin).not.toBe('*');
    },
  );

  it('bật credentials cho httpOnly cookie', () => {
    expect(buildCorsOptions(configWith('https://a.com')).credentials).toBe(
      true,
    );
  });

  it('chỉ cho các method API dùng, không có TRACE/CONNECT', () => {
    expect(buildCorsOptions(configWith('https://a.com')).methods).toEqual([
      'GET',
      'HEAD',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ]);
  });
});

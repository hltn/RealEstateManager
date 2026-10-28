import { isMobileClient } from './auth-client-type.util';
import type { FastifyRequest } from 'fastify';

const req = (headers: Record<string, unknown>) =>
  ({ headers }) as unknown as FastifyRequest;

describe('isMobileClient', () => {
  it.each(['mobile', 'MOBILE', ' Mobile  '])('"%s" => mobile', (value) => {
    expect(isMobileClient(req({ 'x-client-type': value }))).toBe(true);
  });

  it.each([
    ['web', 'web'],
    ['rỗng', ''],
    ['mobile-app', 'mobile-app'],
    ['bị nối khi header lặp', 'mobile, web'],
    ['mảng', ['mobile']],
    ['số', 1],
    ['undefined', undefined],
  ])('%s => web', (_label, value) => {
    expect(isMobileClient(req({ 'x-client-type': value }))).toBe(false);
  });

  it('thiếu header / request không có headers => web', () => {
    expect(isMobileClient(req({}))).toBe(false);
    expect(isMobileClient({} as unknown as FastifyRequest)).toBe(false);
  });
});

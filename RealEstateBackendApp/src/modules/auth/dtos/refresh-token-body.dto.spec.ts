import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RefreshTokenBodyDto } from './refresh-token-body.dto';

const check = (payload: unknown) =>
  validate(plainToInstance(RefreshTokenBodyDto, payload), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

describe('RefreshTokenBodyDto', () => {
  it('có chuỗi token hợp lệ => qua', async () => {
    expect(await check({ refreshToken: 'a-uuid-token' })).toHaveLength(0);
  });

  it('body rỗng => qua (thiếu token do controller trả 401, không phải 400)', async () => {
    expect(await check({})).toHaveLength(0);
  });

  it('refreshToken không phải chuỗi => lỗi validate', async () => {
    expect(await check({ refreshToken: 123 })).not.toHaveLength(0);
    expect(await check({ refreshToken: { $ne: null } })).not.toHaveLength(0);
  });

  it('chuỗi quá dài (> 128) => lỗi validate', async () => {
    expect(await check({ refreshToken: 'x'.repeat(129) })).not.toHaveLength(0);
  });

  it('trường lạ => bị từ chối (forbidNonWhitelisted)', async () => {
    expect(await check({ refreshToken: 'ok', foo: 'bar' })).not.toHaveLength(0);
  });
});

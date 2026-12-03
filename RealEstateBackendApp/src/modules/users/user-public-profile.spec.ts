import { Types } from 'mongoose';
import { toUserPublicProfile } from './user-public-profile';
import type { UserDocument } from './schemas/user.schema';

const doc = (extra: Record<string, unknown> = {}) =>
  ({
    _id: new Types.ObjectId(),
    email: 'a@test.vn',
    displayName: 'An',
    role: 'STAFF',
    roles: ['STAFF'],
    status: 'ACTIVE',
    teamIds: [],
    ...extra,
  }) as unknown as UserDocument;

describe('toUserPublicProfile: isServiceAccount', () => {
  it('user dịch vụ của AI được đánh dấu để Admin App phân biệt với nhân viên thật', () => {
    expect(
      toUserPublicProfile(doc({ isServiceAccount: true })).isServiceAccount,
    ).toBe(true);
  });

  it('bản ghi cũ không có trường này coi như người thật (tương thích ngược)', () => {
    expect(toUserPublicProfile(doc()).isServiceAccount).toBe(false);
  });
});

import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { UserRole } from '../../../common/enums/user-role.enum';
import { CrmActor } from '../common/access/crm-actor';
import { CareLogSource } from './care-log.constants';
import {
  assertAttachmentCount,
  assertCanModifyCareLog,
  assertOccurredAtNotFuture,
  canModifyCareLog,
  diffAttachmentIds,
  readContactResultIntent,
} from './care-log.rules';

const NOW = new Date('2026-10-23T12:00:00Z');
const DAY = 86_400_000;
const actorOf = (role: UserRole, userId = new Types.ObjectId()): CrmActor => ({
  userId,
  role,
  roles: [role],
  displayName: 'x',
  teamId: null,
  teamIds: [],
  managedTeamIds: [],
});
const logBy = (
  authorId: Types.ObjectId,
  daysAgo: number,
  source: CareLogSource = CareLogSource.MANUAL,
) => ({
  authorId,
  source,
  createdAt: new Date(NOW.getTime() - daysAgo * DAY),
});

describe('care-log.rules', () => {
  describe('sửa/xóa nhật ký (ma trận 4.2)', () => {
    it('Nhân viên tác giả: luôn được, kể cả nhật ký rất cũ (PT-022: không còn cửa sổ 24 giờ)', () => {
      const staff = actorOf(UserRole.STAFF);

      for (const daysAgo of [0, 1, 1.1, 30, 365 * 3]) {
        const log = logBy(staff.userId, daysAgo);
        expect(canModifyCareLog(staff, log)).toBe(true);
        expect(() => assertCanModifyCareLog(staff, log)).not.toThrow();
      }
    });

    it('Nhân viên không phải tác giả: 403, mới hay cũ đều vậy', () => {
      const staff = actorOf(UserRole.STAFF);

      for (const daysAgo of [0, 1, 365]) {
        const log = logBy(new Types.ObjectId(), daysAgo);
        expect(canModifyCareLog(staff, log)).toBe(false);
        expect(() => assertCanModifyCareLog(staff, log)).toThrow(
          expect.objectContaining({ status: 403 }),
        );
      }
    });

    it('AGENT_NOTICE bất biến với mọi người: chủ token (tác giả) và Quản trị đều bị 403, canEdit false', () => {
      const owner = actorOf(UserRole.STAFF);
      const admin = actorOf(UserRole.ADMIN);
      const notice = logBy(owner.userId, 1, CareLogSource.AGENT_NOTICE);

      for (const who of [owner, admin]) {
        expect(canModifyCareLog(who, notice)).toBe(false);
        expect(() => assertCanModifyCareLog(who, notice)).toThrow(
          expect.objectContaining({ status: 403 }),
        );
      }
    });

    it('FR-32: Quản trị sửa mọi nhật ký, mọi lúc', () => {
      const old = logBy(new Types.ObjectId(), 90);
      const admin = actorOf(UserRole.ADMIN);
      expect(canModifyCareLog(admin, old)).toBe(true);
      expect(() => assertCanModifyCareLog(admin, old)).not.toThrow();
    });

    it('FR-32: Quản lý KHÔNG phải tác giả bị 403 INSUFFICIENT_ROLE; Quản lý là tác giả thì được', () => {
      const manager = actorOf(UserRole.MANAGER);
      const others = logBy(new Types.ObjectId(), 1);
      expect(canModifyCareLog(manager, others)).toBe(false);
      expect(() => assertCanModifyCareLog(manager, others)).toThrow(
        ForbiddenException,
      );
      const own = logBy(manager.userId, 1);
      expect(canModifyCareLog(manager, own)).toBe(true);
      expect(() => assertCanModifyCareLog(manager, own)).not.toThrow();
    });
  });

  it('occurredAt cho lệch đồng hồ 5 phút nhưng không được ở tương lai xa', () => {
    expect(() =>
      assertOccurredAtNotFuture(new Date(NOW.getTime() + 4 * 60_000), NOW),
    ).not.toThrow();
    expect(() =>
      assertOccurredAtNotFuture(new Date(NOW.getTime() + 6 * 60_000), NOW),
    ).toThrow(expect.objectContaining({ errorCode: 'VALIDATION_FAILED' }));
  });

  it('tối đa 5 ảnh/ghi chú, vượt => ATTACHMENT_LIMIT_EXCEEDED {max:5}', () => {
    expect(() => assertAttachmentCount(5)).not.toThrow();
    expect(() => assertAttachmentCount(6)).toThrow(
      expect.objectContaining({
        errorCode: 'ATTACHMENT_LIMIT_EXCEEDED',
        details: { max: 5 },
      }),
    );
  });

  it('diffAttachmentIds: ảnh mới cần gắn, ảnh vắng mặt cần gỡ, trùng id chỉ tính một lần', () => {
    const [a, b, c] = [1, 2, 3].map(() => new Types.ObjectId());

    const { toAttach, toDetach } = diffAttachmentIds([a, b], [b, c, c]);

    expect(toAttach.map(String)).toEqual([String(c)]);
    expect(toDetach.map(String)).toEqual([String(a)]);
  });

  describe('readContactResultIntent (FR-40)', () => {
    const id = new Types.ObjectId().toHexString();

    it('FR-40: không gửi id lẫn code thì không đụng tới kết quả liên hệ', () => {
      expect(readContactResultIntent(undefined, undefined)).toEqual({
        kind: 'unchanged',
      });
    });

    it('FR-40: chỉ gửi code thì gán theo code, lỗi báo ở field contactResultCode', () => {
      expect(readContactResultIntent(undefined, 'QUAN_TAM')).toEqual({
        kind: 'assign',
        id: null,
        code: 'QUAN_TAM',
        field: 'contactResultCode',
      });
    });

    it('FR-40: chỉ gửi id (cũ) thì gán theo id, lỗi báo ở field contactResultId', () => {
      expect(readContactResultIntent(id, undefined)).toEqual({
        kind: 'assign',
        id,
        code: null,
        field: 'contactResultId',
      });
    });

    it('FR-40: gửi cả hai thì giữ cả hai để CustomerRefsService kiểm cùng một bản ghi', () => {
      expect(readContactResultIntent(id, 'QUAN_TAM')).toMatchObject({
        kind: 'assign',
        id,
        code: 'QUAN_TAM',
      });
    });

    it('FR-40: null ở id, code hoặc cả hai thì bỏ chọn', () => {
      for (const [i, c] of [
        [null, undefined],
        [undefined, null],
        [null, null],
      ] as const) {
        expect(readContactResultIntent(i, c)).toEqual({ kind: 'clear' });
      }
    });

    it('FR-40: một bên bỏ chọn, bên kia chọn giá trị thì 400 VALIDATION_FAILED', () => {
      expect(() => readContactResultIntent(null, 'QUAN_TAM')).toThrow(
        expect.objectContaining({
          errorCode: 'VALIDATION_FAILED',
          details: { field: 'contactResultId' },
        }),
      );
      expect(() => readContactResultIntent(id, null)).toThrow(
        expect.objectContaining({
          errorCode: 'VALIDATION_FAILED',
          details: { field: 'contactResultCode' },
        }),
      );
    });
  });
});

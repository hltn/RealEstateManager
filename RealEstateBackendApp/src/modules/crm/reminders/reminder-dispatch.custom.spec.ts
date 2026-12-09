import { Types } from 'mongoose';
import { UserRole } from '../../../common/enums/user-role.enum';
import { UserStatus } from '../../../common/enums/user-status.enum';
import { NotificationType } from '../../notifications/notification.constants';
import { CustomerOwnerTeamService } from '../customers/customer-owner-team.service';
import { ReminderSource, ReminderType } from './reminder.constants';
import { ReminderDispatchService } from './reminder-dispatch.service';

/**
 * Nhắc việc tự do do AI tạo (`ReminderType.CUSTOM`): gửi cho ĐÚNG người được chỉ định, chỉ khi lúc gửi người đó còn thuộc
 * tập người chăm sóc HIỆN TẠI (careTeam ACTIVE hoặc Manager ACTIVE nhóm chủ); nội dung thông báo ghi rõ nguồn AI.
 */
const oid = () => new Types.ObjectId();
const NOW = new Date('2026-12-05T02:00:00.000Z');

interface FakeUser {
  _id: Types.ObjectId;
  displayName: string;
  roles: UserRole[];
  status: UserStatus;
  deletedAt: Date | null;
}

const user = (
  displayName: string,
  over: Partial<FakeUser> = {},
  role: UserRole = UserRole.STAFF,
): FakeUser => ({
  _id: oid(),
  displayName,
  roles: [role],
  status: UserStatus.ACTIVE,
  deletedAt: null,
  ...over,
});

const chain = <T>(rows: T) => {
  const api: Record<string, jest.Mock> = {};
  for (const name of ['select', 'lean', 'session']) {
    api[name] = jest.fn(() => api);
  }
  api.exec = jest.fn(() => Promise.resolve(rows));
  return api;
};

type Filter = {
  _id?: Types.ObjectId | { $in: Types.ObjectId[] };
  status?: UserStatus;
  deletedAt?: null;
  roles?: UserRole;
};

const matchUsers = (users: FakeUser[], filter: Filter) => {
  const wanted = filter._id;
  const ids =
    wanted === undefined
      ? undefined
      : '$in' in wanted
        ? wanted.$in.map(String)
        : [String(wanted)];
  return users.filter(
    (u) =>
      (!ids || ids.includes(String(u._id))) &&
      (filter.status === undefined || u.status === filter.status) &&
      (filter.deletedAt === undefined || u.deletedAt === null) &&
      (filter.roles === undefined || u.roles.includes(filter.roles)),
  );
};

interface Reminder {
  _id: Types.ObjectId;
  type: ReminderType;
  customerId: Types.ObjectId;
  dedupeKey: string;
  assigneeId: Types.ObjectId | null;
  message: string | null;
  createdByName: string | null;
  source: ReminderSource;
}

const build = (opts: {
  users: FakeUser[];
  careTeam: FakeUser[];
  primary?: FakeUser;
  /** Quản lý nhóm chủ: nhóm của người tạo khách. */
  ownerTeamManagers?: FakeUser[];
  creator?: FakeUser;
}) => {
  const teamId = oid();
  const creator = opts.creator
    ? { ...opts.creator, teamId, teamIds: [teamId] }
    : null;
  const allUsers = [...opts.users, ...(creator ? [creator] : [])];
  const userModel = {
    find: jest.fn((filter: Filter) => chain(matchUsers(allUsers, filter))),
    findOne: jest.fn((filter: Filter) =>
      chain(matchUsers(allUsers, filter)[0] ?? null),
    ),
  };
  const teams = opts.ownerTeamManagers
    ? [
        {
          _id: teamId,
          managerIds: opts.ownerTeamManagers.map((m) => m._id),
          deletedAt: null,
        },
      ]
    : [];
  const teamModel = {
    find: jest.fn(() => chain(teams)),
  };
  const customer = {
    _id: oid(),
    fullName: 'Anh Minh',
    careTeam: opts.careTeam.map((m) => ({ userId: m._id })),
    primaryAssigneeId: opts.primary?._id ?? null,
    lastCareLogAt: null,
    createdBy: creator?._id ?? null,
    teamIds: creator ? [teamId] : [],
  };
  const customers = {
    findForSystemJobById: jest.fn(() => Promise.resolve(customer)),
  };
  const service = new ReminderDispatchService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    customers as never,
    { dispatch: jest.fn() } as never,
    userModel as never,
    new CustomerOwnerTeamService(userModel as never, teamModel as never),
    {} as never,
  );
  return { service, customer };
};

const reminderFor = (
  customerId: Types.ObjectId,
  over: Partial<Reminder> = {},
): Reminder => ({
  _id: oid(),
  type: ReminderType.CUSTOM,
  customerId,
  dedupeKey: 'CUSTOM:abc',
  assigneeId: null,
  message: 'Gọi lại khách về lịch xem nhà',
  createdByName: 'Trợ lý AI',
  source: ReminderSource.AI,
  ...over,
});

interface TestDecision {
  action: string;
  notifications?: Array<{
    type: string;
    recipientIds: Types.ObjectId[];
    dedupeKey: string;
    inApp: { title: string; body: string; priority: string };
    data: { customerId: Types.ObjectId; deepLink: string };
  }>;
}

const evaluate = (
  service: ReminderDispatchService,
  reminder: Reminder,
): Promise<TestDecision> =>
  (
    service as unknown as {
      evaluate: (...args: unknown[]) => Promise<TestDecision>;
    }
  ).evaluate(reminder, NOW, {});

describe('ReminderDispatchService.evaluate CUSTOM (nhắc việc do AI tạo)', () => {
  it('gửi đúng MỘT thông báo cho người được chỉ định, ghi rõ nguồn AI, tên khách và nội dung', async () => {
    const primary = user('Chính');
    const assignee = user('Thành viên');
    const other = user('Người khác trong nhóm');
    const { service, customer } = build({
      users: [primary, assignee, other],
      careTeam: [primary, assignee, other],
      primary,
    });

    const decision = await evaluate(
      service,
      reminderFor(customer._id, { assigneeId: assignee._id }),
    );

    expect(decision.action).toBe('SEND');
    expect(decision.notifications).toHaveLength(1);
    const [notification] = decision.notifications ?? [];
    expect(notification.recipientIds).toEqual([assignee._id]);
    expect(notification.type).toBe(NotificationType.FOLLOW_UP_DUE);
    expect(notification.dedupeKey).toBe('CUSTOM:abc');
    expect(notification.inApp.title).toContain('AI');
    expect(notification.inApp.body).toContain('Trợ lý AI');
    expect(notification.inApp.body).toContain('Anh Minh');
    expect(notification.inApp.body).toContain('Gọi lại khách về lịch xem nhà');
    expect(notification.data.deepLink).toBe(
      `/crm/customers/${String(customer._id)}`,
    );
    // Thông báo không mang SĐT hay CCCD của khách.
    expect(
      `${notification.inApp.title} ${notification.inApp.body}`,
    ).not.toMatch(/\d{9,}/);
  });

  it('người được chỉ định là phụ trách chính nhận mức HIGH', async () => {
    const primary = user('Chính');
    const { service, customer } = build({
      users: [primary],
      careTeam: [primary],
      primary,
    });
    const decision = await evaluate(
      service,
      reminderFor(customer._id, { assigneeId: primary._id }),
    );
    expect(decision.notifications?.[0].inApp.priority).toBe('HIGH');
  });

  it('người nhận đã rời nhóm chăm sóc thì HỦY, không gửi cho ai khác trong nhóm', async () => {
    const primary = user('Chính');
    const left = user('Đã rời nhóm');
    const { service, customer } = build({
      users: [primary, left],
      careTeam: [primary],
      primary,
    });
    const decision = await evaluate(
      service,
      reminderFor(customer._id, { assigneeId: left._id }),
    );
    expect(decision).toEqual({ action: 'CANCEL' });
  });

  it('người nhận bị khóa thì HỦY', async () => {
    const primary = user('Chính');
    const locked = user('Bị khóa', { status: UserStatus.INACTIVE });
    const { service, customer } = build({
      users: [primary, locked],
      careTeam: [primary, locked],
      primary,
    });
    const decision = await evaluate(
      service,
      reminderFor(customer._id, { assigneeId: locked._id }),
    );
    expect(decision).toEqual({ action: 'CANCEL' });
  });

  it('Manager ACTIVE của nhóm chủ (không trong careTeam) vẫn nhận', async () => {
    const primary = user('Chính');
    const manager = user('Quản lý', {}, UserRole.MANAGER);
    const { service, customer } = build({
      users: [primary, manager],
      careTeam: [primary],
      primary,
      ownerTeamManagers: [manager],
      creator: user('Người tạo'),
    });
    const decision = await evaluate(
      service,
      reminderFor(customer._id, { assigneeId: manager._id }),
    );
    expect(decision.action).toBe('SEND');
    expect(decision.notifications?.[0].recipientIds).toEqual([manager._id]);
  });

  it('người tạo khách (không phải Manager, không trong careTeam) KHÔNG nhận: luật nhắc AI chặt hơn lịch hẹn', async () => {
    const primary = user('Chính');
    const creator = user('Người tạo');
    const { service, customer } = build({
      users: [primary],
      careTeam: [primary],
      primary,
      creator,
    });
    const decision = await evaluate(
      service,
      reminderFor(customer._id, { assigneeId: creator._id }),
    );
    expect(decision).toEqual({ action: 'CANCEL' });
  });

  it('thiếu người nhận hoặc nội dung thì HỦY', async () => {
    const primary = user('Chính');
    const { service, customer } = build({
      users: [primary],
      careTeam: [primary],
      primary,
    });
    expect(
      await evaluate(service, reminderFor(customer._id, { assigneeId: null })),
    ).toEqual({ action: 'CANCEL' });
    expect(
      await evaluate(
        service,
        reminderFor(customer._id, { assigneeId: primary._id, message: null }),
      ),
    ).toEqual({ action: 'CANCEL' });
  });
});

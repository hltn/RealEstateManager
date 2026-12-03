import { Types } from 'mongoose';
import { AppointmentStatus } from '../appointments/appointment.constants';
import {
  ReminderSource,
  ReminderStatus,
  ReminderType,
} from './reminder.constants';
import { RemindersWriterService } from './reminders-writer.service';

const oid = () => new Types.ObjectId();

const build = () => {
  const reminderModel = {
    bulkWrite: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockReturnValue({ exec: () => Promise.resolve({}) }),
    find: jest.fn(),
    create: jest.fn((docs: Array<Record<string, unknown>>) =>
      Promise.resolve(docs),
    ),
    countDocuments: jest.fn().mockReturnValue({
      session: () => ({ exec: () => Promise.resolve(2) }),
    }),
  };
  const service = new RemindersWriterService(
    reminderModel as never,
    {} as never,
    {} as never,
  );
  return { service, reminderModel };
};

const session = {} as never;
const now = new Date('2026-10-01T00:00:00.000Z');
const appointment = (extra: Record<string, unknown>) => ({
  _id: oid(),
  customerId: oid(),
  startAt: new Date('2026-10-30T02:00:00.000Z'),
  status: AppointmentStatus.SCHEDULED,
  remindBeforeMinutes: [60],
  ...extra,
});

const recipientsOf = (
  reminderModel: ReturnType<typeof build>['reminderModel'],
) => {
  const [ops] = reminderModel.bulkWrite.mock.calls[0] as [
    Array<{
      updateOne: {
        update: { $setOnInsert: { recipientIds: Types.ObjectId[] } };
      };
    }>,
  ];
  return ops.map((op) => op.updateOne.update.$setOnInsert.recipientIds);
};

describe('RemindersWriterService.syncAppointment: recipientIds (FR-30)', () => {
  it('FR-30: lịch nhiều người thực hiện thì recipientIds là đủ danh sách assigneeIds', async () => {
    const { service, reminderModel } = build();
    const [a, b, c] = [oid(), oid(), oid()];
    await service.syncAppointment(
      appointment({ assigneeIds: [b, a, c], assigneeId: b }),
      now,
      session,
    );
    expect(recipientsOf(reminderModel)).toEqual([[b, a, c]]);
  });

  it('FR-30 (chưa backfill): lịch cũ chỉ có assigneeId thì recipientIds = [assigneeId]', async () => {
    const { service, reminderModel } = build();
    const a = oid();
    await service.syncAppointment(appointment({ assigneeId: a }), now, session);
    expect(recipientsOf(reminderModel)).toEqual([[a]]);
  });

  it('FR-30: assigneeIds thắng assigneeId lệch', async () => {
    const { service, reminderModel } = build();
    const [a, b] = [oid(), oid()];
    await service.syncAppointment(
      appointment({ assigneeIds: [b], assigneeId: a }),
      now,
      session,
    );
    expect(recipientsOf(reminderModel)).toEqual([[b]]);
  });
});

describe('RemindersWriterService: nhắc việc do AI tạo', () => {
  it('createAiReminder ghi loại CUSTOM, nguồn AI, PENDING, dedupeKey theo _id và chép tên người tạo', async () => {
    const { service, reminderModel } = build();
    const input = {
      customerId: oid(),
      assigneeId: oid(),
      message: 'Gọi lại khách',
      remindAt: new Date('2026-10-02T01:00:00.000Z'),
      createdById: oid(),
      createdByName: 'Trợ lý AI',
    };

    await service.createAiReminder(input, now, session);

    const [docs, options] = reminderModel.create.mock.calls[0] as [
      Array<Record<string, unknown>>,
      { session: unknown },
    ];
    expect(options.session).toBe(session);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      type: ReminderType.CUSTOM,
      source: ReminderSource.AI,
      status: ReminderStatus.PENDING,
      customerId: input.customerId,
      assigneeId: input.assigneeId,
      recipientIds: [input.assigneeId],
      message: 'Gọi lại khách',
      fireAt: input.remindAt,
      dueAt: input.remindAt,
      createdById: input.createdById,
      createdByName: 'Trợ lý AI',
    });
    expect(docs[0].dedupeKey).toBe(`CUSTOM:${String(docs[0]._id)}`);
  });

  it('hai nhắc AI cùng nội dung có dedupeKey khác nhau (chống gửi lặp là việc của Idempotency-Key)', async () => {
    const { service, reminderModel } = build();
    const input = {
      customerId: oid(),
      assigneeId: oid(),
      message: 'Gọi lại khách',
      remindAt: new Date('2026-10-02T01:00:00.000Z'),
      createdById: oid(),
      createdByName: 'Trợ lý AI',
    };
    await service.createAiReminder(input, now, session);
    await service.createAiReminder(input, now, session);
    const keys = reminderModel.create.mock.calls.map(
      (call) => (call[0] as Array<{ dedupeKey: string }>)[0].dedupeKey,
    );
    expect(new Set(keys).size).toBe(2);
  });

  it('countPendingAi chỉ đếm nhắc AI còn chờ (PENDING/PROCESSING) theo khách và người nhận', async () => {
    const { service, reminderModel } = build();
    const customerId = oid();
    const assigneeId = oid();

    await expect(
      service.countPendingAi(customerId, assigneeId, session),
    ).resolves.toBe(2);

    expect(reminderModel.countDocuments).toHaveBeenCalledWith({
      customerId,
      assigneeId,
      source: ReminderSource.AI,
      status: { $in: [ReminderStatus.PENDING, ReminderStatus.PROCESSING] },
    });
  });
});

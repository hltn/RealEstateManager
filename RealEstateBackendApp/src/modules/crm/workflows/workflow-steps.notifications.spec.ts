import { Types } from 'mongoose';
import { ErrorCode } from '../../../common/exceptions/error-codes';
import { NotificationType } from '../../notifications/notification.constants';
import { shouldSendPush } from '../../notifications/push/push-catalog';
import { renderPushContent } from '../../notifications/push/push-content.renderer';
import { WorkflowStepsService } from './workflow-steps.service';

/**
 * W7: `notifyCareTeam` đi qua Dispatcher (không tự ghi `notifications`), gửi cho CẢ nhóm chăm sóc, push chỉ mang giờ
 * nhắn chứ không mang nội dung tin; hẹn giờ thì đi qua `reminders` và bị chặn ở 3 thông báo chờ gửi mỗi khách.
 */
const oid = () => new Types.ObjectId();
const CUSTOMER = oid();
const PROGRESS = oid();
const LAN = oid();
const MINH = oid();
const MANAGER = oid();
const SESSION = { id: 's' };
const TEXT = 'Nhắn khách: gọi lại sau 17h, nhắc SĐT 0912345678';

const build = (pendingNotices = 0) => {
  const dispatch = jest.fn().mockResolvedValue({ created: 3 });
  const createWorkflowNotice = jest.fn().mockResolvedValue({ _id: oid() });
  const countPendingWorkflowNotices = jest
    .fn()
    .mockResolvedValue(pendingNotices);
  const args = Array.from({ length: 12 }, () => ({}));
  args[9] = { dispatch };
  args[10] = { createWorkflowNotice, countPendingWorkflowNotices };
  const service = new (WorkflowStepsService as unknown as new (
    ...deps: unknown[]
  ) => WorkflowStepsService)(...args);
  const notify = (
    overrides: {
      isAgentSent?: boolean;
      scheduledAt?: Date | null;
      isFuture?: boolean;
      careTeam?: Array<{ userId: Types.ObjectId }>;
    } = {},
  ) =>
    (service as any).notifyCareTeam({
      ctx: { actor: { userId: LAN } },
      jwt: { agentCredentialName: 'AI của Lan' },
      watched: {
        customer: {
          _id: CUSTOMER,
          fullName: 'Anh Minh',
          careTeam: overrides.careTeam ?? [
            { userId: LAN },
            { userId: MINH },
            { userId: MANAGER },
          ],
        },
        progress: { _id: PROGRESS },
        workflowId: oid(),
        version: 2,
      },
      dto: { nodeCode: 'N02', text: TEXT },
      scheduledAt: overrides.scheduledAt ?? null,
      isFuture: overrides.isFuture ?? false,
      isAgentSent: overrides.isAgentSent ?? false,
      visitedIndex: 4,
      session: SESSION,
    }) as Promise<{ mode: string }>;
  return {
    dispatch,
    createWorkflowNotice,
    countPendingWorkflowNotices,
    notify,
  };
};

describe('WorkflowStepsService.notifyCareTeam qua Dispatcher (W7)', () => {
  it('gửi ngay: một yêu cầu cho cả nhóm chăm sóc (kể cả người ghi), dedupeKey theo tiến độ + vị trí bước', async () => {
    const { dispatch, notify } = build();
    expect(await notify()).toEqual({ mode: 'IMMEDIATE' });
    expect(dispatch).toHaveBeenCalledTimes(1);
    const [requests, session] = dispatch.mock.calls[0];
    expect(session).toBe(SESSION);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      type: NotificationType.WORKFLOW_NOTICE,
      recipientIds: [LAN, MINH, MANAGER],
      vars: { customerName: 'Anh Minh', noticeTimeLabel: 'ngay bây giờ' },
      dedupeKey: `WORKFLOW_NOTICE:${String(PROGRESS)}:4`,
    });
    expect(requests[0].excludeUserIds).toBeUndefined();
    expect(requests[0].data).toMatchObject({
      customerId: CUSTOMER,
      deepLink: `/crm/customers/${String(CUSTOMER)}/workflow?node=N02&version=2`,
      workflow: { nodeCode: 'N02', version: 2, scheduledAt: null, text: TEXT },
    });
    expect(shouldSendPush(requests[0].type, requests[0].context)).toBe(true);
  });

  it('push dựng từ mẫu: chỉ có tên khách và nhãn giờ, KHÔNG có nội dung tin (SĐT trong text không lọt ra)', async () => {
    const { dispatch, notify } = build();
    await notify();
    const [request] = dispatch.mock.calls[0][0];
    const out = renderPushContent(
      {
        type: request.type,
        vars: request.vars,
        customerId: String(CUSTOMER),
        deepLink: request.data.deepLink,
      },
      { logger: { error: jest.fn() } },
    );
    expect(out.usedFallback).toBe(false);
    expect(out.body).toBe('Nhắn khách Anh Minh ngay bây giờ.');
    expect(JSON.stringify(out)).not.toContain('0912345678');
  });

  it('AUTO (agent đã tự nhắn): không gọi Dispatcher, không tạo nhắc', async () => {
    const { dispatch, createWorkflowNotice, notify } = build();
    expect(await notify({ isAgentSent: true })).toEqual({ mode: 'NONE' });
    expect(dispatch).not.toHaveBeenCalled();
    expect(createWorkflowNotice).not.toHaveBeenCalled();
  });

  it('nhóm chăm sóc rỗng: không gọi Dispatcher nhưng bước vẫn được ghi (IMMEDIATE)', async () => {
    const { dispatch, notify } = build();
    expect(await notify({ careTeam: [] })).toEqual({ mode: 'IMMEDIATE' });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('giờ tương lai: tạo nhắc hẹn giờ, không gọi Dispatcher ngay (tránh gửi hai lần: lúc ghi và lúc đến giờ)', async () => {
    const { dispatch, createWorkflowNotice, notify } = build(2);
    const at = new Date('2026-12-20T02:00:00.000Z');
    const result = await notify({ scheduledAt: at, isFuture: true });
    expect(result).toMatchObject({
      mode: 'SCHEDULED',
      fireAt: at.toISOString(),
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(createWorkflowNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUSTOMER,
        progressId: PROGRESS,
        nodeCode: 'N02',
        text: TEXT,
        fireAt: at,
        createdByName: 'AI của Lan',
      }),
      SESSION,
    );
  });

  it('đã đủ 3 thông báo hẹn giờ đang chờ: AI_REMINDER_LIMIT_EXCEEDED, không tạo thêm', async () => {
    const { createWorkflowNotice, notify } = build(3);
    await expect(
      notify({ scheduledAt: new Date(Date.now() + 1e8), isFuture: true }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        errorCode: ErrorCode.AI_REMINDER_LIMIT_EXCEEDED,
      }),
    });
    expect(createWorkflowNotice).not.toHaveBeenCalled();
  });
});

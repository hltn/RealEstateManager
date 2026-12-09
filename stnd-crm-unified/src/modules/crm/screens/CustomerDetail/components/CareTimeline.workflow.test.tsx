/** Nhật ký chăm sóc có dòng AGENT_NOTICE: chip mã nút + link tới đúng nút/bản trên sơ đồ, nhãn "Agent" riêng. */
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createHarness } from '../../../../../test/crmHarness';
import { renderCrm, signOut } from '../../../../../test/renderCrm';
import { listCareLogs } from '@crm/api/queries';
import { SEED_WORKFLOW_CUSTOMER_IDS } from '@crm/workflows/seed';
import { CareTimeline } from './CareTimeline';

afterEach(signOut);

const customerId = SEED_WORKFLOW_CUSTOMER_IDS.early;
const seedHarness = createHarness({ actAs: 'thao' });
const logs = listCareLogs(seedHarness.state(), seedHarness.actor(), customerId);
const noticeLog = logs.find((log) => log.source === 'AGENT_NOTICE' && log.workflowRef);

describe('CareTimeline: nhật ký do Agent tạo', () => {
  it('có dữ liệu mẫu AGENT_NOTICE kèm workflowRef', () => {
    expect(noticeLog).toBeDefined();
  });

  it('hiện nhãn "Agent", chip mã nút kèm bản và link tới đúng nút/bản trên màn workflow', () => {
    const ref = noticeLog?.workflowRef as NonNullable<typeof noticeLog>['workflowRef'] & object;
    renderCrm(<CareTimeline careLogs={noticeLog ? [noticeLog] : []} customerId={customerId} />, { actAs: 'thao' });
    const item = screen.getAllByRole('listitem')[0];
    expect(within(item).getByText('Agent')).toBeInTheDocument();
    expect(within(item).getByTitle(`Bản v${ref.version}`)).toHaveTextContent(ref.nodeCode);
    const link = within(item).getByRole('link', { name: new RegExp(`Xem nút ${ref.nodeCode} trên sơ đồ`) });
    expect(link).toHaveAttribute('href', `/crm/customers/${customerId}/workflow?node=${encodeURIComponent(ref.nodeCode)}&version=${ref.version}`);
  });
});

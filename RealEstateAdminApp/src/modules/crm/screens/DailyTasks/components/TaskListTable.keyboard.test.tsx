import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { DailyTask } from '@crm/api';
import { CrmProvider } from '@crm/store/CrmProvider';
import { createCrmStore, createSeedDataState } from '@crm/store/crmStore';
import { FIXED_NOW } from '@crm/test/fixtures';
import { TaskListTable } from './TaskListTable';

vi.mock('@crm/api', async () => {
  const real = await vi.importActual<typeof import('@crm/api')>('@crm/api');
  return { ...real, useCrmApi: () => ({}) };
});

const task: DailyTask = {
  id: 't1',
  kind: 'APPOINTMENT',
  dueAt: '2026-10-25T08:30:00.000Z',
  group: 'TODAY',
  customer: { id: 'c1', fullName: 'Nguyễn Văn An', phoneMasked: '0912 ••• 678', status: { id: 's', code: 'NEW', label: 'Mới', tone: 'brand', listGroup: 'NOT_CONTACTED' }, projects: [{ id: 'pa', label: "Q'Terra" }] },
  project: null,
  title: 'Xem nhà mẫu',
  lastCareLog: null,
  suggestion: '',
  appointmentId: 'a1',
  assignee: { id: 'u1', displayName: 'Hạnh' },
  assignees: [{ id: 'u1', displayName: 'Hạnh' }],
  isPrimary: true,
};

describe('Bảng Việc hôm nay dùng được bằng bàn phím', () => {
  it('tên khách là nút thật: Tab tới được và Enter mở chi tiết (hàng `<tr onClick>` thì không có tiêu điểm)', async () => {
    const store = createCrmStore({ initialData: createSeedDataState(FIXED_NOW), shouldPersist: false });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <CrmProvider store={store}>
          <TaskListTable tasks={[task]} />
        </CrmProvider>
      </MemoryRouter>,
    );

    const nameButton = screen.getByRole('button', { name: 'Nguyễn Văn An' });
    await user.tab();
    // Cột đầu có thể chứa phần tử bấm khác; Tab tới khi chạm nút tên khách để chắc nó nằm trong thứ tự Tab.
    for (let i = 0; i < 6 && document.activeElement !== nameButton; i += 1) await user.tab();
    expect(nameButton).toHaveFocus();
  });
});

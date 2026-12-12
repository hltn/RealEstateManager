import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppointments } from '@crm/api';
import { renderCrm, signOut } from '../../../../../test/renderCrm';
import { AppointmentCardDesktop } from './AppointmentCardDesktop';
import { AppointmentCardMobile } from './AppointmentCardMobile';

// Dữ liệu mẫu của harness dựng quanh 11/11/2026 và `useAppointments` lọc theo cửa sổ ngày thật: giữ đồng hồ ở đó để lịch mẫu nằm trong cửa sổ.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-11T05:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  signOut();
});

const Cards = ({ variant, customerId }: { variant: 'desktop' | 'mobile'; customerId: string }) => {
  const { data } = useAppointments();
  return (
    <div data-testid="cards">
      {data.filter((appointment) => appointment.customer.id === customerId).map((appointment) => (variant === 'desktop' ? <AppointmentCardDesktop key={appointment.id} appointment={appointment} /> : <AppointmentCardMobile key={appointment.id} appointment={appointment} />))}
    </div>
  );
};

describe.each([['desktop'], ['mobile']] as const)('Lịch hẹn do AI tạo (%s)', (variant) => {
  it('hiện "Tạo bởi AI: <tên token>" và link tới nút MEETING của workflow', () => {
    renderCrm(<Cards variant={variant} customerId="CUST-021" />, { actAs: 'thao' });
    const card = screen.getByTestId('appointment-card');
    const badge = within(card).getByTestId('appointment-ai-badge');
    expect(badge).toHaveTextContent('Tạo bởi AI: Agent Simona (Thảo)');
    expect(within(badge).getByRole('link', { name: 'Nút G2' })).toHaveAttribute('href', '/crm/customers/CUST-021/workflow?node=G2&version=2');
  });

  it('lịch nhân viên tự tạo không có nhãn AI', () => {
    renderCrm(<Cards variant={variant} customerId="CUST-001" />, { actAs: 'hanh' });
    expect(screen.getAllByTestId('appointment-card').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('appointment-ai-badge')).not.toBeInTheDocument();
  });
});

/** Nhãn "Tạo bởi AI" của lịch hẹn: ẩn khi không có `aiSource` (trường hợp duy nhất trên dữ liệu thật hiện nay), hiện kèm link `?node=..&version=..` khi có. */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppointmentAiBadge } from './AppointmentAiBadge';

const renderBadge = (props: React.ComponentProps<typeof AppointmentAiBadge>) =>
  render(
    <MemoryRouter>
      <AppointmentAiBadge {...props} />
    </MemoryRouter>,
  );

describe('AppointmentAiBadge', () => {
  it('lịch nhân viên tự tạo (không có aiSource) không hiện gì', () => {
    renderBadge({ customerId: 'c1' });
    expect(screen.queryByTestId('appointment-ai-badge')).not.toBeInTheDocument();
    renderBadge({ customerId: 'c1', aiSource: null });
    expect(screen.queryByTestId('appointment-ai-badge')).not.toBeInTheDocument();
  });

  it('lịch do AI tạo: hiện tên token và link tới đúng nút MEETING (tham số `version`, đúng như deep link của backend)', () => {
    renderBadge({ customerId: 'c 1', aiSource: { tokenName: 'Agent Simona', workflowId: 'w1', version: 2, nodeCode: 'G2' } });
    expect(screen.getByTestId('appointment-ai-badge')).toHaveTextContent('Tạo bởi AI: Agent Simona');
    expect(screen.getByRole('link', { name: 'Nút G2' })).toHaveAttribute('href', '/crm/customers/c%201/workflow?node=G2&version=2');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { PendingProposalsNotice } from './PendingProposalsNotice';
import { fetchPendingProposalCount } from '../../../../api/agentProposals.api';

vi.mock('../../../../api/agentProposals.api', () => ({ fetchPendingProposalCount: vi.fn() }));

const CUSTOMER_ID = '665f1c2e8b3a4d0012ab34cd';
let selectedCustomerId: string | null = CUSTOMER_ID;
vi.mock('@crm/store', () => ({ useCrmState: () => ({ selectedCustomerId }) }));

const countMock = vi.mocked(fetchPendingProposalCount);

const renderNotice = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PendingProposalsNotice />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  selectedCustomerId = CUSTOMER_ID;
});

describe('PendingProposalsNotice', () => {
  it('có đề xuất chờ: báo số lượng và dẫn sang màn đề xuất đã lọc theo khách', async () => {
    countMock.mockResolvedValue(2);
    renderNotice();

    expect(await screen.findByText('Có 2 đề xuất của AI đang chờ cho khách này.')).toBeInTheDocument();
    expect(countMock.mock.calls[0][0]).toBe(CUSTOMER_ID);
    expect(screen.getByRole('link', { name: 'Xem và xử lý' })).toHaveAttribute('href', `/agent-proposals?customerId=${CUSTOMER_ID}`);
  });

  it('không có đề xuất thì ẩn', async () => {
    countMock.mockResolvedValue(0);
    renderNotice();

    await waitFor(() => expect(countMock).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('lỗi tải thì ẩn, không chắn màn khách', async () => {
    countMock.mockRejectedValue(new Error('boom'));
    renderNotice();

    await waitFor(() => expect(countMock).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('chưa có khách hợp lệ thì không gọi API', () => {
    selectedCustomerId = null;
    renderNotice();

    expect(countMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

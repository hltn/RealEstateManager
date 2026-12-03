import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PendingProposalsBadge from './PendingProposalsBadge';
import { fetchPendingProposalCount } from '../api/agentProposals.api';

vi.mock('../api/agentProposals.api', () => ({ fetchPendingProposalCount: vi.fn() }));

const countMock = vi.mocked(fetchPendingProposalCount);

const renderBadge = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PendingProposalsBadge />
    </QueryClientProvider>,
  );
};

beforeEach(() => vi.clearAllMocks());

describe('PendingProposalsBadge', () => {
  it('hiện số đề xuất đang chờ', async () => {
    countMock.mockResolvedValue(3);
    renderBadge();

    expect(await screen.findByTestId('pending-proposals-badge')).toHaveTextContent('3');
    expect(screen.getByLabelText('3 đề xuất của AI đang chờ')).toBeInTheDocument();
  });

  it('số lớn rút gọn thành 99+', async () => {
    countMock.mockResolvedValue(150);
    renderBadge();

    expect(await screen.findByTestId('pending-proposals-badge')).toHaveTextContent('99+');
  });

  it('0 đề xuất thì ẩn', async () => {
    countMock.mockResolvedValue(0);
    renderBadge();

    await waitFor(() => expect(countMock).toHaveBeenCalled());
    expect(screen.queryByTestId('pending-proposals-badge')).not.toBeInTheDocument();
  });

  it('lỗi tải thì ẩn, không làm hỏng menu', async () => {
    countMock.mockRejectedValue(new Error('boom'));
    renderBadge();

    await waitFor(() => expect(countMock).toHaveBeenCalled());
    expect(screen.queryByTestId('pending-proposals-badge')).not.toBeInTheDocument();
  });
});

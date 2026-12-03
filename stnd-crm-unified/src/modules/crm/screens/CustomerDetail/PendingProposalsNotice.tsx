import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fetchPendingProposalCount } from '../../../../api/agentProposals.api';
import { useCrmState } from '@crm/store';
import { isValidCustomerId } from '@crm/routes';

/**
 * Dòng báo "AI đang đề xuất thay đổi cho khách này", dẫn sang màn đề xuất đã lọc theo khách. Cố ý đặt ngoài hai biến thể
 * desktop/mobile để không thêm truy vấn vào cả hai. Lỗi hoặc 0 thì ẩn: đây chỉ là gợi ý, không được chắn màn khách.
 * Khóa cache nằm dưới `['agent-proposals']` nên xác nhận/từ chối làm dòng này biến mất theo.
 */
export const PendingProposalsNotice: React.FC = () => {
  const { selectedCustomerId } = useCrmState();
  const customerId = isValidCustomerId(selectedCustomerId) ? selectedCustomerId : undefined;
  const { data: count } = useQuery({
    queryKey: ['agent-proposals', 'customer-pending-count', customerId],
    queryFn: ({ signal }) => fetchPendingProposalCount(customerId, signal ?? undefined),
    enabled: customerId !== undefined,
    staleTime: 30_000,
  });

  if (!customerId || !count) return null;
  return (
    <div
      role="status"
      className="mx-4 mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300"
    >
      <span>Có {count} đề xuất của AI đang chờ cho khách này.</span>
      <Link to={`/agent-proposals?customerId=${encodeURIComponent(customerId)}`} className="font-semibold underline">
        Xem và xử lý
      </Link>
    </div>
  );
};

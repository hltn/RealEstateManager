import { useQuery } from '@tanstack/react-query';
import { fetchPendingProposalCount } from '../api/agentProposals.api';

/** Đề xuất mới do AI tạo bất cứ lúc nào, nên huy hiệu tự hỏi lại; 60 giây đủ nhẹ vì mỗi lần chỉ lấy `meta.total` của trang cỡ 1. */
const REFETCH_INTERVAL_MS = 60_000;
const MAX_SHOWN = 99;

/**
 * Huy hiệu số đề xuất AI đang chờ trên menu. Lỗi hoặc 0 thì ẩn hẳn: huy hiệu chỉ là gợi ý, không được làm hỏng menu.
 * Khóa cache nằm dưới `['agent-proposals']` nên xác nhận/từ chối ở màn đề xuất làm số này cập nhật theo.
 */
const PendingProposalsBadge: React.FC = () => {
  const { data } = useQuery({
    queryKey: ['agent-proposals', 'pending-count'],
    queryFn: ({ signal }) => fetchPendingProposalCount(undefined, signal ?? undefined),
    refetchInterval: REFETCH_INTERVAL_MS,
    staleTime: 30_000,
  });

  if (!data) return null;
  return (
    <span
      data-testid="pending-proposals-badge"
      aria-label={`${data} đề xuất của AI đang chờ`}
      className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-xs font-semibold leading-5 text-white"
    >
      {data > MAX_SHOWN ? `${MAX_SHOWN}+` : data}
    </span>
  );
};

export default PendingProposalsBadge;

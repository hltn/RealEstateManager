/**
 * Nhãn "Đang watch · <tên workflow rút gọn>" cho khách đang được agent theo dõi (bảng desktop và thẻ mobile).
 * Khách không watch thì không hiện gì để danh sách không rối; muốn lọc nhóm này dùng bộ lọc "Theo dõi bằng workflow".
 * Backend trả `agentCare.workflowName` (chỉ tên, kể cả workflow của người khác mà người xem được phép biết vì xem được khách).
 * Chỉ khi backend cũ không trả tên mới tra bảng workflow của chính người xem, rồi rơi về nhãn chung "Workflow" (không đoán tên).
 */
import { Workflow } from 'lucide-react';
import { useWorkflowNames } from '@crm/api';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS } from '@crm/lib/uiClasses';
import type { CustomerAgentCare } from '@crm/workflows/types';
import { shortenWorkflowName } from '@crm/workflows/workflowLabels';

const WatchBadgeText = ({ fullName, version }: { fullName: string; version: number | null }) => (
  <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.purple} max-w-full`} title={`Đang watch · ${fullName}${version ? ` (v${version})` : ''}`} data-testid="watch-badge">
    <Workflow size={12} aria-hidden="true" className="shrink-0" />
    <span className="truncate">Đang watch · {shortenWorkflowName(fullName)}</span>
  </span>
);

/**
 * Phần tra tên (chỉ cho backend cũ) tách riêng để khách đã có `workflowName` hoặc KHÔNG watch (đa số dòng) không kích hoạt truy vấn
 * danh sách workflow và không đòi QueryClient: hook chỉ chạy khi có ít nhất một khách đang watch mà thiếu tên.
 */
const WatchBadgeLookup = ({ agentCare }: { agentCare: CustomerAgentCare }) => {
  const names = useWorkflowNames();
  return <WatchBadgeText fullName={(agentCare.workflowId && names.get(agentCare.workflowId)) || 'Workflow'} version={agentCare.version} />;
};

export const WatchBadge = ({ agentCare }: { agentCare: CustomerAgentCare }) => {
  if (!agentCare.enabled) return null;
  if (agentCare.workflowName) return <WatchBadgeText fullName={agentCare.workflowName} version={agentCare.version} />;
  return <WatchBadgeLookup agentCare={agentCare} />;
};

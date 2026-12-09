/**
 * Nhãn "Đang watch · <tên workflow rút gọn>" cho khách đang được agent theo dõi (bảng desktop và thẻ mobile).
 * Khách không watch thì không hiện gì để danh sách không rối; muốn lọc nhóm này dùng bộ lọc "Theo dõi bằng workflow".
 * Danh sách khách chỉ mang `workflowId`; backend không lộ tên workflow của người khác nên tên chỉ tra được với workflow của chính người xem,
 * còn lại hiện nhãn chung "Workflow" (không đoán tên).
 */
import { Workflow } from 'lucide-react';
import { useWorkflowNames } from '@crm/api';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS } from '@crm/lib/uiClasses';
import type { CustomerAgentCare } from '@crm/workflows/types';
import { shortenWorkflowName } from '@crm/workflows/workflowLabels';

/**
 * Phần tra tên tách riêng để khách KHÔNG watch (đa số dòng) không kích hoạt truy vấn danh sách workflow và không đòi QueryClient:
 * hook chỉ chạy khi có ít nhất một khách đang watch trên trang.
 */
const WatchBadgeLabel = ({ agentCare }: { agentCare: CustomerAgentCare }) => {
  const names = useWorkflowNames();
  const fullName = (agentCare.workflowId && names.get(agentCare.workflowId)) || 'Workflow';
  return (
    <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.purple} max-w-full`} title={`Đang watch · ${fullName}${agentCare.version ? ` (v${agentCare.version})` : ''}`} data-testid="watch-badge">
      <Workflow size={12} aria-hidden="true" className="shrink-0" />
      <span className="truncate">Đang watch · {shortenWorkflowName(fullName)}</span>
    </span>
  );
};

export const WatchBadge = ({ agentCare }: { agentCare: CustomerAgentCare }) => (agentCare.enabled ? <WatchBadgeLabel agentCare={agentCare} /> : null);

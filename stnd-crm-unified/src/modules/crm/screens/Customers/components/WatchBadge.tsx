/**
 * Nhãn "Đang watch · <tên workflow rút gọn>" cho khách đang được agent theo dõi (bảng desktop và thẻ mobile).
 * Khách không watch thì không hiện gì để danh sách không rối; muốn lọc nhóm này dùng bộ lọc "Theo dõi bằng workflow".
 * Tên đầy đủ nằm ở `title` vì danh sách chỉ mang `workflowId`, tên tra từ kho (cùng thứ hồ sơ khách đã hiển thị cho người xem được khách).
 */
import { Workflow } from 'lucide-react';
import type { CustomerAgentCare } from '@crm/api';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS } from '@crm/lib/uiClasses';
import { shortenWorkflowName, useWorkflowNames } from '@crm/workflows/useWorkflowNames';

export const WatchBadge = ({ agentCare }: { agentCare: CustomerAgentCare }) => {
  const names = useWorkflowNames();
  if (!agentCare.enabled) return null;
  const fullName = (agentCare.workflowId && names.get(agentCare.workflowId)) || 'Workflow';
  return (
    <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.purple} max-w-full`} title={`Đang watch · ${fullName}${agentCare.version ? ` (v${agentCare.version})` : ''}`} data-testid="watch-badge">
      <Workflow size={12} aria-hidden="true" className="shrink-0" />
      <span className="truncate">Đang watch · {shortenWorkflowName(fullName)}</span>
    </span>
  );
};

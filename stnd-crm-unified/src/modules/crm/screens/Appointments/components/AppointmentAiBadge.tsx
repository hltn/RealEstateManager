/**
 * Nhãn "Tạo bởi AI: <tên token>" của lịch hẹn do agent tạo ở bước hẹn gặp (nút MEETING) của workflow chăm sóc (spec 03 mục 3.7),
 * kèm mã nút và link mở đúng nút đó ở màn workflow của khách. Lịch nhân viên tự tạo (không có `aiSource`) không hiện gì.
 */
import { Bot } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CHIP_SMALL_CLASS, CHIP_TONE_CLASS } from '@crm/lib/uiClasses';
import { buildCustomerWorkflowPath } from '@crm/workflows/links';
import type { AppointmentAiSource } from '@crm/types/crm';

interface AppointmentAiBadgeProps {
  customerId: string;
  aiSource?: AppointmentAiSource | null;
}

export const AppointmentAiBadge = ({ customerId, aiSource }: AppointmentAiBadgeProps) => {
  if (!aiSource) return null;
  return (
    <div data-testid="appointment-ai-badge" className="flex flex-wrap items-center gap-1.5">
      <span className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.purple}`}>
        <Bot size={12} aria-hidden="true" />
        Tạo bởi AI: {aiSource.tokenName}
      </span>
      <Link
        to={buildCustomerWorkflowPath(customerId, aiSource.nodeCode, aiSource.version)}
        className={`${CHIP_SMALL_CLASS} ${CHIP_TONE_CLASS.brand} hover:underline`}
        title="Mở nút hẹn gặp trong workflow của khách"
      >
        Nút {aiSource.nodeCode}
      </Link>
    </div>
  );
};

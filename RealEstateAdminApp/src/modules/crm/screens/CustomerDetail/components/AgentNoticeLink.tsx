import { Network } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useWorkflowNames } from '@crm/api';
import { buildCustomerWorkflowPath } from '@crm/workflows/links';
import type { CareLogWorkflowRef } from '@crm/workflows/types';

/** Tên gọi chung khi workflow thuộc người khác (backend chỉ cho chủ đọc tên workflow, nhật ký chỉ mang mã). */
const GENERIC_WORKFLOW_NAME = 'workflow';

/**
 * Liên kết "Xem nút N38 trên sơ đồ <tên workflow>" ở nhật ký `AGENT_NOTICE`, mở sơ đồ đúng nút và đúng bản nút đã được ghi.
 * Tách thành component riêng để chỉ nhật ký của agent mới cần tra tên workflow (nhật ký thường không phát sinh truy vấn nào).
 * Nhật ký chỉ mang `workflowId` (ObjectId), không phải mã dễ đọc: tên lấy từ danh sách workflow của người đang xem, không có thì dùng nhãn chung.
 */
export const AgentNoticeLink = ({ customerId, workflowRef }: { customerId: string; workflowRef: CareLogWorkflowRef }) => {
  const name = useWorkflowNames().get(workflowRef.workflowId) ?? GENERIC_WORKFLOW_NAME;
  return (
    <Link
      to={buildCustomerWorkflowPath(customerId, workflowRef.nodeCode, workflowRef.version)}
      className="inline-flex items-center gap-1 text-theme-xs font-medium text-brand-500 hover:underline dark:text-brand-400"
    >
      <Network size={12} aria-hidden="true" />
      Xem nút {workflowRef.nodeCode} trên sơ đồ {name}
    </Link>
  );
};

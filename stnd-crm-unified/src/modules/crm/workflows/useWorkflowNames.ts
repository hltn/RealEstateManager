/**
 * Tên workflow theo id, đọc từ store: danh sách khách chỉ mang `agentCare.workflowId` nên cần bảng tra để hiện nhãn "Đang watch · Simona".
 * Tên workflow đã hiển thị cho mọi người xem được khách (`getCustomerWorkflow`), nên tra ở đây không lộ thêm gì.
 */
import { useMemo } from 'react';
import { useCrmRawState } from '@crm/store/hooks';

export const useWorkflowNames = (): ReadonlyMap<string, string> => {
  const { workflows } = useCrmRawState();
  return useMemo(() => new Map(workflows.map((workflow) => [workflow.id, workflow.name])), [workflows]);
};

/** Rút gọn tên dài cho chỗ chật (chip trong bảng/thẻ); tên đầy đủ vẫn nằm ở `title`. */
export const shortenWorkflowName = (name: string, maxLength = 18): string => (name.length > maxLength ? `${name.slice(0, maxLength - 1).trimEnd()}…` : name);

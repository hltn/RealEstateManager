import type { ListGroup } from './crm';

/** Tab danh sách khách: 4 nhóm danh sách (C6) + "Tất cả". */
export type CustomerListTab = ListGroup | 'ALL';

/**
 * Bộ lọc danh sách khách (X3) — khớp query của `GET /crm/customers` (05 §2.3).
 * Mảng rỗng / chuỗi rỗng = không lọc theo tiêu chí đó.
 */
export interface CustomerFilters {
  q: string;
  listGroup: CustomerListTab;
  statusIds: string[];
  sourceIds: string[];
  projectIds: string[];
  areaIds: string[];
  /** Bất kỳ ai trong nhóm chăm sóc (phụ trách chính hoặc người hỗ trợ). */
  assigneeIds: string[];
  primaryAssigneeIds: string[];
  /** Mức tiến độ 0/25/50/75/100. */
  progress: number[];
  /** Khoảng ngày cập nhật cuối (khoá ngày VN "YYYY-MM-DD"). */
  updatedFrom: string;
  updatedTo: string;
  occupation: string;
  tagIds: string[];
}

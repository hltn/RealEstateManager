// Định danh màn hình module CRM (cấu trúc điều hướng, không chứa kiểu UI): dùng chung web và app di động.

/** 4 tab chính (bottom nav mobile + tab module ngang). */
export const MAIN_TABS = ['today', 'customers', 'appointments', 'reports'] as const;
export type MainTab = (typeof MAIN_TABS)[number];

/** Màn hình con của module CRM (cần khách hàng đang chọn hoặc là form). */
export const CRM_SUB_VIEWS = [
  'customer_detail',
  'create_customer',
  'edit_persona',
  'edit_investment',
  'create_appointment',
] as const;
export type CrmSubView = (typeof CRM_SUB_VIEWS)[number];

/** Màn chỉ dành cho Quản trị (tài liệu 02 §3: Cài đặt — danh mục, danh sách dự án, người dùng). */
export const ADMIN_ONLY_VIEWS = ['projects', 'settings'] as const;
export type AdminOnlyView = (typeof ADMIN_ONLY_VIEWS)[number];

/** Toàn bộ màn hình của module CRM. Mỗi ViewId ứng với 1 route `/crm/...` (xem `modules/crm/routes.ts`). */
export type ViewId = MainTab | CrmSubView | AdminOnlyView;

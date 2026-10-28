/**
 * Ánh xạ 2 chiều ViewId <-> URL của module CRM (react-router).
 * - Phần dựng URL (`buildCrmPath`, `buildCreateAppointmentPath`, parse query...) là mã thuần nằm ở @stnd/crm-core/routes.
 * - `matchCrmPath(pathname)` suy ra màn hiện tại + khách đang xem từ URL (nguồn sự thật duy nhất); cần react-router nên ở lại web.
 */
import { matchPath } from 'react-router-dom';
import { CRM_BASE_PATH, CRM_STATIC_PATH_BY_VIEW } from '@stnd/crm-core/routes';
import type { ViewId } from '@crm/types/app';

export * from '@stnd/crm-core/routes';

export interface CrmRouteMatch {
  view: ViewId;
  customerId: string | null;
}

/** Mẫu route theo thứ tự ưu tiên (route tĩnh như `/customers/new` phải đứng trước `/customers/:id`). */
const ROUTE_PATTERNS: { pattern: string; view: ViewId }[] = [
  ...(Object.entries(CRM_STATIC_PATH_BY_VIEW) as [ViewId, string][]).map(([view, pattern]) => ({ view, pattern })),
  { pattern: `${CRM_BASE_PATH}/customers/:customerId/persona`, view: 'edit_persona' },
  { pattern: `${CRM_BASE_PATH}/customers/:customerId/investment`, view: 'edit_investment' },
  { pattern: `${CRM_BASE_PATH}/customers/:customerId`, view: 'customer_detail' },
];

/** Suy ra màn CRM + id khách từ pathname; `null` nếu không phải route CRM. */
export const matchCrmPath = (pathname: string): CrmRouteMatch | null => {
  for (const { pattern, view } of ROUTE_PATTERNS) {
    const match = matchPath({ path: pattern, end: true }, pathname);
    if (match) {
      const customerId = match.params.customerId ? decodeURIComponent(match.params.customerId) : null;
      return { view, customerId };
    }
  }
  return null;
};

/** Đường dẫn con (tương đối với `/crm`) để khai báo `<Route>` trong App.tsx. */
export const CRM_CHILD_ROUTES = {
  today: 'today',
  customers: 'customers',
  createCustomer: 'customers/new',
  customerDetail: 'customers/:customerId',
  editPersona: 'customers/:customerId/persona',
  editInvestment: 'customers/:customerId/investment',
  appointments: 'appointments',
  createAppointment: 'appointments/new',
  reports: 'reports',
  projects: 'projects',
  settings: 'settings',
} as const;

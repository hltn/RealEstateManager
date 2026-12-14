/* oxlint-disable react/only-export-components -- file khai báo route (hàm dựng route + màn nạp lười), không phải component dùng lại */
/**
 * Route của menu cá nhân thuộc module CRM prototype: `/account/workflows` (Cài đặt workflow). Nằm ngoài `/crm` nên không bọc CrmProvider
 * (các hook CRM dùng store mặc định, cùng dữ liệu với `/crm`). Cùng cờ `isPrototypeEnabled` với `/crm`; tắt thì không có route.
 */
import { lazy, Suspense, type ReactElement } from 'react';
import { Navigate, Route } from 'react-router-dom';
import RoleGuard from '../../components/auth/RoleGuard';
import { UserRole } from '../../types/user';

const AccountWorkflowsScreen = lazy(() => import('./screens/AccountWorkflows'));

const LoadingFallback = () => <div role="status" className="p-6 text-theme-sm text-gray-500 dark:text-gray-400">Đang tải…</div>;

export const buildAccountWorkflowsRoute = (isEnabled: boolean): ReactElement | null =>
  isEnabled ? (
    <Route
      path="account/workflows"
      element={
        // Workflow là của vai trò CRM; EDITOR thuần không có.
        <RoleGuard allowedRoles={[UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF]} fallback={<Navigate to="/" replace />}>
          <Suspense fallback={<LoadingFallback />}>
            <AccountWorkflowsScreen />
          </Suspense>
        </RoleGuard>
      }
    />
  ) : null;

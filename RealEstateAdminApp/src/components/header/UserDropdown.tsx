import { useState } from "react";
import { Link } from "react-router-dom";
import { CRM_FEATURE_FLAGS } from "@crm/config/featureFlags";
import { Dropdown } from "../ui/dropdown/Dropdown";
import { useAuth } from "../../hooks/useAuth";
import { hasCrmRole, rolesOf } from "../../utils/userRoles";
import { ACCOUNT_AI_TOKENS_PATH, ACCOUNT_WORKFLOWS_PATH } from "@crm/workflows/links";
import { logout } from "../../api/auth.api";
import toast from "react-hot-toast";

/**
 * Dropdown thông tin user ở header. Hiển thị tên/email user đang đăng nhập
 * (lấy từ auth store) và nút đăng xuất hoạt động thật (gọi /auth/logout).
 */
export default function UserDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const { user, clearAuth } = useAuth();

  const toggleDropdown = () => setIsOpen(!isOpen);
  const closeDropdown = () => setIsOpen(false);

  const handleSignOut = async () => {
    try {
      await logout();
    } catch {
      // Logout idempotent — bỏ qua lỗi network, vẫn clear client state.
    } finally {
      clearAuth();
      toast.success("Đã đăng xuất.");
      window.location.href = "/login";
    }
  };

  const displayName = user?.displayName ?? "Tài khoản";
  // Hiển thị TẤT CẢ role của tài khoản (không chỉ role cao nhất).
  const roleLabel = rolesOf(user ?? {}).join(", ");
  const email = user?.email ?? "";
  const initial = displayName.charAt(0).toUpperCase();
  // Trang "Cài đặt thông báo" thuộc module CRM: chỉ hiện khi cờ CRM bật và tài khoản có vai trò CRM (EDITOR thuần bị backend chặn 403).
  const hasNotificationSettings = CRM_FEATURE_FLAGS.isPrototypeEnabled && hasCrmRole(user);
  // Token AI là của tài khoản có vai trò CRM (Admin/Manager/Staff); không phụ thuộc cờ module CRM vì chỉ gọi API token riêng.
  const hasAiTokens = hasCrmRole(user);

  return (
    <div className="relative">
      <button
        onClick={toggleDropdown}
        data-testid="user-menu-toggle"
        className="flex items-center text-gray-700 dropdown-toggle dark:text-gray-400"
      >
        <span className="mr-3 flex h-11 w-11 items-center justify-center overflow-hidden rounded-full bg-brand-500 text-sm font-semibold text-white">
          {initial}
        </span>
        <span className="block mr-1 font-medium text-theme-sm">{displayName}</span>
        <svg
          className={`stroke-gray-500 dark:stroke-gray-400 transition-transform duration-200 ${
            isOpen ? "rotate-180" : ""
          }`}
          width="18"
          height="20"
          viewBox="0 0 18 20"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M4.3125 8.65625L9 13.3437L13.6875 8.65625"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      <Dropdown
        isOpen={isOpen}
        onClose={closeDropdown}
        className="absolute right-0 mt-[17px] flex w-[260px] flex-col rounded-2xl border border-gray-200 bg-white p-3 shadow-theme-lg dark:border-gray-800 dark:bg-gray-dark"
      >
        <div>
          <span className="block font-medium text-gray-700 text-theme-sm dark:text-gray-400">
            {displayName}
          </span>
          <span className="mt-0.5 block text-theme-xs text-gray-500 dark:text-gray-400">
            {email}
          </span>
        </div>

        <ul className="flex flex-col gap-1 py-3 border-b border-gray-200 dark:border-gray-800">
          <li className="flex items-center gap-3 px-3 py-2 text-theme-sm text-gray-500 dark:text-gray-400">
            Vai trò: <span className="font-medium text-gray-700 dark:text-gray-300" data-testid="user-menu-roles">{roleLabel}</span>
          </li>
          {hasNotificationSettings && (
            <li>
              <Link
                to="/notification-settings"
                onClick={closeDropdown}
                data-testid="user-menu-notification-settings"
                className="flex items-center gap-3 px-3 py-2 font-medium text-gray-700 rounded-lg text-theme-sm hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-300"
              >
                Cài đặt thông báo
              </Link>
            </li>
          )}
          {/* Route /account/workflows nằm sau cờ CRM như /notification-settings nên link cũng theo cờ đó. */}
          {hasNotificationSettings && (
            <li>
              <Link
                to={ACCOUNT_WORKFLOWS_PATH}
                onClick={closeDropdown}
                data-testid="user-menu-workflows"
                className="flex items-center gap-3 px-3 py-2 font-medium text-gray-700 rounded-lg text-theme-sm hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-300"
              >
                Cài đặt workflow
              </Link>
            </li>
          )}
          {hasAiTokens && (
            <li>
              <Link
                to={ACCOUNT_AI_TOKENS_PATH}
                onClick={closeDropdown}
                data-testid="user-menu-ai-tokens"
                className="flex items-center gap-3 px-3 py-2 font-medium text-gray-700 rounded-lg text-theme-sm hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-300"
              >
                Token AI
              </Link>
            </li>
          )}
        </ul>
        <button
          onClick={handleSignOut}
          data-testid="user-menu-logout"
          className="flex items-center gap-3 px-3 py-2 mt-1 font-medium text-gray-700 rounded-lg group text-theme-sm hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-300"
        >
          <svg
            className="fill-gray-500 group-hover:fill-gray-700 dark:fill-gray-400 dark:group-hover:fill-gray-300"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M15.1007 19.247C14.6865 19.247 14.3507 18.9112 14.3507 18.497L14.3507 14.245H12.8507V18.497C12.8507 19.7396 13.8581 20.747 15.1007 20.747H18.5007C19.7434 20.747 20.7507 19.7396 20.7507 18.497L20.7507 5.49609C20.7507 4.25345 19.7433 3.24609 18.5007 3.24609H15.1007C13.8581 3.24609 12.8507 4.25345 12.8507 5.49609V9.74501L14.3507 9.74501V5.49609C14.3507 5.08188 14.6865 4.74609 15.1007 4.74609L18.5007 4.74609C18.9149 4.74609 19.2507 5.08188 19.2507 5.49609L19.2507 18.497C19.2507 18.9112 18.9149 19.247 18.5007 19.247H15.1007ZM3.25073 11.9984C3.25073 12.2144 3.34204 12.4091 3.48817 12.546L8.09483 17.1556C8.38763 17.4485 8.86251 17.4487 9.15549 17.1559C9.44848 16.8631 9.44863 16.3882 9.15583 16.0952L5.81116 12.7484L16.0007 12.7484C16.4149 12.7484 16.7507 12.4127 16.7507 11.9984C16.7507 11.5842 16.4149 11.2484 16.0007 11.2484L5.81528 11.2484L9.15585 7.90554C9.44864 7.61255 9.44847 7.13767 9.15547 6.84488C8.86248 6.55209 8.3876 6.55226 8.09481 6.84525L3.52309 11.4202C3.35673 11.5577 3.25073 11.7657 3.25073 11.9984Z"
              fill=""
            />
          </svg>
          Đăng xuất
        </button>
      </Dropdown>
    </div>
  );
}

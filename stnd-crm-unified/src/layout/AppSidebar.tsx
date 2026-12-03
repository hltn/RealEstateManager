import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Logo from "../images/logo/logo.png";

// Assume these icons are imported from an icon library
import {
  CalenderIcon,
  ChevronDownIcon,
  HorizontaLDots,
  ListIcon,
  PieChartIcon,
  PlugInIcon,
  ShootingStarIcon,
  TableIcon,
  UserCircleIcon,
  UserIcon,
  DocsIcon,
  FileIcon,
  GroupIcon,
} from "../icons";
// [Prototype] Submenu module Quản lý khách hàng (CRM)
import { CRM_FEATURE_FLAGS } from "@crm/config/featureFlags";
import { CRM_MENU_NAME, useCrmSidebarSubItems, withCrmMenu } from "@crm/navigation";
import { CRM_BASE_PATH } from "@crm/routes";

const ChevronDownIconAny = ChevronDownIcon as any;
const HorizontaLDotsAny = HorizontaLDots as any;

import { useSidebar } from "../context/SidebarContext";
import SidebarWidget from "./SidebarWidget";
import PendingProposalsBadge from "./PendingProposalsBadge";
import { useAuth } from "../hooks/useAuth";
import { hasAnyRole, hasCrmRole, isCrmOnlyAccount } from "../utils/userRoles";

type NavItem = {
  name: string;
  icon: React.ReactNode;
  path?: string;
  /** Hiện huy hiệu số đề xuất AI đang chờ cạnh tên mục. */
  showPendingProposals?: boolean;
  subItems?: { name: string; path: string; pro?: boolean; new?: boolean }[];
};

const navItems: NavItem[] = [
  // [Prototype] Module CRM — mục đầu menu, submenu trỏ các route /crm/*
  {
    icon: <GroupIcon />,
    name: "Quản lý khách hàng",
    // Mục con CRM tính theo vai trò người dùng CRM hiện tại (xem `mainItems` trong component).
    subItems: [],
  },
  {
    icon: <ListIcon />,
    name: "Raw Articles",
    // [Prototype] `/` chuyển về /crm/today nên Raw Articles nằm ở /raw-articles.
    path: "/raw-articles",
  },
  {
    icon: <TableIcon />,
    name: "Manage WP",
    path: "/manage-wp",
  },
  {
    icon: <PieChartIcon />,
    name: "Phân tích thị trường",
    path: "/market-analysis-workflow",
  },
  {
    icon: <UserCircleIcon />,
    name: "Sources",
    path: "/sources",
  },
];

/** Mục của nhân viên CRM (ADMIN/MANAGER/STAFF), không nằm trong `adminItems` vì MANAGER/STAFF không thấy nhóm đó. */
const proposalsItem: NavItem = {
  icon: <ShootingStarIcon />,
  name: "Đề xuất của AI",
  path: "/agent-proposals",
  showPendingProposals: true,
};

const othersItems: NavItem[] = [];

/** AI Prompt Config được cả ADMIN và EDITOR sử dụng. */
const promptConfigItems: NavItem[] = [
  {
    icon: <DocsIcon />,
    name: "AI Prompt Config",
    path: "/ai-prompt-config",
  },
];

const adminItems: NavItem[] = [
  {
    icon: <PlugInIcon />,
    name: "AI Config",
    path: "/ai-config",
  },
  {
    icon: <FileIcon />,
    name: "Knowledge Articles",
    subItems: [
      { name: "Articles", path: "/knowledge-articles" },
      { name: "Config", path: "/knowledge-config" },
      { name: "Cron & Logs", path: "/knowledge-cron" },
    ],
  },
  {
    icon: <DocsIcon />,
    name: "Request Logs",
    path: "/external-logs",
  },
  {
    icon: <CalenderIcon />,
    name: "Cronjob",
    path: "/cronjob",
  },
  {
    icon: <UserIcon />,
    name: "Quản lý tài khoản",
    path: "/users",
  },
  {
    icon: <PlugInIcon />,
    name: "Tài khoản AI",
    path: "/agent-credentials",
  },
];

const AppSidebar: React.FC = () => {
  const { isExpanded, isMobileOpen, isHovered, setIsHovered } = useSidebar();
  const location = useLocation();
  const { user } = useAuth();
  const isAdmin = hasAnyRole(user, ["ADMIN"]);
  // [Prototype] Submenu CRM ẩn mục không đủ quyền (Báo cáo: Quản lý/Quản trị; Dự án, Cài đặt: Quản trị).
  const crmSubItems = useCrmSidebarSubItems();
  // MANAGER/STAFF chỉ dùng CRM; EDITOR không có quyền CRM (backend 403) -> ẩn mục tương ứng (UX; backend mới là nguồn sự thật).
  // Quyền là HỢP của mọi role: STAFF+EDITOR thấy cả CRM lẫn tin tức; chỉ khi KHÔNG có role nào của phía kia mới ẩn.
  const isCrmOnlyRole = isCrmOnlyAccount(user);
  const isEditor = hasAnyRole(user, ["EDITOR"]) && !hasCrmRole(user);
  const hasCrmAccess = hasCrmRole(user);
  const mainItems = useMemo(() => {
    const items = withCrmMenu(navItems, crmSubItems, CRM_FEATURE_FLAGS.isPrototypeEnabled).filter((item) =>
      isCrmOnlyRole ? item.name === CRM_MENU_NAME : isEditor ? item.name !== CRM_MENU_NAME : true,
    );
    if (!hasCrmAccess) return items;
    // Đặt ngay sau menu CRM để nhân viên thấy huy hiệu mà không phải cuộn; mục này đứng sau nên không làm lệch chỉ số submenu.
    const crmIndex = items.findIndex((item) => item.name === CRM_MENU_NAME);
    return [...items.slice(0, crmIndex + 1), proposalsItem, ...items.slice(crmIndex + 1)];
  }, [crmSubItems, isCrmOnlyRole, isEditor, hasCrmAccess]);
  const canManagePrompts = hasAnyRole(user, ["ADMIN", "EDITOR"]);

  const [openSubmenu, setOpenSubmenu] = useState<{
    type: "main" | "others";
    index: number;
  } | null>(null);
  const [subMenuHeight, setSubMenuHeight] = useState<Record<string, number>>(
    {}
  );
  const subMenuRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // const isActive = (path: string) => location.pathname === path;
  // [Prototype] Hỗ trợ submenu CRM: route con /crm/customers/:id cũng sáng mục /crm/customers
  const isActive = useCallback(
    (path: string) => {
      if (location.pathname === path) return true;
      // CRM submenu: sáng cả khi ở màn con (vd /crm/customers/:id -> /crm/customers)
      if (path.startsWith(CRM_BASE_PATH)) {
        return location.pathname.startsWith(path);
      }
      return false;
    },
    [location.pathname]
  );

  useEffect(() => {
    let submenuMatched = false;
    ["main", "others"].forEach((menuType) => {
      const items = menuType === "main" ? mainItems : othersItems;
      items.forEach((nav, index) => {
        if (nav.subItems) {
          nav.subItems.forEach((subItem) => {
            if (isActive(subItem.path)) {
              setOpenSubmenu({
                type: menuType as "main" | "others",
                index,
              });
              submenuMatched = true;
            }
          });
        }
      });
    });

    if (!submenuMatched) {
      setOpenSubmenu(null);
    }
  }, [location, isActive, mainItems]);

  useEffect(() => {
    if (openSubmenu !== null) {
      const key = `${openSubmenu.type}-${openSubmenu.index}`;
      if (subMenuRefs.current[key]) {
        setSubMenuHeight((prevHeights) => ({
          ...prevHeights,
          [key]: subMenuRefs.current[key]?.scrollHeight || 0,
        }));
      }
    }
  }, [openSubmenu]);

  const handleSubmenuToggle = (index: number, menuType: "main" | "others") => {
    setOpenSubmenu((prevOpenSubmenu) => {
      if (
        prevOpenSubmenu &&
        prevOpenSubmenu.type === menuType &&
        prevOpenSubmenu.index === index
      ) {
        return null;
      }
      return { type: menuType, index };
    });
  };

  const renderMenuItems = (items: NavItem[], menuType: "main" | "others") => (
    <ul className="flex flex-col gap-4">
      {items.map((nav, index) => (
        <li key={nav.name}>
          {nav.subItems ? (
            <button
              onClick={() => handleSubmenuToggle(index, menuType)}
              className={`menu-item group ${
                openSubmenu?.type === menuType && openSubmenu?.index === index
                  ? "menu-item-active"
                  : "menu-item-inactive"
              } cursor-pointer ${
                !isExpanded && !isHovered
                  ? "lg:justify-center"
                  : "lg:justify-start"
              }`}
            >
              <span
                className={`menu-item-icon-size  ${
                  openSubmenu?.type === menuType && openSubmenu?.index === index
                    ? "menu-item-icon-active"
                    : "menu-item-icon-inactive"
                }`}
              >
                {nav.icon}
              </span>
              {(isExpanded || isHovered || isMobileOpen) && (
                <span className="menu-item-text">{nav.name}</span>
              )}
              {(isExpanded || isHovered || isMobileOpen) && (
                <ChevronDownIconAny
                  className={`ml-auto w-5 h-5 transition-transform duration-200 ${
                    openSubmenu?.type === menuType &&
                    openSubmenu?.index === index
                      ? "rotate-180 text-brand-500"
                      : ""
                  }`}
                />
              )}
            </button>
          ) : (
            nav.path && (
              <Link
                to={nav.path}
                className={`menu-item group ${
                  isActive(nav.path) ? "menu-item-active" : "menu-item-inactive"
                }`}
              >
                <span
                  className={`menu-item-icon-size ${
                    isActive(nav.path)
                      ? "menu-item-icon-active"
                      : "menu-item-icon-inactive"
                  }`}
                >
                  {nav.icon}
                </span>
                {(isExpanded || isHovered || isMobileOpen) && (
                  <span className="menu-item-text">{nav.name}</span>
                )}
                {nav.showPendingProposals && (isExpanded || isHovered || isMobileOpen) && <PendingProposalsBadge />}
              </Link>
            )
          )}
          {nav.subItems && (isExpanded || isHovered || isMobileOpen) && (
            <div
              ref={(el) => {
                subMenuRefs.current[`${menuType}-${index}`] = el;
              }}
              className="overflow-hidden transition-all duration-300"
              style={{
                height:
                  openSubmenu?.type === menuType && openSubmenu?.index === index
                    ? `${subMenuHeight[`${menuType}-${index}`]}px`
                    : "0px",
              }}
            >
              <ul className="mt-2 space-y-1 ml-9">
                {nav.subItems.map((subItem) => (
                  <li key={subItem.name}>
                    <Link
                      to={subItem.path}
                      className={`menu-dropdown-item ${
                        isActive(subItem.path)
                          ? "menu-dropdown-item-active"
                          : "menu-dropdown-item-inactive"
                      }`}
                    >
                      {subItem.name}
                      <span className="flex items-center gap-1 ml-auto">
                        {subItem.new && (
                          <span
                            className={`ml-auto ${
                              isActive(subItem.path)
                                ? "menu-dropdown-badge-active"
                                : "menu-dropdown-badge-inactive"
                            } menu-dropdown-badge`}
                          >
                            new
                          </span>
                        )}
                        {subItem.pro && (
                          <span
                            className={`ml-auto ${
                              isActive(subItem.path)
                                ? "menu-dropdown-badge-active"
                                : "menu-dropdown-badge-inactive"
                            } menu-dropdown-badge`}
                          >
                            pro
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <aside
      className={`fixed mt-16 flex flex-col lg:mt-0 top-0 px-5 left-0 bg-white dark:bg-gray-900 dark:border-gray-800 text-gray-900 h-screen transition-all duration-300 ease-in-out z-50 border-r border-gray-200 
        ${
          isExpanded || isMobileOpen
            ? "w-[290px]"
            : isHovered
            ? "w-[290px]"
            : "w-[90px]"
        }
        ${isMobileOpen ? "translate-x-0" : "-translate-x-full"}
        lg:translate-x-0`}
      onMouseEnter={() => !isExpanded && setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className="py-8 flex justify-center">
        <Link to="/">
          {isExpanded || isHovered || isMobileOpen ? (
            <>
              <img
                className="dark:hidden"
                src={Logo}
                alt="Logo"
                width={60}
              />
              <img
                className="hidden dark:block"
                src={Logo}
                alt="Logo"
                width={60}
              />
            </>
          ) : (
            <img
              src={Logo}
              alt="Logo"
              width={32}
            />
          )}
        </Link>
      </div>
      <div className="flex flex-col overflow-y-auto duration-300 ease-linear no-scrollbar">
        <nav className="mb-6">
          <div className="flex flex-col gap-4">
            <div>
              <h2
                className={`mb-4 text-xs uppercase flex leading-[20px] text-gray-400 ${
                  !isExpanded && !isHovered
                    ? "lg:justify-center"
                    : "justify-start"
                }`}
              >
                {isExpanded || isHovered || isMobileOpen ? (
                  "Menu"
                ) : (
                  <HorizontaLDotsAny className="size-6" />
                )}
              </h2>
              {renderMenuItems(mainItems, "main")}
              {canManagePrompts && (
                <div className="pt-4 border-t border-gray-100 dark:border-gray-800">
                  {renderMenuItems(promptConfigItems, "main")}
                </div>
              )}
              {isAdmin && (
                <div className="pt-4 border-t border-gray-100 dark:border-gray-800">
                  {renderMenuItems(adminItems, "main")}
                </div>
              )}
            </div>
          </div>
        </nav>
        {isExpanded || isHovered || isMobileOpen ? <SidebarWidget /> : null}
      </div>
    </aside>
  );
};

export default AppSidebar;

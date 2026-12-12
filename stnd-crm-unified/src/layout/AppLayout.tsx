import { SidebarProvider, useSidebar } from "../context/SidebarContext";
import { AnalyzeJobProvider } from "../context/AnalyzeJobContext";
import { MarketAnalysisJobProvider } from "../context/MarketAnalysisJobContext";
import { MarketAnalysisWorkflowJobProvider } from "../context/MarketAnalysisWorkflowJobContext";
import { ManageWpStatusProvider } from "../context/ManageWpStatusContext";
import { BulkCrawlJobProvider } from "../context/BulkCrawlJobContext";
import { ManualCrawlJobProvider } from "../context/ManualCrawlJobContext";
import { GoogleDriveAuthProvider } from "../context/GoogleDriveAuthContext";
import { Outlet } from "react-router-dom";
import AppHeader from "./AppHeader";
import Backdrop from "./Backdrop";
import AppSidebar from "./AppSidebar";

const LayoutContent: React.FC = () => {
  const { isExpanded, isHovered, isMobileOpen } = useSidebar();

  return (
    <div className="min-h-screen xl:flex">
      {/* Skip link: người dùng bàn phím/đọc màn hình nhảy thẳng vào nội dung, khỏi Tab qua cả sidebar và header ở mọi trang. Chỉ hiện khi nhận tiêu điểm. Tự focus `main` thay vì dựa vào neo `#` vì router có thể nuốt hash. */}
      <a
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100000] focus:rounded-lg focus:bg-brand-500 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:shadow-theme-lg"
      >
        Bỏ qua đến nội dung chính
      </a>
      <div>
        <AppSidebar />
        <Backdrop />
      </div>
      {/* [Prototype] thêm `min-w-0`: flex item mặc định `min-width: auto` nên bảng rộng (min-w-[...]) đẩy cả trang tràn ngang ở >= xl. */}
      <div
        className={`min-w-0 flex-1 transition-all duration-300 ease-in-out ${
          isExpanded || isHovered ? "lg:ml-[290px]" : "lg:ml-[90px]"
        } ${isMobileOpen ? "ml-0" : ""}`}
      >
        <AppHeader />
        <main id="main-content" tabIndex={-1} className="p-4 mx-auto max-w-(--breakpoint-2xl) outline-none md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

const AppLayout: React.FC = () => {
  return (
    <SidebarProvider>
      <AnalyzeJobProvider>
        <ManageWpStatusProvider>
          <MarketAnalysisJobProvider>
            <MarketAnalysisWorkflowJobProvider>
              <BulkCrawlJobProvider>
                <ManualCrawlJobProvider>
                  <GoogleDriveAuthProvider>
                    <LayoutContent />
                  </GoogleDriveAuthProvider>
                </ManualCrawlJobProvider>
              </BulkCrawlJobProvider>
            </MarketAnalysisWorkflowJobProvider>
          </MarketAnalysisJobProvider>
        </ManageWpStatusProvider>
      </AnalyzeJobProvider>
    </SidebarProvider>
  );
};

export default AppLayout;

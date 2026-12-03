import { createResponsiveScreen } from '../createResponsiveScreen';
import { PendingProposalsNotice } from './PendingProposalsNotice';

/** Biến thể desktop/mobile theo useIsMobile (lazy-load từng biến thể). */
const ResponsiveCustomerDetail = createResponsiveScreen(
  {
    desktop: () => import('./CustomerDetail.desktop'),
    mobile: () => import('./CustomerDetail.mobile'),
  },
  'CustomerDetailScreen',
);

/** Màn "customer_detail": báo đề xuất AI đang chờ (nếu có) phía trên, rồi tới màn chi tiết khách. */
export const CustomerDetailScreen: React.FC = () => (
  <>
    <PendingProposalsNotice />
    <ResponsiveCustomerDetail />
  </>
);

export default CustomerDetailScreen;

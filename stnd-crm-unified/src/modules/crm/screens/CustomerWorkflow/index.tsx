import { createResponsiveScreen } from '../createResponsiveScreen';

/** Màn "customer_workflow": sơ đồ workflow của một khách; chọn biến thể desktop/mobile theo useIsMobile (lazy-load từng biến thể). */
export const CustomerWorkflowRouteScreen = createResponsiveScreen(
  {
    desktop: () => import('./CustomerWorkflow.desktop'),
    mobile: () => import('./CustomerWorkflow.mobile'),
  },
  'CustomerWorkflowScreen',
);

export default CustomerWorkflowRouteScreen;

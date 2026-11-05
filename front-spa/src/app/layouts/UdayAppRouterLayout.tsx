import { UdayAppPageLayout } from "@uday-tt/front/components/apps/UdayAppPageLayout";
import { Outlet } from "react-router-dom";

export function UdayAppRouterLayout() {
  return (
    <UdayAppPageLayout>
      <Outlet />
    </UdayAppPageLayout>
  );
}

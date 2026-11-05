import { SpaceLayout } from "@uday-tt/front/components/spaces/SpaceLayout";
import { Outlet } from "react-router-dom";

export function SpaceRouterLayout() {
  return (
    <SpaceLayout>
      <Outlet />
    </SpaceLayout>
  );
}

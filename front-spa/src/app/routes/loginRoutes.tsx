import { AuthenticatedPage } from "@spa/app/layouts/AuthenticatedPage";
import { UnauthenticatedPage } from "@spa/app/layouts/UnauthenticatedPage";
import { withSuspense } from "@spa/app/routes/withSuspense";
import config from "@uday-tt/front/lib/api/config";
import type { RouteObject } from "react-router-dom";

const JoinPage = withSuspense(
  () => import("@uday-tt/front/components/pages/onboarding/JoinPage"),
  "JoinPage"
);
const LoginErrorPage = withSuspense(
  () => import("@uday-tt/front/components/pages/onboarding/LoginErrorPage"),
  "LoginErrorPage"
);
const InviteChoosePage = withSuspense(
  () => import("@uday-tt/front/components/pages/onboarding/InviteChoosePage"),
  "InviteChoosePage"
);
const NoWorkspacePage = withSuspense(
  () => import("@uday-tt/front/components/pages/onboarding/NoWorkspacePage"),
  "NoWorkspacePage"
);
const SsoEnforcedPage = withSuspense(
  () => import("@uday-tt/front/components/pages/SsoEnforcedPage"),
  "SsoEnforcedPage"
);
const SignInPage = withSuspense(
  () => import("@uday-tt/front/components/pages/onboarding/SignInPage"),
  "SignInPage"
);

// Redirect /logout to the API server's WorkOS logout endpoint
function LogoutRedirect() {
  window.location.replace(`${config.getApiBaseUrl()}/api/workos/logout`);
  return null;
}

// Authenticated routes (outside workspace scope)
export const loginAuthenticatedRoutes: RouteObject[] = [
  {
    element: <AuthenticatedPage />,
    children: [
      { path: "/invite-choose", element: <InviteChoosePage /> },
      { path: "/no-workspace", element: <NoWorkspacePage /> },
      { path: "/sso-enforced", element: <SsoEnforcedPage /> },
    ],
  },
  { path: "/logout", element: <LogoutRedirect /> },
];

// Unauthenticated routes
export const loginUnauthenticatedRoutes: RouteObject[] = [
  {
    element: <UnauthenticatedPage />,
    children: [
      { path: "/w/:wId/join", element: <JoinPage /> },
      { path: "/login-error", element: <LoginErrorPage /> },
      { path: "/signin", element: <SignInPage /> },
      { path: "/signup", element: <SignInPage /> },
    ],
  },
];

import { GlobalErrorFallback } from "@spa/app/components/GlobalErrorFallback";
import { RootRouterLayout } from "@spa/app/layouts/RootRouterLayout";
import { PostHogTracker } from "@uday-tt/front/components/app/PostHogTracker";
import { ErrorBoundary } from "@uday-tt/front/components/error_boundary/ErrorBoundary";
import { SharedFilePage } from "@uday-tt/front/components/pages/share/SharedFilePage";
import { SharedFramePage } from "@uday-tt/front/components/pages/share/SharedFramePage";
import { ShareOgPage } from "@uday-tt/front/components/pages/share/ShareOgPage";
import { RegionProvider } from "@uday-tt/front/lib/auth/RegionContext";
import { FetcherProvider } from "@uday-tt/front/lib/swr/FetcherContext";
import { fetcher, fetcherWithBody } from "@uday-tt/front/lib/swr/fetcher";
import { createBrowserRouter, RouterProvider } from "react-router-dom";

const router = createBrowserRouter(
  [
    {
      element: <RootRouterLayout />,
      errorElement: <GlobalErrorFallback />,
      children: [
        // Frame: /share/frame/:token
        {
          path: "/share/frame/:token",
          element: <SharedFramePage />,
        },
        // File: /share/file/:token (redirects to frame)
        {
          path: "/share/file/:token",
          element: <SharedFilePage />,
        },
        // OG card: /share/og/:wId, rendered by Gotenberg for og:image generation
        {
          path: "/share/og/:wId",
          element: <ShareOgPage />,
        },
      ],
    },
  ],
  {
    basename: import.meta.env?.VITE_BASE_PATH ?? "",
  }
);

export default function ShareApp() {
  return (
    <RegionProvider>
      <FetcherProvider fetcher={fetcher} fetcherWithBody={fetcherWithBody}>
        <PostHogTracker>
          <ErrorBoundary fallback={<GlobalErrorFallback />}>
            <RouterProvider router={router} />
          </ErrorBoundary>
        </PostHogTracker>
      </FetcherProvider>
    </RegionProvider>
  );
}

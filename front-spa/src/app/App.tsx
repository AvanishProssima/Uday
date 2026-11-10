import { GlobalErrorFallback } from "@spa/app/components/GlobalErrorFallback";
import { AppReadyProvider } from "@spa/app/contexts/AppReadyContext";
import { routes } from "@spa/app/routes";
import { ReactRouterLinkWrapper } from "@spa/lib/ReactRouterLinkWrapper";
import { PostHogTracker } from "@uday-tt/front/components/app/PostHogTracker";
import { RootLayout } from "@uday-tt/front/components/app/RootLayout";
import { ErrorBoundary } from "@uday-tt/front/components/error_boundary/ErrorBoundary";
import { RegionProvider } from "@uday-tt/front/lib/auth/RegionContext";
import { FetcherProvider } from "@uday-tt/front/lib/swr/FetcherContext";
import { fetcher, fetcherWithBody } from "@uday-tt/front/lib/swr/fetcher";
import { SparkleContext } from "@uday-tt/sparkle";
import { useMemo } from "react";
import { createBrowserRouter, RouterProvider } from "react-router-dom";

const router = createBrowserRouter(routes, {
  basename: import.meta.env?.VITE_BASE_PATH ?? "",
});

export default function App() {
  const sparkleContextValue = useMemo(
    () => ({ components: { link: ReactRouterLinkWrapper } }),
    []
  );

  return (
    <AppReadyProvider>
      <RegionProvider>
        <FetcherProvider fetcher={fetcher} fetcherWithBody={fetcherWithBody}>
          <PostHogTracker authenticated>
            <SparkleContext.Provider value={sparkleContextValue}>
              <RootLayout>
                <ErrorBoundary fallback={<GlobalErrorFallback />}>
                  <RouterProvider router={router} />
                </ErrorBoundary>
              </RootLayout>
            </SparkleContext.Provider>
          </PostHogTracker>
        </FetcherProvider>
      </RegionProvider>
    </AppReadyProvider>
  );
}

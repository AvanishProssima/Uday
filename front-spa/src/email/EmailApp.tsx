import { GlobalErrorFallback } from "@spa/app/components/GlobalErrorFallback";
import { ErrorBoundary } from "@uday-tt/front/components/error_boundary/ErrorBoundary";
import { ValidationPage } from "@uday-tt/front/components/pages/email/ValidationPage";
import { RegionProvider } from "@uday-tt/front/lib/auth/RegionContext";

export default function EmailApp() {
  return (
    <RegionProvider>
      <ErrorBoundary fallback={<GlobalErrorFallback />}>
        <ValidationPage />
      </ErrorBoundary>
    </RegionProvider>
  );
}

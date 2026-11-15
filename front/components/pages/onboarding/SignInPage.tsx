import { UdayLogoSquare } from "@app/components/UdayBrand";
import { useDocumentTitle } from "@app/hooks/useDocumentTitle";
import config from "@app/lib/api/config";
import { clientFetch } from "@app/lib/egress/client";
import { useAppRouter, useSearchParam } from "@app/lib/platform";
import { PRODUCT_NAME } from "@app/lib/product";
import {
  Button,
  GithubLogo,
  GoogleLogo,
  Hoverable,
  Icon,
  Page,
  Spinner,
} from "@uday-tt/sparkle";
import type { SVGProps } from "react";
import { useEffect, useState } from "react";

// Local Zoho glyph: sparkle's platform registry also gained a ZohoLogo, but
// keeping the sign-in page self-contained avoids coupling the screen to a
// sparkle dist rebuild. Swap for the official wordmark asset if brand
// review requires it.
const SvgZoho = (props: SVGProps<SVGSVGElement>) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="1em"
    height="1em"
    fill="none"
    viewBox="0 0 24 24"
    {...props}
  >
    <path fill="#E42527" d="M4 4h16v3.6l-8.4 8.8H20V20H4v-3.6l8.4-8.8H4V4z" />
  </svg>
);

// Providers the sign-in screen offers. Must stay in sync with the API's
// `resolveLoginProviderParams` allowlist (front-api/routes/workos/[action].ts)
// — "GoogleOAuth"/"GitHubOAuth" are the WorkOS API's canonical values
// (live-verified to 302 straight to Google/GitHub once social auth is
// enabled in the WorkOS dashboard).
export type SignInProvider = "GoogleOAuth" | "GitHubOAuth" | "Zoho" | "authkit";

export function buildSignInUrl({
  provider,
  screenHint,
  returnTo,
  utmParams,
}: {
  provider: SignInProvider;
  screenHint?: "sign-up" | "sign-in";
  returnTo?: string | null;
  utmParams?: Record<string, string>;
}): string {
  const params = new URLSearchParams({ provider });
  if (returnTo) {
    params.set("returnTo", returnTo);
  }
  if (screenHint) {
    params.set("screenHint", screenHint);
  }
  // Marketing links land on /signin with utm_* params; forward them so
  // performLogin's attribution (extractUTMParams) still sees them.
  if (utmParams) {
    for (const [key, value] of Object.entries(utmParams)) {
      params.set(key, value);
    }
  }
  return `${config.getApiBaseUrl()}/api/workos/login?${params.toString()}`;
}

// Pull utm_* params from the current route's query. Values other than plain
// strings (rare, repeated params) are skipped — attribution only needs one.
function collectUtmParams(
  query: Record<string, string | string[] | undefined>
): Record<string, string> {
  const utmParams: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith("utm_") && typeof value === "string") {
      utmParams[key] = value;
    }
  }
  return utmParams;
}

export function SignInPage() {
  const router = useAppRouter();
  const returnTo = useSearchParam("returnTo");
  const isSignUp = router.asPath.startsWith("/signup");
  // null = still asking the server whether the screen should exist. The
  // flag is runtime (GET /api/login-screen ← LOGIN_SCREEN_ENABLED), so
  // toggling the feature never needs an SPA re-upload.
  const [screenEnabled, setScreenEnabled] = useState<boolean | null>(null);

  useDocumentTitle(
    isSignUp
      ? `${PRODUCT_NAME} - Create your account`
      : `${PRODUCT_NAME} - Sign in`
  );

  useEffect(() => {
    let cancelled = false;
    clientFetch("/api/login-screen")
      .then(async (r) => {
        const body = (await r.json().catch(() => null)) as {
          enabled?: boolean;
        } | null;
        if (cancelled) {
          return;
        }
        if (body?.enabled === false) {
          // Kill switch off: previous UX — straight to the WorkOS-hosted
          // login (email path), preserving the deep link and sign-up hint.
          window.location.replace(
            buildSignInUrl({
              provider: "authkit",
              ...(isSignUp ? { screenHint: "sign-up" as const } : {}),
              ...(returnTo ? { returnTo } : {}),
            })
          );
        } else {
          setScreenEnabled(true);
        }
      })
      .catch(() => {
        // Availability-first: an unreachable check must not lock users out.
        if (!cancelled) {
          setScreenEnabled(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isSignUp, returnTo]);

  const goToProvider = (provider: SignInProvider) => {
    window.location.href = buildSignInUrl({
      provider,
      ...(isSignUp ? { screenHint: "sign-up" as const } : {}),
      ...(returnTo ? { returnTo } : {}),
      utmParams: collectUtmParams(router.query),
    });
  };

  if (screenEnabled === null) {
    return (
      <Page>
        <div className="flex h-dvh items-center justify-center">
          <Spinner />
        </div>
      </Page>
    );
  }

  return (
    <Page>
      <div className="flex h-dvh flex-col items-center justify-center gap-8 px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <Icon visual={UdayLogoSquare} size="lg" />
          <h1 className="text-3xl font-bold text-foreground">
            {isSignUp ? "Create your account" : "Welcome back"}
          </h1>
          <p className="max-w-md text-muted-foreground">
            {PRODUCT_NAME} is your AI workspace — agents, connections and
            automations for your team.
          </p>
        </div>

        <div className="flex w-full max-w-sm flex-col gap-3">
          <Button
            variant="outline"
            size="md"
            label="Continue with Google"
            icon={GoogleLogo}
            onClick={() => goToProvider("GoogleOAuth")}
          />
          <Button
            variant="outline"
            size="md"
            label="Continue with GitHub"
            icon={GithubLogo}
            onClick={() => goToProvider("GitHubOAuth")}
          />
          {config.isZohoLoginEnabled() && (
            <Button
              variant="outline"
              size="md"
              label="Continue with Zoho"
              icon={SvgZoho}
              onClick={() => goToProvider("Zoho")}
            />
          )}

          <div className="flex items-center gap-3 py-1">
            <div className="h-px flex-1 bg-border" />
            <span className="text-xs text-muted-foreground">or</span>
            <div className="h-px flex-1 bg-border" />
          </div>

          <Button
            variant="primary"
            size="md"
            label="Continue with email"
            onClick={() => goToProvider("authkit")}
          />
        </div>

        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            {isSignUp ? "Already have an account?" : `New to ${PRODUCT_NAME}?`}
            <Button
              variant="ghost"
              size="xs"
              label={isSignUp ? "Sign in" : "Sign up"}
              onClick={() => void router.push(isSignUp ? "/signin" : "/signup")}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            By continuing, you accept {PRODUCT_NAME}'s{" "}
            <Hoverable
              href="https://uday.prossimatech.com/terms"
              variant="highlight"
              target="_blank"
            >
              terms and conditions
            </Hoverable>
            .
          </p>
        </div>
      </div>
    </Page>
  );
}

export default SignInPage;

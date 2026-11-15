import { render, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSignInUrl, SignInPage } from "./SignInPage";

let zohoLoginEnabled = false;
let loginScreenEnabled = true;
let loginScreenFails = false;

vi.mock("@app/lib/egress/client", () => ({
  clientFetch: async () => {
    if (loginScreenFails) {
      throw new Error("network down");
    }
    return { json: async () => ({ enabled: loginScreenEnabled }) };
  },
}));

vi.mock("@app/lib/api/config", () => ({
  default: {
    getApiBaseUrl: () => "https://api.test",
    isZohoLoginEnabled: () => zohoLoginEnabled,
  },
}));

vi.mock("@app/hooks/useDocumentTitle", () => ({
  useDocumentTitle: () => {},
}));

vi.mock("@app/lib/product", () => ({
  PRODUCT_NAME: "Uday",
}));

vi.mock("@app/components/UdayBrand", () => ({
  UdayLogoSquare: () => null,
}));

vi.mock("@app/lib/platform", () => ({
  useAppRouter: () => ({
    asPath: window.location.pathname + window.location.search,
    query: Object.fromEntries(
      new URLSearchParams(window.location.search).entries()
    ),
    push: vi.fn(),
  }),
  useSearchParam: (name: string) =>
    new URLSearchParams(window.location.search).get(name),
}));

vi.mock("@uday-tt/sparkle", () => ({
  Button: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
  GithubLogo: () => null,
  GoogleLogo: () => null,
  Hoverable: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
  Icon: () => null,
  Page: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Spinner: () => <div role="status" />,
}));

describe("buildSignInUrl", () => {
  it("provider only, by default", () => {
    expect(buildSignInUrl({ provider: "GoogleOAuth" })).toBe(
      "https://api.test/api/workos/login?provider=GoogleOAuth"
    );
  });

  it("forwards returnTo (deep-link restore) and the sign-up hint", () => {
    expect(
      buildSignInUrl({
        provider: "authkit",
        screenHint: "sign-up",
        returnTo: "/w/abc/conversation/xyz",
      })
    ).toBe(
      "https://api.test/api/workos/login?provider=authkit&returnTo=%2Fw%2Fabc%2Fconversation%2Fxyz&screenHint=sign-up"
    );
  });

  it("carries utm attribution through to the login route", () => {
    expect(
      buildSignInUrl({
        provider: "GitHubOAuth",
        utmParams: { utm_source: "newsletter", utm_campaign: "launch" },
      })
    ).toBe(
      "https://api.test/api/workos/login?provider=GitHubOAuth&utm_source=newsletter&utm_campaign=launch"
    );
  });
});

describe("SignInPage", () => {
  const replaceSpy = vi.fn();
  const realLocation = window.location;

  beforeEach(() => {
    zohoLoginEnabled = false;
    loginScreenEnabled = true;
    loginScreenFails = false;
    replaceSpy.mockClear();
    window.history.replaceState(null, "", "/signin");
    // Bounce-navigation stub: jsdom can't navigate, and the disabled-path
    // tests need to observe the redirect target. Getters stay LIVE on the
    // real location so per-test history.replaceState is still visible to
    // the component under test.
    Object.defineProperty(window, "location", {
      value: {
        get pathname() {
          return realLocation.pathname;
        },
        get search() {
          return realLocation.search;
        },
        get href() {
          return realLocation.href;
        },
        get origin() {
          return realLocation.origin;
        },
        replace: replaceSpy,
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      value: realLocation,
      configurable: true,
      writable: true,
    });
  });

  it("renders the Google, GitHub and email providers when enabled", async () => {
    render(<SignInPage />);

    expect(await screen.findByText("Continue with Google")).not.toBeNull();
    expect(screen.getByText("Continue with GitHub")).not.toBeNull();
    expect(screen.getByText("Continue with email")).not.toBeNull();
  });

  it("kill switch off: bounces to the WorkOS-hosted login instead of rendering", async () => {
    loginScreenEnabled = false;
    window.history.replaceState(
      null,
      "",
      "/signin?returnTo=%2Fw%2Fabc%2Fconversation%2Fx"
    );
    render(<SignInPage />);

    await waitFor(() => {
      expect(replaceSpy).toHaveBeenCalledWith(
        "https://api.test/api/workos/login?provider=authkit&returnTo=%2Fw%2Fabc%2Fconversation%2Fx"
      );
    });
    expect(screen.queryByText("Continue with Google")).toBeNull();
  });

  it("kill switch off: signup mode keeps the sign-up hint on the bounce", async () => {
    loginScreenEnabled = false;
    window.history.replaceState(null, "", "/signup");
    render(<SignInPage />);

    await waitFor(() => {
      expect(replaceSpy).toHaveBeenCalledWith(
        "https://api.test/api/workos/login?provider=authkit&screenHint=sign-up"
      );
    });
  });

  it("check unavailable: renders the screen (availability-first)", async () => {
    loginScreenFails = true;
    render(<SignInPage />);

    expect(await screen.findByText("Continue with email")).not.toBeNull();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("hides the Zoho button until the environment enables it", async () => {
    render(<SignInPage />);
    expect(await screen.findByText("Continue with Google")).not.toBeNull();
    expect(screen.queryByText("Continue with Zoho")).toBeNull();
  });

  it("signup mode renders the account-creation headline", async () => {
    window.history.replaceState(null, "", "/signup");
    render(<SignInPage />);

    expect(await screen.findByText("Create your account")).not.toBeNull();
    expect(screen.queryByText("Welcome back")).toBeNull();
  });
});

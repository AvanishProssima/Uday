import { render, screen } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildSignInUrl, SignInPage } from "./SignInPage";

let zohoLoginEnabled = false;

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
  beforeEach(() => {
    zohoLoginEnabled = false;
    window.history.replaceState(null, "", "/signin");
  });

  it("renders the Google, GitHub and email providers", () => {
    render(<SignInPage />);

    expect(screen.getByText("Continue with Google")).not.toBeNull();
    expect(screen.getByText("Continue with GitHub")).not.toBeNull();
    expect(screen.getByText("Continue with email")).not.toBeNull();
  });

  it("hides the Zoho button until the environment enables it", () => {
    const { rerender } = render(<SignInPage />);
    expect(screen.queryByText("Continue with Zoho")).toBeNull();

    zohoLoginEnabled = true;
    rerender(<SignInPage />);
    expect(screen.queryByText("Continue with Zoho")).not.toBeNull();
  });

  it("signup mode renders the account-creation headline", () => {
    window.history.replaceState(null, "", "/signup");
    render(<SignInPage />);

    expect(screen.getByText("Create your account")).not.toBeNull();
    expect(screen.queryByText("Welcome back")).toBeNull();
  });
});

import { useAppHeadSetup } from "@app/hooks/useAppHeadSetup";
import { useDocumentTitle } from "@app/hooks/useDocumentTitle";
import { PRODUCT_NAME } from "@app/lib/product";
import type { LightWorkspaceType } from "@app/types/user";
import { Page } from "@uday-tt/sparkle";
import type React from "react";

export default function OnboardingLayout({
  owner,
  children,
}: {
  owner: LightWorkspaceType;
  children: React.ReactNode;
}) {
  useDocumentTitle(`${PRODUCT_NAME} - ${owner.name || "Onboarding"}`);
  useAppHeadSetup();

  return <Page>{children}</Page>;
}

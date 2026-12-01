import { UdayLogoSquare } from "@app/components/UdayBrand";
import { useAppHeadSetup } from "@app/hooks/useAppHeadSetup";
import { useDocumentTitle } from "@app/hooks/useDocumentTitle";
import { PRODUCT_NAME } from "@app/lib/product";
import type { LightWorkspaceType } from "@app/types/user";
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

  return (
    <div className="grid min-h-screen w-full grid-cols-1 bg-panel-background md:grid-cols-[46%_minmax(0,1fr)]">
      <aside className="relative hidden flex-col overflow-hidden bg-highlight px-12 py-11 text-white md:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(60% 55% at 18% 102%, rgba(235, 240, 225, 0.55) 0%, transparent 62%), radial-gradient(70% 70% at 88% 10%, rgba(45, 156, 255, 0.75) 0%, transparent 60%), radial-gradient(45% 40% at 60% 78%, rgba(23, 122, 221, 0.85) 0%, transparent 65%)",
          }}
        />
        <div className="relative flex items-center gap-2.5">
          <UdayLogoSquare className="h-8 w-8 rounded-lg" />
          <span className="text-lg font-semibold tracking-tight text-white">
            {PRODUCT_NAME}
          </span>
        </div>
        <div className="relative mt-auto">
          <UdayLogoSquare className="h-11 w-11 rounded-xl" />
          <h2 className="mt-5 max-w-[360px] text-[30px] font-semibold leading-[1.2] tracking-[-0.02em] text-white">
            AI agents for your workspace.
          </h2>
          <p className="mt-2.5 max-w-[340px] text-[15px] leading-relaxed text-white/80">
            {PRODUCT_NAME} learns how your team works, then takes the repeat
            work off your plate.
          </p>
        </div>
      </aside>
      <main className="flex flex-col justify-center px-6 py-11 sm:px-16">
        <div className="mx-auto w-full max-w-[440px]">{children}</div>
      </main>
    </div>
  );
}

import { PlanCard } from "@app/components/pages/onboarding/SubscriptionPlans";
import { UserMenu } from "@app/components/UserMenu";
import { useSendNotification } from "@app/hooks/useNotification";
import { useAuth, useFeatureFlags } from "@app/lib/auth/AuthContext";
import { usePackPurchaseAndActivation } from "@app/lib/client/credit_packs";
import { useSubmitFunction } from "@app/lib/client/utils";
import { clientFetch } from "@app/lib/egress/client";
import { useAppRouter, useSearchParam } from "@app/lib/platform";
import { useUser } from "@app/lib/swr/user";
import { useCreditPacks } from "@app/lib/swr/workspaces";
import {
  BarHeader,
  Button,
  LayerSingle,
  LayersThree01,
  LayersTwo01,
} from "@uday-tt/sparkle";
import type { ComponentType } from "react";

// The plan-selection stop on the first-login path (buildPostLoginUrl sends
// fresh workspace creators here with ?welcome=1) and on the lapsed path
// (WorkspacePage's paywall redirect): pick Free (Free Trial plan), or buy a
// 30-day prepaid pack (Pro ₹2,499 / Max ₹9,999) through the Razorpay rail,
// then land in the workspace. Prices come from the pack catalog (the same
// GET the billing section uses) so the numbers can't drift from what the
// purchase actually charges.

const PACK_CARDS: Record<
  string,
  { tierName: string; icon: ComponentType<{ className?: string }> }
> = {
  PRO_PACK_30: { tierName: "Pro", icon: LayersTwo01 },
  MAX_PACK_120: { tierName: "Max", icon: LayersThree01 },
};

export function ChoosePlanPage() {
  const { workspace, user: authUser } = useAuth();
  const router = useAppRouter();
  const { user } = useUser();
  const sendNotification = useSendNotification();
  const { hasFeature } = useFeatureFlags();
  const isFirstLoginArrival = useSearchParam("welcome") === "1";
  const isLapsed = useSearchParam("reason") === "lapsed";

  const packsEnabled = hasFeature("prepaid_packs_razorpay");
  const { packs } = useCreditPacks({
    workspaceId: workspace.sId,
    disabled: !packsEnabled,
  });

  // First-login arrivals continue into the profile wizard; everyone else
  // (lapsed pack, plan ended) goes straight to the product.
  const destination = isFirstLoginArrival
    ? `/w/${workspace.sId}/welcome`
    : `/w/${workspace.sId}/conversation/new`;

  const { busyPack, buyPack } = usePackPurchaseAndActivation({
    workspaceId: workspace.sId,
    onActivated: async () => {
      await router.push(destination);
    },
  });

  const { submit: chooseFree, isSubmitting: isChoosingFree } =
    useSubmitFunction(async () => {
      const r = await clientFetch(
        `/api/w/${workspace.sId}/subscriptions/choose-free`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }
      );
      if (!r.ok) {
        sendNotification({
          title: "Something went wrong",
          type: "error",
          description: "Could not start the free plan. Please try again.",
        });
        return;
      }
      await router.push(destination);
    });

  return (
    <>
      <BarHeader
        title="Choose your plan"
        className="ml-10 lg:ml-0"
        rightActions={
          authUser && user ? (
            <UserMenu user={user} owner={workspace} subscription={null} />
          ) : null
        }
      />
      <div className="flex min-h-screen flex-col items-center justify-center gap-8 px-4 py-16">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-4xl font-bold text-foreground">
            {isLapsed ? "Your plan has ended" : "Choose how you want to start"}
          </h1>
          <p className="text-lg text-muted-foreground">
            Free to begin. Upgrade anytime.
          </p>
        </div>

        <div className="flex w-full max-w-4xl flex-col items-stretch gap-4 md:flex-row">
          <div className="flex flex-1">
            <PlanCard
              icon={LayerSingle}
              seatType="free"
              name="Free"
              credits="₹0"
              creditsLabel="free plan"
              priceLabel="Everything you need to get started"
              features={[
                "Full access to every Uday feature",
                "No card required",
              ]}
              action={
                <Button
                  className="w-full"
                  variant="outline"
                  label={isChoosingFree ? "Starting…" : "Start Free"}
                  disabled={isChoosingFree || busyPack !== null}
                  onClick={() => void chooseFree()}
                />
              }
            />
          </div>

          {packsEnabled && packs.length > 0 ? (
            <div className="flex flex-[2] flex-col gap-3 rounded-3xl border border-border bg-muted-background p-3 sm:flex-row">
              {packs.map((pack) => {
                const card = PACK_CARDS[pack.code];
                if (!card) {
                  return null;
                }
                const isBusy = busyPack === pack.code;
                return (
                  <PlanCard
                    key={pack.code}
                    icon={card.icon}
                    seatType={pack.code === "MAX_PACK_120" ? "max" : "pro"}
                    name={card.tierName}
                    credits={`₹${(pack.amountInrPaise / 100).toLocaleString("en-IN")}`}
                    creditsLabel={`one-time · ${pack.durationDays} days`}
                    priceLabel={pack.description}
                    features={[
                      "Full access to every Uday feature",
                      "UPI, cards & netbanking",
                    ]}
                    action={
                      <Button
                        className="w-full"
                        variant="highlight"
                        label={isBusy ? "Processing…" : `Get ${card.tierName}`}
                        disabled={busyPack !== null || isChoosingFree}
                        onClick={() => void buyPack(pack.code, pack.name)}
                      />
                    }
                  />
                );
              })}
            </div>
          ) : (
            <div className="flex flex-[2] items-center justify-center rounded-3xl border border-dashed border-border p-6">
              <p className="text-sm text-muted-foreground">
                Paid plans are coming soon. You can start free today and upgrade
                later.
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export default ChoosePlanPage;

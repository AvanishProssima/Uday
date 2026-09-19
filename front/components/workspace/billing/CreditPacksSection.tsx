import { useSendNotification } from "@app/hooks/useNotification";
import config from "@app/lib/api/config";
import { useWorkspace } from "@app/lib/auth/AuthContext";
import { clientFetch } from "@app/lib/egress/client";
import {
  useCardSetup,
  useCreditPacks,
  usePurchaseCreditPack,
  workspaceAuthContextUrl,
} from "@app/lib/swr/workspaces";
import { Button, Page, Spinner } from "@dust-tt/sparkle";
import {
  EmbeddedCheckout,
  EmbeddedCheckoutProvider,
} from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";

// Lazily initialised so Stripe.js loads only when the embedded checkout is
// actually rendered.
let stripePromise: ReturnType<typeof loadStripe> | null = null;
function getStripePromise() {
  if (!stripePromise) {
    stripePromise = loadStripe(config.getStripePublishableKey());
  }
  return stripePromise;
}

// Prepaid packs (spec #251): buy a tier+credits pack with an immediate card
// charge. First purchase captures a card through the embedded Stripe setup
// checkout; 3DS challenges complete at the hosted payment URL. Mutations and
// reads live in the SWR hooks (REACT2); only the status polling (a one-off
// wait on a specific invoice) stays local.
export function CreditPacksSection() {
  const owner = useWorkspace();
  const sendNotification = useSendNotification();
  const { mutate: globalMutate } = useSWRConfig();
  const { packs } = useCreditPacks({ workspaceId: owner.sId });
  const { clientSecret, startSetup, confirmSetup } = useCardSetup({
    workspaceId: owner.sId,
  });
  const { purchasePack } = usePurchaseCreditPack({ workspaceId: owner.sId });

  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [isSetupLoading, setIsSetupLoading] = useState(false);

  const refreshAuthContext = useCallback(
    () => globalMutate(workspaceAuthContextUrl(owner.sId)),
    [globalMutate, owner.sId]
  );

  const pollPurchaseStatus = useCallback(
    async (invoiceId: string, packName: string) => {
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const r = await clientFetch(
          `/api/w/${owner.sId}/credit-packs/status?invoiceId=${encodeURIComponent(invoiceId)}`
        );
        if (!r.ok) {
          continue;
        }
        const body = (await r.json()) as { status: string };
        if (body.status === "active") {
          await refreshAuthContext();
          sendNotification({
            title: `${packName} activated`,
            type: "success",
            description: "Your plan is active and credits were added.",
          });
          return;
        }
      }
      sendNotification({
        title: "Payment processing",
        type: "info",
        description:
          "Your purchase is still processing — it will activate shortly.",
      });
    },
    [refreshAuthContext, owner.sId, sendNotification]
  );

  const buyPack = async (packCode: string, packName: string) => {
    setBusyPack(packCode);
    try {
      const outcome = await purchasePack(packCode);
      if (outcome.status === "error") {
        if (outcome.requiresCard) {
          sendNotification({
            title: "Add a payment method first",
            type: "info",
            description: "Use “Add payment method” below, then buy the pack.",
          });
          void startSetup();
        } else {
          sendNotification({
            title: "Purchase failed",
            type: "error",
            description: outcome.message,
          });
        }
        return;
      }

      if (outcome.paymentUrl) {
        sendNotification({
          title: "Complete your payment",
          type: "info",
          description:
            "Your bank requires confirmation — finish the payment in the opened page.",
        });
        window.open(outcome.paymentUrl, "_blank");
      }
      if (outcome.invoiceId) {
        void pollPurchaseStatus(outcome.invoiceId, packName);
      }
    } finally {
      setBusyPack(null);
    }
  };

  const handleStartSetup = async () => {
    setIsSetupLoading(true);
    try {
      const ok = await startSetup();
      if (!ok) {
        sendNotification({
          title: "Could not start card setup",
          type: "error",
          description: "Please try again in a moment.",
        });
      }
    } finally {
      setIsSetupLoading(false);
    }
  };

  return (
    <Page.Vertical gap="sm" align="left">
      <Page.H variant="h5">Prepaid packs</Page.H>
      <Page.P>
        One-time purchase: your card is charged immediately, the pack's tier is
        active for 30 days, and its value lands as prepaid credits for chat and
        API usage.
      </Page.P>

      {clientSecret ? (
        <div className="w-full max-w-xl rounded-lg border p-4">
          <EmbeddedCheckoutProvider
            stripe={getStripePromise()}
            options={{
              clientSecret,
              onComplete: () => {
                void confirmSetup();
              },
            }}
          >
            <EmbeddedCheckout />
          </EmbeddedCheckoutProvider>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {packs.map((pack) => (
              <div
                key={pack.code}
                className="flex w-64 flex-col gap-2 rounded-lg border p-4"
              >
                <div className="text-sm font-semibold">{pack.name}</div>
                <div className="text-2xl font-bold">
                  ${(pack.priceMicroUsd / 1_000_000).toFixed(0)}
                </div>
                <div className="text-sm text-muted-foreground">
                  {pack.description}
                </div>
                <Button
                  label={busyPack === pack.code ? "Processing…" : "Buy"}
                  variant="primary"
                  size="sm"
                  disabled={busyPack !== null}
                  onClick={() => void buyPack(pack.code, pack.name)}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button
              label={isSetupLoading ? "Loading…" : "Add payment method"}
              variant="outline"
              size="sm"
              disabled={isSetupLoading}
              onClick={() => void handleStartSetup()}
            />
            {isSetupLoading && <Spinner size="sm" />}
          </div>
        </>
      )}
    </Page.Vertical>
  );
}

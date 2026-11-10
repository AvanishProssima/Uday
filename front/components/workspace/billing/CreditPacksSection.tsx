import { useSendNotification } from "@app/hooks/useNotification";
import { useFeatureFlags, useWorkspace } from "@app/lib/auth/AuthContext";
import { clientFetch } from "@app/lib/egress/client";
import {
  useCreditPacks,
  usePurchaseCreditPack,
  workspaceAuthContextUrl,
} from "@app/lib/swr/workspaces";
import { Button, Page } from "@uday-tt/sparkle";
import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";

// Prepaid packs (spec #333): buy a tier+credits pack through a hosted
// Razorpay payment page (INR — UPI, cards, netbanking). No card-on-file:
// each purchase opens its own payment link in a new tab; the signed
// payment_link.paid webhook activates the pack. Hidden unless the
// prepaid_packs_razorpay feature flag is on for the workspace.
export function CreditPacksSection() {
  const owner = useWorkspace();
  const sendNotification = useSendNotification();
  const { hasFeature } = useFeatureFlags();
  const { mutate: globalMutate } = useSWRConfig();
  // REACT2: no catalog fetch for workspaces that can't see the section.
  const { packs } = useCreditPacks({
    workspaceId: owner.sId,
    disabled: !hasFeature("prepaid_packs_razorpay"),
  });
  const { purchasePack } = usePurchaseCreditPack({ workspaceId: owner.sId });

  const [busyPack, setBusyPack] = useState<string | null>(null);

  const refreshAuthContext = useCallback(
    () => globalMutate(workspaceAuthContextUrl(owner.sId)),
    [globalMutate, owner.sId]
  );

  // Closes the webhook-arrival window: the row flips to active when
  // payment_link.paid lands. A gone row (404) means the purchase was
  // cancelled/abandoned — exit early with an honest failure instead of
  // spinning the full window.
  const pollPurchaseStatus = useCallback(
    async (paymentId: string, packName: string) => {
      let notFoundCount = 0;
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const r = await clientFetch(
          `/api/w/${owner.sId}/credit-packs/status?paymentId=${encodeURIComponent(paymentId)}`
        );
        if (r.status === 404) {
          // Belt-and-braces: one anomalous 404 shouldn't kill an in-flight
          // purchase; two consecutive is definitive.
          notFoundCount++;
          if (notFoundCount >= 2) {
            sendNotification({
              title: "Payment not completed",
              type: "info",
              description:
                "The payment was not completed — nothing was charged. You can try again.",
            });
            return;
          }
          continue;
        }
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
        sendNotification({
          title: "Purchase failed",
          type: "error",
          description: outcome.message,
        });
        return;
      }

      window.open(outcome.paymentUrl, "_blank", "noopener");
      sendNotification({
        title: "Complete your payment",
        type: "info",
        description:
          "Finish the payment on the opened Razorpay page — the pack activates as soon as it lands.",
      });
      void pollPurchaseStatus(outcome.paymentId, packName);
    } finally {
      setBusyPack(null);
    }
  };

  if (!hasFeature("prepaid_packs_razorpay")) {
    return null;
  }

  return (
    <Page.Vertical gap="sm" align="left">
      <Page.H variant="h5">Prepaid packs</Page.H>
      <Page.P>
        One-time purchase in ₹ (UPI, cards, netbanking): the pack's tier is
        active for 30 days, and its value lands as prepaid credits for chat and
        API usage.
      </Page.P>

      <div className="flex flex-wrap gap-2">
        {packs.map((pack) => (
          <div
            key={pack.code}
            className="flex w-64 flex-col gap-2 rounded-lg border p-4"
          >
            <div className="text-sm font-semibold">{pack.name}</div>
            <div className="text-2xl font-bold">
              ₹{(pack.amountInrPaise / 100).toLocaleString("en-IN")}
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
    </Page.Vertical>
  );
}

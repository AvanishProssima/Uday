import { useSendNotification } from "@app/hooks/useNotification";
import { clientFetch } from "@app/lib/egress/client";
import {
  usePurchaseCreditPack,
  workspaceAuthContextUrl,
} from "@app/lib/swr/workspaces";
import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";

/**
 * Shared Razorpay pack purchase flow (spec #333 rail): create the payment
 * link, open the hosted page in a new tab, then poll the pack status until
 * the signed `payment_link.paid` webhook activates it. Extracted from
 * CreditPacksSection so the plan-selection screen (ChoosePlanPage) reuses
 * the exact same flow.
 *
 * - two consecutive 404s = the purchase was cancelled/abandoned (the
 *   pending row is deleted server-side): exit with an honest failure.
 * - on activation: refresh the auth context (plan/wallet changed) then
 *   invoke `onActivated` (e.g. redirect into the workspace).
 */
export function usePackPurchaseAndActivation({
  workspaceId,
  onActivated,
}: {
  workspaceId: string;
  onActivated?: (packName: string) => void | Promise<void>;
}) {
  const sendNotification = useSendNotification();
  const { purchasePack } = usePurchaseCreditPack({ workspaceId });
  const { mutate: globalMutate } = useSWRConfig();
  const [busyPack, setBusyPack] = useState<string | null>(null);

  const refreshAuthContext = useCallback(
    () => globalMutate(workspaceAuthContextUrl(workspaceId)),
    [globalMutate, workspaceId]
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
          `/api/w/${workspaceId}/credit-packs/status?paymentId=${encodeURIComponent(paymentId)}`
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
          await onActivated?.(packName);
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
    [onActivated, refreshAuthContext, sendNotification, workspaceId]
  );

  const buyPack = useCallback(
    async (packCode: string, packName: string) => {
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
        await pollPurchaseStatus(outcome.paymentId, packName);
      } finally {
        setBusyPack(null);
      }
    },
    [pollPurchaseStatus, purchasePack, sendNotification]
  );

  return { busyPack, buyPack };
}

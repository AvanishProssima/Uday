import { useSendNotification } from "@app/hooks/useNotification";
import config from "@app/lib/api/config";
import { useWorkspace } from "@app/lib/auth/AuthContext";
import { useSubmitFunction } from "@app/lib/client/utils";
import { clientFetch } from "@app/lib/egress/client";
import type { CreditPackDefinition } from "@app/lib/plans/credit_packs";
import { workspaceAuthContextUrl } from "@app/lib/swr/workspaces";
import { Button, Page, Spinner } from "@dust-tt/sparkle";
import {
  EmbeddedCheckout,
  EmbeddedCheckoutProvider,
} from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { useCallback, useEffect, useRef, useState } from "react";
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
// checkout; 3DS challenges complete at the hosted payment URL.
export function CreditPacksSection() {
  const owner = useWorkspace();
  const { mutate: globalMutate } = useSWRConfig();
  const sendNotification = useSendNotification();

  const refreshAuthContext = useCallback(
    () => globalMutate(workspaceAuthContextUrl(owner.sId)),
    [globalMutate, owner.sId]
  );

  const [packs, setPacks] = useState<CreditPackDefinition[]>([]);
  const [setupClientSecret, setSetupClientSecret] = useState<string | null>(
    null
  );
  const setupSessionIdRef = useRef<string | null>(null);
  const [busyPack, setBusyPack] = useState<string | null>(null);

  useEffect(() => {
    void clientFetch(`/api/w/${owner.sId}/credit-packs/purchase`)
      .then(async (r) => {
        if (r.ok) {
          const body = (await r.json()) as { packs: CreditPackDefinition[] };
          setPacks(body.packs);
        }
      })
      .catch(() => null);
  }, [owner.sId]);

  const confirmSetup = useCallback(
    async (sessionId: string) => {
      const r = await clientFetch(
        `/api/w/${owner.sId}/credit-packs/setup/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId }),
        }
      );
      if (r.ok) {
        setSetupClientSecret(null);
        setupSessionIdRef.current = null;
        sendNotification({
          title: "Payment method saved",
          type: "success",
          description: "You can now buy prepaid packs.",
        });
      }
    },
    [owner.sId, sendNotification]
  );

  const { submit: startCardSetup, isSubmitting: isSetupLoading } =
    useSubmitFunction(async () => {
      const r = await clientFetch(`/api/w/${owner.sId}/credit-packs/setup`, {
        method: "POST",
      });
      if (!r.ok) {
        sendNotification({
          title: "Could not start card setup",
          type: "error",
          description: "Please try again in a moment.",
        });
        return;
      }
      const body = (await r.json()) as {
        clientSecret: string;
        sessionId: string;
      };
      setupSessionIdRef.current = body.sessionId;
      setSetupClientSecret(body.clientSecret);
    });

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
          return true;
        }
      }
      sendNotification({
        title: "Payment processing",
        type: "info",
        description:
          "Your purchase is still processing — it will activate shortly.",
      });
      return false;
    },
    [refreshAuthContext, owner.sId, sendNotification]
  );

  const buyPack = async (pack: CreditPackDefinition) => {
    setBusyPack(pack.code);
    try {
      const r = await clientFetch(`/api/w/${owner.sId}/credit-packs/purchase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packCode: pack.code }),
      });
      const body = (await r.json().catch(() => null)) as {
        invoiceId?: string;
        paymentUrl?: string | null;
        error?: { message?: string };
      } | null;

      if (!r.ok) {
        if (body?.error?.message?.includes("No card on file")) {
          sendNotification({
            title: "Add a payment method first",
            type: "info",
            description: "Use “Add payment method” below, then buy the pack.",
          });
          void startCardSetup();
        } else {
          sendNotification({
            title: "Purchase failed",
            type: "error",
            description: body?.error?.message ?? "Please try again.",
          });
        }
        return;
      }

      if (body?.paymentUrl) {
        sendNotification({
          title: "Complete your payment",
          type: "info",
          description:
            "Your bank requires confirmation — finish the payment in the opened page.",
        });
        window.open(body.paymentUrl, "_blank");
      }
      if (body?.invoiceId) {
        void pollPurchaseStatus(body.invoiceId, pack.name);
      }
    } finally {
      setBusyPack(null);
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

      {setupClientSecret ? (
        <div className="w-full max-w-xl rounded-lg border p-4">
          <EmbeddedCheckoutProvider
            stripe={getStripePromise()}
            options={{
              clientSecret: setupClientSecret,
              onComplete: () => {
                const sessionId = setupSessionIdRef.current;
                if (sessionId) {
                  void confirmSetup(sessionId);
                }
              },
            }}
          >
            <EmbeddedCheckout />
          </EmbeddedCheckoutProvider>
        </div>
      ) : (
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
                onClick={() => void buyPack(pack)}
              />
            </div>
          ))}
        </div>
      )}

      {setupClientSecret === null && (
        <Page.Horizontal gap="sm">
          <Button
            label={isSetupLoading ? "Loading…" : "Add payment method"}
            variant="outline"
            size="sm"
            disabled={isSetupLoading}
            onClick={() => void startCardSetup()}
          />
          {isSetupLoading && <Spinner size="sm" />}
        </Page.Horizontal>
      )}
    </Page.Vertical>
  );
}

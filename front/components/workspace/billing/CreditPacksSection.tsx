import { useFeatureFlags, useWorkspace } from "@app/lib/auth/AuthContext";
import { usePackPurchaseAndActivation } from "@app/lib/client/credit_packs";
import { useCreditPacks } from "@app/lib/swr/workspaces";
import { Button, Page } from "@uday-tt/sparkle";

// Prepaid packs (spec #333): buy a tier+credits pack through a hosted
// Razorpay payment page (INR — UPI, cards, netbanking). No card-on-file:
// each purchase opens its own payment link in a new tab; the signed
// payment_link.paid webhook activates the pack. Hidden unless the
// prepaid_packs_razorpay feature flag is on for the workspace.
export function CreditPacksSection() {
  const owner = useWorkspace();
  const { hasFeature } = useFeatureFlags();
  // REACT2: no catalog fetch for workspaces that can't see the section.
  const { packs } = useCreditPacks({
    workspaceId: owner.sId,
    disabled: !hasFeature("prepaid_packs_razorpay"),
  });
  const { busyPack, buyPack } = usePackPurchaseAndActivation({
    workspaceId: owner.sId,
  });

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

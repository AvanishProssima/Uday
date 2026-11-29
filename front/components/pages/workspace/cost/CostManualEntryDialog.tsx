import type { CostPlatformDefinition } from "@app/lib/api/costs/platforms";
import type { PutCostManualEntryRequestBody } from "@app/lib/api/costs/types";
import {
  Button,
  Dialog,
  DialogContainer,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@uday-tt/sparkle";
import { useState } from "react";

interface CostManualEntryDialogProps {
  platform: CostPlatformDefinition;
  /** First day of the month being viewed, `YYYY-MM-DD`. */
  month: string;
  /** The amount already saved for that month, if any. */
  currentAmountMicroUsd: number | null;
  currentDetails: Record<string, string | number | boolean | null>;
  onOpenChange: (open: boolean) => void;
  onSave: (entry: PutCostManualEntryRequestBody) => Promise<boolean>;
  onDelete: (query: { platform: string; month: string }) => Promise<boolean>;
}

const MICRO_USD_PER_USD = 1_000_000;

function optionalNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Lets the operator enter what a platform without a billing API costs per
 * month. Keyed by platform where it is used, so each opening starts from the
 * saved amount.
 */
export function CostManualEntryDialog({
  platform,
  month,
  currentAmountMicroUsd,
  currentDetails,
  onOpenChange,
  onSave,
  onDelete,
}: CostManualEntryDialogProps) {
  const [monthValue, setMonthValue] = useState(month.slice(0, 7));
  const [amountUsd, setAmountUsd] = useState(
    currentAmountMicroUsd === null
      ? ""
      : String(currentAmountMicroUsd / MICRO_USD_PER_USD)
  );
  const [originalAmount, setOriginalAmount] = useState(
    typeof currentDetails.originalAmount === "number"
      ? String(currentDetails.originalAmount)
      : ""
  );
  const [originalCurrency, setOriginalCurrency] = useState(
    typeof currentDetails.originalCurrency === "string"
      ? currentDetails.originalCurrency
      : ""
  );
  const [note, setNote] = useState(
    typeof currentDetails.note === "string" ? currentDetails.note : ""
  );
  const [isSaving, setIsSaving] = useState(false);

  const parsedAmountUsd = Number.parseFloat(amountUsd);
  const isAmountValid =
    amountUsd.trim().length > 0 &&
    Number.isFinite(parsedAmountUsd) &&
    parsedAmountUsd >= 0;
  const isMonthValid = /^\d{4}-(0[1-9]|1[0-2])$/.test(monthValue);
  const isCurrencyValid =
    originalCurrency.trim().length === 0 ||
    /^[A-Z]{3}$/.test(originalCurrency.trim().toUpperCase());
  const isOriginalAmountValid =
    originalAmount.trim().length === 0 ||
    optionalNumber(originalAmount) !== null;
  const isFormValid =
    isAmountValid && isMonthValid && isCurrencyValid && isOriginalAmountValid;
  const parsedOriginalCurrency = optionalText(originalCurrency);

  const handleSave = async () => {
    setIsSaving(true);
    const saved = await onSave({
      platform: platform.id,
      month: `${monthValue}-01`,
      amountUsd: parsedAmountUsd,
      originalAmount: optionalNumber(originalAmount),
      originalCurrency:
        parsedOriginalCurrency === null
          ? null
          : parsedOriginalCurrency.toUpperCase(),
      note: optionalText(note),
    });
    setIsSaving(false);
    if (saved) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onOpenChange(false);
        }
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Monthly amount · {platform.label}</DialogTitle>
        </DialogHeader>
        <DialogContainer>
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              {platform.note} The amount is stored in US dollars and counted
              once per calendar month.
            </p>
            <Input
              label="Amount per month (USD)"
              placeholder="e.g. 12.99"
              inputMode="decimal"
              value={amountUsd}
              isError={amountUsd.trim().length > 0 && !isAmountValid}
              message="A number of US dollars, zero or more."
              onChange={(event) => setAmountUsd(event.target.value)}
            />
            <Input
              label="Month"
              type="month"
              value={monthValue}
              isError={!isMonthValid}
              message="The month this amount applies to."
              onChange={(event) => setMonthValue(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Optional: what the provider's invoice says, in its own currency.
            </p>
            <Input
              label="Amount on the invoice"
              inputMode="decimal"
              placeholder="e.g. 999"
              value={originalAmount}
              onChange={(event) => setOriginalAmount(event.target.value)}
            />
            <Input
              label="Currency (three letters)"
              placeholder="e.g. INR"
              value={originalCurrency}
              isError={!isCurrencyValid}
              message="Three letters, like INR or USD."
              onChange={(event) => setOriginalCurrency(event.target.value)}
            />
            <Input
              label="Note"
              placeholder="Anything worth remembering about this amount"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </DialogContainer>
        <DialogFooter
          leftButtonProps={{
            label: "Cancel",
            variant: "outline",
            onClick: () => onOpenChange(false),
          }}
          rightButtonProps={{
            label:
              currentAmountMicroUsd === null ? "Save amount" : "Update amount",
            variant: "primary",
            disabled: !isFormValid,
            isLoading: isSaving,
            onClick: () => {
              void handleSave();
            },
          }}
        />
        {currentAmountMicroUsd !== null && (
          <Button
            className="mt-2"
            label="Remove this amount"
            variant="warning-ghost"
            size="xs"
            isLoading={isSaving}
            onClick={() => {
              setIsSaving(true);
              void onDelete({
                platform: platform.id,
                month: `${month.slice(0, 7)}-01`,
              }).then((removed) => {
                setIsSaving(false);
                if (removed) {
                  onOpenChange(false);
                }
              });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

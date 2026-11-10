import { useSendNotification } from "@app/hooks/useNotification";
import { clientFetch } from "@app/lib/egress/client";
import { isBackendPaidGrantPlanCode } from "@app/lib/plans/plan_codes";
import { usePokePlans } from "@app/lib/swr/poke";
import type { CreatePokeCouponResponseBody } from "@app/types/api/poke/coupons";
import type { CouponDiscountType } from "@app/types/coupon";
import { CreateCouponBodySchema } from "@app/types/coupon";
import { isString } from "@app/types/shared/utils/general";
import {
  Button,
  Input,
  RadioGroup,
  RadioGroupItem,
  XClose,
} from "@uday-tt/sparkle";
import type React from "react";
import { useState } from "react";

interface FormState {
  code: string;
  description: string;
  discountType: CouponDiscountType;
  amount: string;
  durationMonths: string;
  maxRedemptions: string;
  expirationDate: string;
  durationDays: string;
  planCode: string;
}

const FORM_STATE_KEYS: ReadonlyArray<keyof FormState> = [
  "code",
  "description",
  "discountType",
  "amount",
  "durationMonths",
  "maxRedemptions",
  "expirationDate",
  "durationDays",
  "planCode",
];

function isFormStateKey(key: string): key is keyof FormState {
  return (FORM_STATE_KEYS as readonly string[]).includes(key);
}

const EMPTY_FORM: FormState = {
  code: "",
  description: "",
  discountType: "seat",
  amount: "",
  durationMonths: "",
  maxRedemptions: "",
  expirationDate: "",
  durationDays: "",
  planCode: "",
};

interface CreateCouponFormProps {
  onCreated: () => void;
  onCancel: () => void;
}

export function CreateCouponForm({
  onCreated,
  onCancel,
}: CreateCouponFormProps) {
  const sendNotification = useSendNotification();
  const { plans } = usePokePlans();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<
    Partial<Record<keyof FormState, string>>
  >({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isFreeAccess = form.discountType === "free_access";

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const body = {
      code: form.code.trim(),
      description: form.description.trim() || null,
      discountType: form.discountType,
      amount: isFreeAccess ? 0 : form.amount ? parseFloat(form.amount) : 0,
      durationMonths:
        !isFreeAccess && form.durationMonths
          ? parseInt(form.durationMonths, 10)
          : null,
      maxRedemptions: form.maxRedemptions
        ? parseInt(form.maxRedemptions, 10)
        : null,
      expirationDate: form.expirationDate || null,
      durationDays:
        isFreeAccess && form.durationDays
          ? parseInt(form.durationDays, 10)
          : null,
      planCode: isFreeAccess && form.planCode ? form.planCode : null,
    };

    const result = CreateCouponBodySchema.safeParse(body);
    if (!result.success) {
      const fieldErrors: Partial<Record<keyof FormState, string>> = {};
      for (const issue of result.error.issues) {
        const pathElement = issue.path[0];
        if (!isString(pathElement)) {
          continue;
        }
        if (isFormStateKey(pathElement)) {
          fieldErrors[pathElement] = issue.message;
        }
      }
      setErrors(fieldErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const r = await clientFetch("/api/poke/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(result.data),
      });

      if (!r.ok) {
        const text = await r.text();
        if (r.status === 400 && text.includes("already exists")) {
          setErrors({ code: "A coupon with this code already exists." });
        } else {
          sendNotification({
            title: "Error creating coupon",
            type: "error",
            description: `Something went wrong: ${r.status} ${text}`,
          });
        }
        return;
      }

      const data = (await r.json()) as CreatePokeCouponResponseBody;
      sendNotification({
        title: "Coupon created",
        type: "success",
        description: `Coupon "${data.coupon.code}" created successfully.`,
      });
      setForm(EMPTY_FORM);
      onCreated();
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="rounded-lg border bg-muted/40 p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Create coupon</h2>
        <Button icon={XClose} variant="ghost" size="sm" onClick={onCancel} />
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium">
            Code <span className="text-red-500">*</span>
          </label>
          <Input
            value={form.code}
            onChange={(e) => set("code", e.target.value)}
            placeholder="PROMO2025"
          />
          {errors.code && (
            <span className="text-xs text-red-500">{errors.code}</span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium">Description</label>
          <Input
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            placeholder="Optional description"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium">
            Discount type <span className="text-red-500">*</span>
          </label>
          <RadioGroup
            name="discountType"
            value={form.discountType}
            onValueChange={(value) =>
              set("discountType", value as CouponDiscountType)
            }
          >
            <RadioGroupItem value="seat" label="Seat (subscription discount)" />
            <RadioGroupItem
              value="credit_pool_top_up"
              label="Credit pool top-up (bonus AWU)"
            />
            <RadioGroupItem
              value="free_access"
              label="Free access (plan grant for N days)"
            />
          </RadioGroup>
        </div>

        {isFreeAccess ? (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium">
                Plan to grant <span className="text-red-500">*</span>
              </label>
              <select
                value={form.planCode}
                onChange={(e) => set("planCode", e.target.value)}
                className="h-9 rounded-md border border-muted-foreground/20 bg-background px-3 text-sm"
              >
                <option value="">Select a plan…</option>
                {plans
                  .filter((plan) => isBackendPaidGrantPlanCode(plan.code))
                  .map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name} ({plan.code})
                    </option>
                  ))}
              </select>
              {errors.planCode && (
                <span className="text-xs text-red-500">{errors.planCode}</span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium">
                Duration (days) <span className="text-red-500">*</span>
              </label>
              <Input
                type="number"
                value={form.durationDays}
                onChange={(e) => set("durationDays", e.target.value)}
                placeholder="e.g. 30"
                min={1}
              />
              {errors.durationDays && (
                <span className="text-xs text-red-500">
                  {errors.durationDays}
                </span>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium">
                {form.discountType === "credit_pool_top_up"
                  ? "Bonus AWU credits"
                  : "Amount (currency units, e.g. $)"}{" "}
                <span className="text-red-500">*</span>
              </label>
              <Input
                type="number"
                value={form.amount}
                onChange={(e) => set("amount", e.target.value)}
                placeholder={
                  form.discountType === "credit_pool_top_up"
                    ? "e.g. 5000"
                    : "e.g. 50"
                }
                min={0.5}
                step={0.5}
              />
              {errors.amount && (
                <span className="text-xs text-red-500">{errors.amount}</span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium">Duration (months)</label>
              <Input
                type="number"
                value={form.durationMonths}
                onChange={(e) => set("durationMonths", e.target.value)}
                placeholder="Leave blank for once"
                min={1}
              />
            </div>
          </>
        )}

        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium">Max redemptions</label>
          <Input
            type="number"
            value={form.maxRedemptions}
            onChange={(e) => set("maxRedemptions", e.target.value)}
            placeholder="Leave blank for unlimited"
            min={1}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium">Expiration date</label>
          <Input
            type="date"
            value={form.expirationDate}
            onChange={(e) => set("expirationDate", e.target.value)}
          />
        </div>

        <div className="col-span-2 flex justify-end gap-2 pt-2">
          <Button
            label="Cancel"
            variant="outline"
            onClick={onCancel}
            disabled={isSubmitting}
          />
          <Button
            label={isSubmitting ? "Creating…" : "Create coupon"}
            variant="primary"
            type="submit"
            disabled={isSubmitting}
          />
        </div>
      </form>
    </div>
  );
}

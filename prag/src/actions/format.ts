/** Display formatting for approval-gate renderings. Inputs carry unit
 * suffixes per CODING_RULES [GEN9]; outputs are operator-facing strings. */

export function formatInrPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatIsoDate(isoDate: string | null | undefined): string {
  return isoDate ?? "—";
}

export function formatRmpuQuantity(quantityRmpu: number): string {
  return `${quantityRmpu} RMPU${quantityRmpu === 1 ? "" : "s"}`;
}

import { z } from "zod";

import { PROJECT_FIELD_NAMES, ISO_DATE_REGEX } from "../actions/types.js";

/**
 * MA extraction (ticket #349): what a Modification Advice changes. Stateless
 * — it reports what the MA says, never what to do; the diff against the
 * project's current state (and the briefing) is computed downstream.
 * Same grounding invariant as the PO schema: every field carries its
 * verbatim source quote.
 */

const QUOTED_STRING_SCHEMA = z.object({
  value: z.string().min(1),
  quote: z.string().min(1),
});

export const MaExtractionSchema = z.object({
  maNumber: QUOTED_STRING_SCHEMA.describe(
    "The MA's own serial (e.g. MA-3 under the parent PO)"
  ),
  amendedFields: z
    .array(
      z.object({
        field: z.enum(PROJECT_FIELD_NAMES),
        newValue: z.union([z.string(), z.number(), z.null()]),
        quote: z.string().min(1),
      })
    )
    .max(50)
    .default([])
    .describe(
      "Project-level fields this MA amends (dates, value, GST, HSN, description, name). Empty when the MA only re-plans delivery."
    ),
  newTotalQuantityRmpu: z
    .object({
      value: z.number().int().positive(),
      quote: z.string().min(1),
    })
    .optional()
    .describe("Present only when the MA amends the total PO quantity itself"),
  deliverySchedule: z
    .object({
      phases: z
        .array(
          z.object({
            quantityRmpu: z.number().int().positive(),
            startDate: z.string().regex(ISO_DATE_REGEX).optional(),
            endDate: z.string().regex(ISO_DATE_REGEX).optional(),
            quote: z.string().min(1),
          })
        )
        .min(1)
        .max(20),
      quote: z.string().min(1),
    })
    .optional()
    .describe(
      "The revised delivery plan when the MA re-plans lots; phases must sum to the amended total quantity"
    ),
});
export type MaExtraction = z.infer<typeof MaExtractionSchema>;

const SYSTEM_PROMPT = `You extract structured data from Indian Railways Modification Advices (MAs) that amend an original purchase order.
An MA changes some project fields (completion date, value, GST rate, HSN code, quantity) and/or revises the delivery plan.
Fill only what the MA actually changes: amendedFields lists project-field amendments with their new values; deliverySchedule carries the revised delivery phases when the MA re-plans delivery; newTotalQuantityRmpu is present only when the total PO quantity itself is amended.
Every field's "quote" MUST be a verbatim excerpt of the MA text supporting the value — never paraphrase, never invent quotes.
Dates as ISO YYYY-MM-DD. Money as integer paise. Quantities in RMPU units, not sets.`;

export function maExtractionPrompt(documentText: string): string {
  return `Extract the MA amendments from the following document text.\n\nDOCUMENT TEXT:\n${documentText}`;
}

export { SYSTEM_PROMPT as MA_SYSTEM_PROMPT };

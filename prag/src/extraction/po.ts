import { z } from "zod";

import { ISO_DATE_REGEX } from "../actions/types.js";

/**
 * PO extraction (ticket #348): the schema the LLM fills from the PO text.
 * EVERY field carries a verbatim `quote` from the document — the grounding
 * invariant (spec #341): the approval gate shows the value next to the text
 * it came from, so verification takes seconds instead of a PDF hunt.
 *
 * Quantities are RMPUs (the operator's units decision on #341 defaults the
 * planner config); a `totalQuantityRmpu` anchors the conservation check.
 */

export const QUOTED_STRING_SCHEMA = z.object({
  value: z.string().min(1),
  quote: z.string().min(1),
});

export const PoExtractionSchema = z.object({
  name: z
    .object({
      value: z.string().min(1),
      quote: z.string().min(1),
    })
    .describe("Project name — usually the supply description with the year"),
  poNumber: QUOTED_STRING_SCHEMA.describe("PO / Letter of Acceptance number"),
  consignee: QUOTED_STRING_SCHEMA.describe(
    "Consignee — the railway entity receiving the supply"
  ),
  inspectionAgency: QUOTED_STRING_SCHEMA.describe(
    "Inspection agency named in the PO"
  ),
  machineCategory: z
    .object({
      value: z.enum([
        "LHB Bellow Duct",
        "Flat AC RMPU",
        "Reverse Cycle RMPU",
        "OTHER",
      ]),
      quote: z.string().min(1),
    })
    .describe(
      "RMPU category; OTHER only when the PO names none of the three known categories — put the PO's own wording in otherCategoryName"
    ),
  otherCategoryName: z
    .string()
    .min(1)
    .optional()
    .describe("Required only when machineCategory.value is OTHER"),
  rmpuType: z
    .object({
      value: z.union([z.literal(1), z.literal(2)]),
      quote: z.string().min(1),
    })
    .describe(
      "Type 1 = one set contains 2 RMPUs; Type 2 = one set contains 1 RMPU"
    ),
  poEndDate: z
    .object({
      value: z.string().regex(ISO_DATE_REGEX),
      quote: z.string().min(1),
    })
    .optional()
    .describe("PO completion date, ISO YYYY-MM-DD"),
  totalValuePaise: z
    .object({
      value: z.number().int().nonnegative(),
      quote: z.string().min(1),
    })
    .optional()
    .describe("Total PO value in INR paise (₹1 = 100 paise)"),
  gstRate: z
    .object({ value: z.number().nonnegative(), quote: z.string().min(1) })
    .optional()
    .describe("GST rate in percent"),
  hsnCode: z
    .object({ value: z.string().min(1), quote: z.string().min(1) })
    .optional(),
  description: z
    .object({ value: z.string().min(1), quote: z.string().min(1) })
    .optional(),
  totalQuantityRmpu: z
    .object({
      value: z.number().int().positive(),
      quote: z.string().min(1),
    })
    .describe("Total RMPU quantity the PO orders"),
  deliveryPhases: z
    .array(
      z.object({
        quantityRmpu: z.number().int().positive(),
        startDate: z
          .string()
          .regex(ISO_DATE_REGEX)
          .optional()
          .describe("Delivery-start date for this phase, ISO"),
        endDate: z
          .string()
          .regex(ISO_DATE_REGEX)
          .optional()
          .describe("Delivery-completion date for this phase, ISO"),
        quote: z.string().min(1),
      })
    )
    .min(1)
    .max(20)
    .describe(
      "Delivery phases; phases must sum to totalQuantityRmpu. A single-delivery PO is one phase."
    ),
});
export type PoExtraction = z.infer<typeof PoExtractionSchema>;

const SYSTEM_PROMPT = `You extract structured data from Indian Railways purchase orders (POs / Letters of Acceptance) for RMPU supplies.
Fill every field from the document text. Each field's "quote" MUST be a verbatim excerpt of the document supporting the value — never paraphrase, never invent quotes.
Dates as ISO YYYY-MM-DD. Money as integer paise (₹100 = 10000 paise). Quantities in RMPU units, not sets.
If the document states no delivery phases, use one phase covering the full quantity.`;

export type ExtractionSource = "po";

export function poExtractionPrompt(documentText: string): string {
  return `Extract the PO details from the following document text.\n\nDOCUMENT TEXT:\n${documentText}`;
}

export { SYSTEM_PROMPT };

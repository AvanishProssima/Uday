import {
  deleteCostManualEntry,
  upsertCostManualEntry,
} from "@app/lib/api/costs/manual_entries";
import type {
  DeleteCostManualEntryResponseBody,
  PutCostManualEntryRequestBody,
  PutCostManualEntryResponseBody,
} from "@app/lib/api/costs/types";
import { workspaceApp } from "@front-api/middlewares/ctx";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/w/:wId/cost/manual-entries. The admin + feature-flag gate is
// applied once by the parent sub-app.

const PutCostManualEntryRequestBodySchema: z.ZodType<PutCostManualEntryRequestBody> =
  z.object({
    platform: z.string(),
    month: z.string(),
    amountUsd: z.number().min(0).max(1_000_000),
    originalAmount: z.number().min(0).nullable(),
    originalCurrency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    note: z.string().max(512).nullable(),
  });

const DeleteCostManualEntryRequestQuerySchema = z.object({
  platform: z.string(),
  month: z.string(),
});

const app = workspaceApp();

/** @ignoreswagger */
app.put(
  "/",
  validate("json", PutCostManualEntryRequestBodySchema),
  async (ctx): HandlerResult<PutCostManualEntryResponseBody> => {
    const {
      amountUsd,
      month,
      note,
      originalAmount,
      originalCurrency,
      platform,
    } = ctx.req.valid("json");

    const saved = await upsertCostManualEntry({
      userId: ctx.get("auth").getNonNullableUser().id,
      platform,
      month,
      amountUsd,
      originalAmount,
      originalCurrency,
      note,
    });
    if (saved.isErr()) {
      return apiError(
        ctx,
        {
          status_code: 400,
          api_error: {
            type: "invalid_request_error",
            message: saved.error.message,
          },
        },
        saved.error
      );
    }

    return ctx.json({
      entry: {
        platform: saved.value.platform,
        month: saved.value.month,
        amountMicroUsd: saved.value.amountMicroUsd,
        originalAmount: saved.value.originalAmount,
        originalCurrency: saved.value.originalCurrency,
        note: saved.value.note,
      },
    });
  }
);

/** @ignoreswagger */
app.delete(
  "/",
  validate("query", DeleteCostManualEntryRequestQuerySchema),
  async (ctx): HandlerResult<DeleteCostManualEntryResponseBody> => {
    const { month, platform } = ctx.req.valid("query");

    const deleted = await deleteCostManualEntry({ platform, month });
    if (deleted.isErr()) {
      return apiError(
        ctx,
        {
          status_code: 400,
          api_error: {
            type: "invalid_request_error",
            message: deleted.error.message,
          },
        },
        deleted.error
      );
    }

    return ctx.json({ deleted: deleted.value });
  }
);

export default app;

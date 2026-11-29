import {
  CostDashboardQuerySchema,
  getCostDashboard,
} from "@app/lib/api/costs/dashboard";
import {
  deleteCostManualEntry,
  upsertCostManualEntry,
} from "@app/lib/api/costs/manual_entries";
import type {
  GetCostDashboardResponseBody,
  PostCostCollectResponseBody,
  PutCostManualEntryRequestBody,
  PutCostManualEntryResponseBody,
} from "@app/lib/api/costs/types";
import { launchCostCollectorWorkflow } from "@app/temporal/cost_collector/client";
import { pokeApp } from "@front-api/middlewares/ctx";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

// Mounted at /api/poke/cost. Inherits pokeAuth from the parent poke sub-app:
// super-user only, workspace-independent — this is the platform-wide surface
// of the Cost & Architecture dashboard (spec #505). Same payload as the
// workspace-scoped routes, minus the flag/role gates.
const app = pokeApp();

/** @ignoreswagger */
app.get(
  "/",
  validate("query", CostDashboardQuerySchema),
  async (ctx): HandlerResult<GetCostDashboardResponseBody> => {
    const { days } = ctx.req.valid("query");

    const dashboard = await getCostDashboard({ days });

    return ctx.json(dashboard);
  }
);

/** @ignoreswagger */
app.post(
  "/collect",
  async (ctx): HandlerResult<PostCostCollectResponseBody> => {
    // Same seam as the workspace route: returns as soon as Temporal accepts the
    // workflow; the dashboard picks the outcome up on its next poll.
    const launched = await launchCostCollectorWorkflow();
    if (launched.isErr()) {
      return apiError(
        ctx,
        {
          status_code: launched.error.type === "already_running" ? 409 : 500,
          api_error: {
            type:
              launched.error.type === "already_running"
                ? "invalid_request_error"
                : "internal_server_error",
            message: launched.error.message,
          },
        },
        launched.error
      );
    }

    return ctx.json({ started: true });
  }
);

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

/** @ignoreswagger */
app.put(
  "/manual-entries",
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
  "/manual-entries",
  validate("query", DeleteCostManualEntryRequestQuerySchema),
  async (ctx): HandlerResult<{ deleted: boolean }> => {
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

import {
  GENERIC_ERROR_MESSAGE,
  generateScheduleRule,
  INVALID_TIMEZONE_MESSAGE,
  TOO_FREQUENT_MESSAGE,
} from "@app/lib/api/assistant/configuration/triggers";
import logger from "@app/logger/logger";
import type { PostTextAsCronRuleResponseBody } from "@app/types/api/assistant/configuration/triggers";
import type { ScheduleConfig } from "@app/types/assistant/triggers";
import { workspaceApp } from "@front-api/middlewares/ctx";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { z } from "zod";

function scheduleConfigToResponse(
  config: ScheduleConfig
): PostTextAsCronRuleResponseBody {
  if (config.type === "interval") {
    return {
      type: "interval",
      intervalDays: config.intervalDays,
      dayOfWeek: config.dayOfWeek,
      hour: config.hour,
      minute: config.minute,
      timezone: config.timezone,
    };
  }
  return {
    type: "cron",
    cronRule: "cron" in config ? config.cron : "",
    timezone: config.timezone,
  };
}

const PostTextAsCronRuleRequestBodySchema = z.object({
  naturalDescription: z.string(),
  defaultTimezone: z.string(),
});

// Mounted at /api/w/:wId/assistant/agent_configurations/text_as_cron_rule.
const app = workspaceApp();

/** @ignoreswagger */
app.post(
  "/",
  validate("json", PostTextAsCronRuleRequestBodySchema),
  async (ctx): HandlerResult<PostTextAsCronRuleResponseBody> => {
    const auth = ctx.get("auth");
    const body = ctx.req.valid("json");

    const r = await generateScheduleRule(auth, body);

    if (r.isErr()) {
      // The user-facing message is deliberately generic; log the underlying
      // failure so generation outages (model not served, LLM errors) are
      // diagnosable from logs instead of surfacing as "try rephrasing".
      // Sentinel messages describe the user's own input (bad timezone, too
      // frequent) — those are expected outcomes, not errors worth logging.
      const isUserInputError = [
        INVALID_TIMEZONE_MESSAGE,
        TOO_FREQUENT_MESSAGE,
      ].includes(r.error.message);
      if (!isUserInputError) {
        logger.error(
          {
            workspaceId: auth.getNonNullableWorkspace().sId,
            error: r.error,
          },
          "Failed to generate schedule rule from natural language"
        );
      }
      const cleanMessage = isUserInputError
        ? r.error.message
        : GENERIC_ERROR_MESSAGE;
      return apiError(ctx, {
        status_code: 500,
        api_error: {
          type: "internal_server_error",
          message: cleanMessage,
        },
      });
    }

    return ctx.json(scheduleConfigToResponse(r.value));
  }
);

export default app;

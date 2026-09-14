import { MCPError } from "@app/lib/actions/mcp_errors";
import type {
  ToolHandlerExtra,
  ToolHandlers,
} from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { buildTools } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import {
  type IrepsLoginStartResponse,
  type IrepsLoginStatusResponse,
  type IrepsLoginStepResponse,
  type IrepsSearchResponse,
  type IrepsTenderResponse,
  irepsClient,
} from "@app/lib/api/actions/servers/ireps/client";
import { IREPS_TOOLS_METADATA } from "@app/lib/api/actions/servers/ireps/metadata";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

type ToolContent = CallToolResult["content"];
type HandlerResult = Result<ToolContent, MCPError>;

// Cap the payload handed to the model; the full result set stays retrievable
// by narrower queries.
const MAX_RESULTS_IN_OUTPUT = 25;

const textResult = (payload: unknown): HandlerResult =>
  new Ok([{ type: "text" as const, text: JSON.stringify(payload, null, 2) }]);

const sidecarFailure = (error: unknown): HandlerResult =>
  new Err(
    new MCPError(
      `IREPS sidecar call failed: ${normalizeError(error).message}`,
      { tracked: false }
    )
  );

function handleSearchOutcome(res: IrepsSearchResponse): HandlerResult {
  switch (res.outcome) {
    case "ok":
      return textResult({
        outcome: "ok",
        total: res.total,
        returned: res.results.slice(0, MAX_RESULTS_IN_OUTPUT).length,
        results: res.results.slice(0, MAX_RESULTS_IN_OUTPUT),
      });
    case "login_required":
      return textResult({
        outcome: "login_required",
        guidance:
          "The IREPS session is expired. Ask the user to re-login via the relay: " +
          "call ireps_login_start, show the captcha image, collect the code, then " +
          "ireps_login_submit_captcha, collect the SMS OTP, then " +
          "ireps_login_submit_otp — then retry the search.",
      });
    case "site_changed":
      return textResult({
        outcome: "site_changed",
        detail: res.detail ?? null,
        guidance:
          "IREPS's pages changed shape and the sidecar could not parse them. " +
          "Tell the user IREPS search is temporarily broken and should be reported.",
      });
    case "rate_limited":
      return textResult({
        outcome: "rate_limited",
        guidance:
          "The IREPS search rate ceiling was hit. Wait before retrying; do not loop.",
      });
  }
}

function handleTenderOutcome(res: IrepsTenderResponse): HandlerResult {
  switch (res.outcome) {
    case "ok":
      return textResult({ outcome: "ok", tender: res.tender });
    case "login_required":
      return textResult({
        outcome: "login_required",
        guidance:
          "The IREPS session is expired; run the login relay (ireps_login_start).",
      });
    case "not_found":
      return textResult({ outcome: "not_found" });
  }
}

async function handleSearch(
  { query, filters }: { query: string; filters?: Record<string, string> },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    return handleSearchOutcome(await irepsClient.search(query, filters));
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleGetTender(
  { tenderId }: { tenderId: string },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    return handleTenderOutcome(await irepsClient.getTender(tenderId));
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginStatus(
  _params: Record<string, never>,
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: IrepsLoginStatusResponse = await irepsClient.loginStatus();
    return textResult(res);
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginStart(
  _params: Record<string, never>,
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: IrepsLoginStartResponse = await irepsClient.loginStart();
    const text =
      res.state === "awaiting_captcha" && res.captcha
        ? {
            type: "text" as const,
            text:
              "IREPS captcha ready. Show the image to the user and ask them to " +
              "type the code, then call ireps_login_submit_captcha with it. " +
              "No SMS is sent until the captcha is accepted.",
          }
        : {
            type: "text" as const,
            text: JSON.stringify(res),
          };
    // The image block leads so the chat renders the captcha prominently.
    const content: ToolContent =
      res.state === "awaiting_captcha" && res.captcha
        ? [
            {
              type: "image" as const,
              mimeType: res.captcha.mimeType,
              data: res.captcha.data,
            },
            text,
          ]
        : [text];
    return new Ok(content);
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginSubmitCaptcha(
  { captchaText }: { captchaText: string },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: IrepsLoginStepResponse =
      await irepsClient.loginSubmitCaptcha(captchaText);
    const guidance =
      res.state === "awaiting_otp"
        ? "Captcha accepted and Get OTP clicked — the user's phone receives the SMS. " +
          "Collect the OTP and call ireps_login_submit_otp."
        : undefined;
    return textResult(guidance ? { ...res, guidance } : res);
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginSubmitOtp(
  { otp }: { otp: string },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: IrepsLoginStepResponse = await irepsClient.loginSubmitOtp(otp);
    const guidance =
      res.state === "logged_in"
        ? "Logged in — the session is stored. Retry the IREPS search now."
        : undefined;
    return textResult(guidance ? { ...res, guidance } : res);
  } catch (error) {
    return sidecarFailure(error);
  }
}

const handlers: ToolHandlers<typeof IREPS_TOOLS_METADATA> = {
  ireps_search: handleSearch,
  ireps_get_tender: handleGetTender,
  ireps_login_status: handleLoginStatus,
  ireps_login_start: handleLoginStart,
  ireps_login_submit_captcha: handleLoginSubmitCaptcha,
  ireps_login_submit_otp: handleLoginSubmitOtp,
};

export const TOOLS = buildTools(IREPS_TOOLS_METADATA, handlers);

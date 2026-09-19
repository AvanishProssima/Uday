import { MCPError } from "@app/lib/actions/mcp_errors";
import type {
  ToolHandlerExtra,
  ToolHandlers,
} from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { buildTools } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import {
  type WebSessionFetchResponse,
  type WebSessionImage,
  type WebSessionLoginStartResponse,
  type WebSessionLoginState,
  type WebSessionLoginStatusResponse,
  type WebSessionLoginStepResponse,
  webSessionClient,
} from "@app/lib/api/actions/servers/web_session/client";
import { WEB_SESSION_TOOLS_METADATA } from "@app/lib/api/actions/servers/web_session/metadata";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

type ToolContent = CallToolResult["content"];
type HandlerResult = Result<ToolContent, MCPError>;

// Cap the page text handed to the model; ask for a narrower fetch (or a
// screenshot) when a page is bigger than this.
const MAX_CONTENT_CHARS = 50_000;

const textResult = (payload: unknown): HandlerResult =>
  new Ok([{ type: "text" as const, text: JSON.stringify(payload, null, 2) }]);

// The image block leads so the chat renders the image prominently (captcha,
// fetch screenshot).
function imagePlusTextContent(
  image: WebSessionImage,
  text: string
): ToolContent {
  return [
    { type: "image" as const, mimeType: image.mimeType, data: image.data },
    { type: "text" as const, text },
  ];
}

const sidecarFailure = (error: unknown): HandlerResult =>
  new Err(
    new MCPError(
      `Web-session sidecar call failed: ${normalizeError(error).message}`,
      { tracked: false }
    )
  );

const guidanceFor = (state: WebSessionLoginState): string | undefined => {
  switch (state) {
    case "awaiting_captcha":
      return "Captcha rejected — show the user a fresh captcha via web_session_login_start.";
    case "awaiting_otp":
      return "Captcha accepted and the OTP was requested — the user's phone receives the SMS. Collect it and call web_session_login_submit_otp.";
    case "logged_in":
      return "Logged in — the session is stored. Retry the fetch now; it will be authenticated.";
    case "login_failed":
      return undefined; // the reason field carries the specifics
    case "none":
    case "expired":
      return (
        "No active session — start the relay with web_session_login_start " +
        "(ask the user for their registered mobile number first)."
      );
  }
};

// Every state-carrying response (status, login steps, a login_start that did
// not produce a captcha) reaches the agent with next-step guidance — the
// agent should never have to guess what to do from a bare state (#203 story 4).
function loginStateResult<T extends { state: WebSessionLoginState }>(
  res: T
): HandlerResult {
  const guidance = guidanceFor(res.state);
  return textResult(guidance ? { ...res, guidance } : res);
}

async function handleFetch(
  {
    url,
    screenshot,
    actions,
  }: { url: string; screenshot?: boolean; actions?: unknown },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: WebSessionFetchResponse = await webSessionClient.fetch(
      url,
      screenshot,
      actions
    );
    if (res.outcome === "error") {
      return textResult(res);
    }
    if (res.outcome === "login_required") {
      return textResult({
        outcome: "login_required",
        site: res.site,
        guidance:
          `A login is required for ${res.site} — start the relay with ` +
          `web_session_login_start (site: ${res.site}, the user's registered ` +
          `mobile), complete the captcha and OTP steps with the user, then ` +
          `retry this fetch.`,
      });
    }
    const truncated = res.content.length > MAX_CONTENT_CHARS;
    const payload = {
      outcome: "ok" as const,
      url: res.url,
      title: res.title,
      sessionUsed: res.sessionUsed,
      ...(res.actionsApplied ? { actionsApplied: res.actionsApplied } : {}),
      content: truncated
        ? res.content.slice(0, MAX_CONTENT_CHARS) +
          "\n[... truncated — fetch a narrower page or a screenshot]"
        : res.content,
    };
    const text = JSON.stringify(payload, null, 2);
    const content: ToolContent = res.screenshot
      ? imagePlusTextContent(res.screenshot, text)
      : [{ type: "text" as const, text }];
    return new Ok(content);
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginStatus(
  { site }: { site: string },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: WebSessionLoginStatusResponse =
      await webSessionClient.loginStatus(site);
    return loginStateResult(res);
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginStart(
  {
    site,
    mobile,
    solve,
  }: { site: string; mobile: string; solve?: "auto" | "human" },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: WebSessionLoginStartResponse = await webSessionClient.loginStart(
      site,
      mobile,
      solve
    );
    const captcha = res.state === "awaiting_captcha" ? res.captcha : undefined;
    if (!captcha) {
      return loginStateResult(res);
    }
    return new Ok(
      imagePlusTextContent(
        captcha,
        "Login captcha ready. Show the image to the user and ask them to " +
          "type the code, then call web_session_login_submit_captcha with it. " +
          "No SMS is sent until the captcha is accepted."
      )
    );
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginSubmitCaptcha(
  { site, captchaText }: { site: string; captchaText: string },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: WebSessionLoginStepResponse =
      await webSessionClient.loginSubmitCaptcha(site, captchaText);
    return loginStateResult(res);
  } catch (error) {
    return sidecarFailure(error);
  }
}

async function handleLoginSubmitOtp(
  { site, otp }: { site: string; otp: string },
  _extra: ToolHandlerExtra
): Promise<HandlerResult> {
  try {
    const res: WebSessionLoginStepResponse =
      await webSessionClient.loginSubmitOtp(site, otp);
    return loginStateResult(res);
  } catch (error) {
    return sidecarFailure(error);
  }
}

const handlers: ToolHandlers<typeof WEB_SESSION_TOOLS_METADATA> = {
  web_session_fetch: handleFetch,
  web_session_status: handleLoginStatus,
  web_session_login_start: handleLoginStart,
  web_session_login_submit_captcha: handleLoginSubmitCaptcha,
  web_session_login_submit_otp: handleLoginSubmitOtp,
};

export const TOOLS = buildTools(WEB_SESSION_TOOLS_METADATA, handlers);

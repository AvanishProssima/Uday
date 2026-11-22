import { usePathParam } from "@app/lib/platform";
import {
  postWhatsAppEmbeddedSignupComplete,
  useWhatsAppEmbeddedSignupConfig,
} from "@app/lib/swr/whatsapp";
import logger from "@app/logger/logger";
import { Button } from "@uday-tt/sparkle";
import { useCallback, useEffect, useRef, useState } from "react";

// The in-product Embedded Signup v4 launcher (ticket #459) — the page the
// `whatsapp` OAuth provider's setupUri opens (in a popup, via the standard
// `setupOAuthConnection` machinery). It runs Meta's FB.login with the
// Tech-Provider config (runway #431), collects the callback's `code` and
// the session's `waba_id`/`phone_number_id`, posts them to the server-side
// completion flow, and reports back to the connect dialog with the same
// `connection_finalized` postMessage contract as OAuthFinalizePage — so the
// dialog machinery needs zero changes.
//
// When the deployment is not configured yet (no Meta app identity — the
// state until the Tech Provider approval lands), the page says so honestly
// instead of attempting the flow.

interface FBAuthResponse {
  code?: string;
  accessToken?: string;
}

interface FBLoginResult {
  authResponse: FBAuthResponse | null;
  err?: { errorMessage?: string; errCode?: number };
}

interface FBApi {
  init: (options: {
    appId: string;
    cookie: boolean;
    xfbml: boolean;
    version: string;
  }) => void;
  login: (
    callback: (result: FBLoginResult) => void,
    options: {
      config_id: string;
      response_type: "code";
      override_default_response_type: boolean;
      extras: { setup: Record<string, never> };
    }
  ) => void;
}

declare global {
  interface Window {
    FB?: FBApi;
  }
}

// Embedded Signup v4 session messages arrive from the Facebook window as
// WA_EMBEDDED_SIGNUP payloads (docs: developers.facebook.com/docs/
// whatsapp/embedded-signup — v4 only since the v2/v3 sunset).
interface WhatsAppEmbeddedSignupSession {
  type?: string;
  event?: string;
  data?: {
    wa_waba_id?: string;
    wa_phone_number_id?: string;
    wa_business_id?: string;
    wa_error_message?: string;
    wa_error_code?: number;
  };
}

const FB_SDK_URL = "https://connect.facebook.net/en_US/sdk.js";
const FB_SDK_ORIGIN = "https://www.facebook.com";
const FB_GRAPH_VERSION = "v23.0";

function loadFacebookSdk(): Promise<FBApi> {
  return new Promise((resolve, reject) => {
    if (window.FB) {
      resolve(window.FB);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${FB_SDK_URL}"]`
    );
    if (existing) {
      existing.addEventListener("load", () => {
        if (window.FB) {
          resolve(window.FB);
        } else {
          reject(new Error("Facebook SDK loaded but FB is unavailable"));
        }
      });
      existing.addEventListener("error", () => {
        reject(new Error("Failed to load the Facebook SDK"));
      });
      return;
    }
    const script = document.createElement("script");
    script.src = FB_SDK_URL;
    script.async = true;
    script.addEventListener("load", () => {
      if (window.FB) {
        resolve(window.FB);
      } else {
        reject(new Error("Facebook SDK loaded but FB is unavailable"));
      }
    });
    script.addEventListener("error", () => {
      reject(new Error("Failed to load the Facebook SDK"));
    });
    document.body.appendChild(script);
  });
}

function isEmbeddedSignupSession(
  payload: unknown
): payload is WhatsAppEmbeddedSignupSession {
  return (
    typeof payload === "object" &&
    payload !== null &&
    (payload as { type?: unknown }).type === "WA_EMBEDDED_SIGNUP"
  );
}

interface Props {
  workspaceId: string;
}

export function WhatsAppEmbeddedSignupLauncher({ workspaceId }: Props) {
  const { signupConfig, isLoading: isConfigLoading } =
    useWhatsAppEmbeddedSignupConfig({ workspaceId });

  const [status, setStatus] = useState<
    "idle" | "starting" | "signing" | "completing" | "done" | "error"
  >("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // The Embedded Signup session carries the waba/phone ids while FB.login's
  // authResponse carries the code; both must be present to complete.
  const sessionRef = useRef<WhatsAppEmbeddedSignupSession["data"] | null>(null);
  const authCodeRef = useRef<string | null>(null);
  const startedRef = useRef(false);

  const reportToOpener = useCallback((message: Record<string, unknown>) => {
    const openerOrigin = new URLSearchParams(window.location.search).get(
      "opener_origin"
    );
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(
        message,
        openerOrigin ?? window.location.origin
      );
    } else {
      try {
        const channel = new BroadcastChannel("oauth_finalize");
        channel.postMessage(message);
        setTimeout(() => channel.close(), 100);
      } catch (e) {
        logger.error({ err: e }, "WhatsApp ES: BroadcastChannel failed");
      }
    }
  }, []);

  const completeSignup = useCallback(async () => {
    const code = authCodeRef.current;
    const session = sessionRef.current;
    const wabaId = session?.wa_waba_id;
    const phoneNumberId = session?.wa_phone_number_id;
    if (!code || !wabaId || !phoneNumberId) {
      return;
    }
    setStatus("completing");
    const result = await postWhatsAppEmbeddedSignupComplete({
      workspaceId,
      code,
      wabaId,
      phoneNumberId,
    });
    if (result.isErr()) {
      setStatus("error");
      setErrorMessage(result.error.message);
      reportToOpener({
        type: "connection_finalized",
        provider: "whatsapp",
        error: result.error.message,
      });
      return;
    }
    setStatus("done");
    reportToOpener({
      type: "connection_finalized",
      provider: "whatsapp",
      connection: result.value.connection,
    });
    setTimeout(() => {
      window.close();
    }, 500);
  }, [reportToOpener, workspaceId]);

  const maybeComplete = useCallback(() => {
    if (authCodeRef.current && sessionRef.current?.wa_waba_id) {
      void completeSignup();
    }
  }, [completeSignup]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== FB_SDK_ORIGIN ||
        !isEmbeddedSignupSession(event.data)
      ) {
        return;
      }
      if (event.data.data?.wa_waba_id) {
        sessionRef.current = event.data.data;
      }
      if (event.data.data?.wa_error_message) {
        setStatus("error");
        setErrorMessage(event.data.data.wa_error_message);
        reportToOpener({
          type: "connection_finalized",
          provider: "whatsapp",
          error: event.data.data.wa_error_message,
        });
        return;
      }
      if (event.data.event === "FINISH") {
        maybeComplete();
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [maybeComplete, reportToOpener]);

  const startSignup = useCallback(async () => {
    if (
      !signupConfig?.enabled ||
      !signupConfig.appId ||
      !signupConfig.configId
    ) {
      return;
    }
    setStatus("starting");
    let fb: FBApi;
    try {
      fb = await loadFacebookSdk();
    } catch (e) {
      setStatus("error");
      setErrorMessage(
        e instanceof Error ? e.message : "Failed to load the Facebook SDK"
      );
      return;
    }
    fb.init({
      appId: signupConfig.appId,
      cookie: true,
      xfbml: false,
      version: FB_GRAPH_VERSION,
    });
    setStatus("signing");
    fb.login(
      (result) => {
        if (result.err || !result.authResponse?.code) {
          const message =
            result.err?.errorMessage ??
            "Embedded Signup was cancelled or failed.";
          setStatus("error");
          setErrorMessage(message);
          reportToOpener({
            type: "connection_finalized",
            provider: "whatsapp",
            error: message,
          });
          return;
        }
        authCodeRef.current = result.authResponse.code;
        maybeComplete();
      },
      {
        config_id: signupConfig.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {} },
      }
    );
  }, [maybeComplete, reportToOpener, signupConfig]);

  // Auto-start once the config is available — the launcher page opens in a
  // popup explicitly to run the flow; no second click.
  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    if (signupConfig?.enabled) {
      startedRef.current = true;
      void startSignup();
    }
  }, [signupConfig, startSignup]);

  if (isConfigLoading || status === "idle") {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-element-700">Preparing WhatsApp connection…</p>
      </div>
    );
  }

  if (!signupConfig?.enabled) {
    return (
      <div className="flex h-64 items-center justify-center px-8">
        <div className="text-center">
          <p className="text-element-700 font-medium">
            WhatsApp connection is not available yet.
          </p>
          <p className="mt-2 text-sm text-element-600">
            This deployment is awaiting the Meta Tech Provider setup. Once it is
            configured, connect the workspace's WhatsApp number here.
          </p>
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 px-8">
        <p className="text-element-700">
          WhatsApp connection failed: {errorMessage ?? "unknown error"}
        </p>
        <Button
          label="Retry"
          onClick={() => {
            startedRef.current = false;
            setStatus("idle");
            setErrorMessage(null);
            void startSignup();
          }}
        />
      </div>
    );
  }

  if (status === "done") {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-element-700">
          WhatsApp connected. This window closes automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-64 items-center justify-center">
      <p className="text-element-700">
        {status === "completing"
          ? "Setting up your WhatsApp number…"
          : "Continue in the Facebook window…"}
      </p>
    </div>
  );
}

// Route-level wrapper: reads :wId from the SPA route.
export function WhatsAppEmbeddedSignupPage() {
  const wId = usePathParam("wId");
  if (!wId) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-element-700">Invalid WhatsApp setup link.</p>
      </div>
    );
  }
  return <WhatsAppEmbeddedSignupLauncher workspaceId={wId} />;
}

import {
  type Host,
  LITELLM_HOST,
} from "@app/lib/model_constructors/types/hosts";
import { isDevelopment } from "@app/types/shared/env";
import { EnvironmentConfig } from "@app/types/shared/utils/config";

export const PRODUCTION_UDAY_API = "https://uday.prossimatech.com";

// Pluggable base URL resolver (e.g. RegionContext in the SPA).
let baseUrlResolver: (() => string) | null = null;

export function setBaseUrlResolver(fn: (() => string) | null): void {
  baseUrlResolver = fn;
}

// Returns the resolver's URL if set, or empty string.
// Used by clientFetch to decide whether to rewrite relative URLs (SPA cross-origin only).
export function getBaseUrl(): string {
  return baseUrlResolver?.() || "";
}

// Pluggable default RequestInit resolver (e.g. credentials/headers per context).
// The resolver may be async (e.g. to call getAccessToken() which refreshes expired tokens).
let defaultInitResolver: (() => Promise<RequestInit>) | null = null;

export function setDefaultInitResolver(
  fn: (() => Promise<RequestInit>) | null
): void {
  defaultInitResolver = fn;
}

export function getDefaultInit(): Promise<RequestInit> | null {
  return defaultInitResolver?.() ?? null;
}

const config = {
  // Dynamic API base URL: uses a custom resolver when set (SPA region switching),
  // otherwise falls back to getClientFacingUrl().
  getApiBaseUrl: (): string => {
    const url = baseUrlResolver?.();
    if (url) {
      return url;
    }

    // We override the NEXT_PUBLIC_UDAY_API_URL in `front-internal` to ensure that the
    // uploadUrl returned by the file API points to the `http://front-internal-service` and not our
    // public API URL.
    let override = EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_INTERNAL_API_URL"
    );
    if (override) {
      return override;
    }

    // Using process.env here to make sure the function is usable on the client side.
    if (!process.env.NEXT_PUBLIC_UDAY_API_URL) {
      throw new Error("NEXT_PUBLIC_UDAY_API_URL is not set");
    }
    return process.env.NEXT_PUBLIC_UDAY_API_URL;
  },

  getStaticWebsiteUrl: (): string => {
    // Using process.env here to make sure the function is usable on the client side.
    if (!process.env.NEXT_PUBLIC_UDAY_STATIC_WEBSITE_URL) {
      throw new Error("NEXT_PUBLIC_UDAY_STATIC_WEBSITE_URL is not set");
    }
    return process.env.NEXT_PUBLIC_UDAY_STATIC_WEBSITE_URL;
  },
  // URL for the main app pages (/w/..., /share/..., etc.).
  // Use this for page URLs, not API endpoints.
  getAppUrl: (): string => {
    // Using process.env here to make sure the function is usable on the client side.
    if (!process.env.NEXT_PUBLIC_UDAY_APP_URL) {
      throw new Error("NEXT_PUBLIC_UDAY_APP_URL is required");
    }

    return process.env.NEXT_PUBLIC_UDAY_APP_URL;
  },
  // URL for the poke app (front-spa). Falls back to getClientFacingUrl()/poke when not set.
  getPokeAppUrl: (): string => {
    return EnvironmentConfig.getEnvVariable("POKE_APP_URL");
  },
  // Client-safe flag baked into the SPA build: render the "Continue with
  // Zoho" button on the sign-in screen only when this environment has the
  // Zoho OIDC connection configured ("1"). Server-side, /api/workos/login
  // independently refuses provider=Zoho without WORKOS_ZOHO_CONNECTION_ID,
  // so a stale bake can't strand the user.
  isZohoLoginEnabled: (): boolean => {
    return process.env.NEXT_PUBLIC_UDAY_ZOHO_LOGIN === "1";
  },
  // Kill switch for the in-app sign-in screen + first-login plan selection
  // (PR #442). Default OFF ("absent = off"): the product behaves exactly as
  // before the feature — logout returns to the marketing site, fresh
  // workspace creators go straight to /welcome, and new workspaces don't
  // get the prepaid-packs flag at creation. Flip to "true" (front-api +
  // front-workers task-def env + roll) and upload the matching SPA bundle
  // to activate. The provider passthrough and the choose-free endpoint
  // stay reachable in either state (inert until the SPA calls them).
  isLoginScreenEnabled: (): boolean => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("LOGIN_SCREEN_ENABLED") ===
      "true"
    );
  },
  // For OAuth/WorkOS redirects. Allows overriding the redirect base URL separately
  // from NEXT_PUBLIC_UDAY_API_URL. Falls back to getClientFacingUrl() when not set.
  getAuthRedirectBaseUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("UDAY_AUTH_REDIRECT_BASE_URL") ??
      config.getApiBaseUrl()
    );
  },
  getUdayInviteTokenSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_INVITE_TOKEN_SECRET");
  },
  getIPInfoApiToken: (): string => {
    return EnvironmentConfig.getEnvVariable("IPINFO_API_TOKEN");
  },
  getSendgridApiKey: (): string => {
    return EnvironmentConfig.getEnvVariable("SENDGRID_API_KEY");
  },
  // Dedicated Anthropic API key scoped to our EAP workspace. Optional: only set
  // in deployments that serve EAP models (those with `useEapKey` in their config).
  getAnthropicEapApiKey: (): string | null => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("ANTHROPIC_EAP_API_KEY") ?? null
    );
  },
  // Anthropic API key for Uday-managed features (e.g. the Academy quiz chat).
  // Optional: only set in deployments that serve these features.
  getUdayManagedAnthropicApiKey: (): string | null => {
    return (
      EnvironmentConfig.getOptionalEnvVariable(
        "UDAY_MANAGED_ANTHROPIC_API_KEY"
      ) ?? null
    );
  },
  getSupportEmailAddress: (): { name: string; email: string } => {
    return {
      name: "Uday team",
      email: "ashish@prossimatech.com",
    };
  },
  getInvitationEmailTemplate: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "SENDGRID_INVITATION_EMAIL_TEMPLATE_ID"
    );
  },
  getInvitationReminderEmailTemplate: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "SENDGRID_INVITATION_REMINDER_EMAIL_TEMPLATE_ID"
    );
  },
  getGenericEmailTemplate: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "SENDGRID_GENERIC_EMAIL_TEMPLATE_ID"
    );
  },
  getStripePublishableKey: (): string => {
    // Using process.env here to make sure the function is usable on the client side.
    if (!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY) {
      throw new Error("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not set");
    }
    return process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  },
  getTurnstileSiteKey: (): string => {
    // Using process.env here to make sure the function is usable on the client side.
    if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) {
      return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    }
    // Cloudflare-published "always passes" dummy sitekey for local dev:
    // https://developers.cloudflare.com/turnstile/troubleshooting/testing/
    if (isDevelopment()) {
      // return "3x00000000000000000000FF"; // forces interactive challenge
      // return "2x00000000000000000000AB"; // always fails and visible
      return "1x00000000000000000000AA"; // always succeeds and visible
    }
    throw new Error("NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set");
  },
  getTurnstileSecretKey: (): string => {
    // Cloudflare-published "always validates" dummy secret for local dev:
    // https://developers.cloudflare.com/turnstile/troubleshooting/testing/
    if (isDevelopment()) {
      // return "2x0000000000000000000000000000000AA" // always fails validation
      return "1x0000000000000000000000000000000AA"; // always passes validation
    }
    return EnvironmentConfig.getEnvVariable("TURNSTILE_SECRET_KEY");
  },
  getStripeSecretKey: (): string => {
    return EnvironmentConfig.getEnvVariable("STRIPE_SECRET_KEY");
  },
  getStripeSecretWebhookKey: (): string => {
    return EnvironmentConfig.getEnvVariable("STRIPE_SECRET_WEBHOOK_KEY");
  },
  getRazorpayKeyId: (): string => {
    return EnvironmentConfig.getEnvVariable("RAZORPAY_KEY_ID");
  },
  getRazorpayKeySecret: (): string => {
    return EnvironmentConfig.getEnvVariable("RAZORPAY_KEY_SECRET");
  },
  getRazorpayWebhookSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("RAZORPAY_WEBHOOK_SECRET");
  },
  // Twilio (workspace verification - OTP).
  getTwilioAccountSid: (): string => {
    return EnvironmentConfig.getEnvVariable("TWILIO_ACCOUNT_SID");
  },
  getTwilioAuthToken: (): string => {
    return EnvironmentConfig.getEnvVariable("TWILIO_AUTH_TOKEN");
  },
  getTwilioVerifyServiceSid: (): string => {
    return EnvironmentConfig.getEnvVariable("TWILIO_VERIFY_SERVICE_SID");
  },
  // Persona (workspace verification - phone risk).
  getPersonaApiKey: (): string => {
    return EnvironmentConfig.getEnvVariable("PERSONA_API_KEY");
  },
  getServiceAccount: (): string => {
    return EnvironmentConfig.getEnvVariable("SERVICE_ACCOUNT");
  },
  // When true, the GCS client uses Application Default Credentials instead of
  // the SERVICE_ACCOUNT key file. In production this means Workload Identity
  // (metadata server); in local dev this means the file at
  // GOOGLE_APPLICATION_CREDENTIALS (from `gcloud auth application-default
  // login`). Useful when the GCP org blocks service-account key creation.
  getGcpUseAdc: (): boolean => {
    return EnvironmentConfig.getOptionalEnvVariable("GCP_USE_ADC") === "true";
  },
  getPostHogApiKey: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("NEXT_PUBLIC_POSTHOG_KEY");
  },
  getCustomerIoSiteId: (): string => {
    return EnvironmentConfig.getEnvVariable("CUSTOMERIO_SITE_ID");
  },
  getCustomerIoApiKey: (): string => {
    return EnvironmentConfig.getEnvVariable("CUSTOMERIO_API_KEY");
  },
  getCustomerIoEnabled: (): boolean => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("CUSTOMERIO_ENABLED") === "true"
    );
  },
  // Used for communication of front to (itself in prod) for uday-apps execution.
  getUdayDevelopmentSystemAPIKey: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_DEVELOPMENT_SYSTEM_API_KEY");
  },
  getUdayDevelopmentWorkspaceId: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_DEVELOPMENT_WORKSPACE_ID");
  },
  getCoreAPIConfig: (): { url: string; apiKey: string | null } => {
    return {
      url: EnvironmentConfig.getEnvVariable("CORE_API"),
      apiKey: EnvironmentConfig.getOptionalEnvVariable("CORE_API_KEY") ?? null,
    };
  },
  getConnectorsAPIConfig: (): {
    url: string;
    secret: string;
    webhookSecret: string;
  } => {
    return {
      url: EnvironmentConfig.getEnvVariable("CONNECTORS_API"),
      secret: EnvironmentConfig.getEnvVariable("UDAY_CONNECTORS_SECRET"),
      webhookSecret: EnvironmentConfig.getEnvVariable(
        "UDAY_CONNECTORS_WEBHOOKS_SECRET"
      ),
    };
  },
  getUdayAPIConfig: (): { url: string; nodeEnv: string } => {
    return {
      // Uday production API URL is hardcoded for now.
      url:
        EnvironmentConfig.getOptionalEnvVariable("UDAY_PROD_API") ??
        PRODUCTION_UDAY_API,
      nodeEnv:
        // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
        EnvironmentConfig.getOptionalEnvVariable("NODE_ENV") || "development",
    };
  },
  getVizJwtSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("VIZ_JWT_SECRET");
  },
  getAcademyJwtSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_ACADEMY_JWT_SECRET");
  },
  getSandboxJwtSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_SANDBOX_JWT_SECRET");
  },
  getEgressProxyJwtSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("EGRESS_PROXY_JWT_SECRET");
  },
  getEgressProxyHost: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("EGRESS_PROXY_HOST");
  },
  getEgressProxyPort: (): number => {
    const value =
      EnvironmentConfig.getOptionalEnvVariable("EGRESS_PROXY_PORT") ?? "4443";
    const port = Number.parseInt(value, 10);

    if (Number.isNaN(port) || port <= 0) {
      throw new Error("EGRESS_PROXY_PORT must be a positive integer");
    }

    return port;
  },
  getEgressProxyTlsName: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("EGRESS_PROXY_TLS_NAME");
  },
  getBrowserlessBaseUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("BROWSERLESS_BASE_URL") ??
      "https://production-sfo.browserless.io"
    );
  },
  getBrowserlessAttemptTimeoutMs: (): number => {
    const value =
      EnvironmentConfig.getOptionalEnvVariable(
        "BROWSERLESS_ATTEMPT_TIMEOUT_MS"
      ) ?? "30000";
    const timeoutMs = Number.parseInt(value, 10);

    if (Number.isNaN(timeoutMs) || timeoutMs <= 0) {
      throw new Error(
        "BROWSERLESS_ATTEMPT_TIMEOUT_MS must be a positive integer"
      );
    }

    return timeoutMs;
  },
  getWebSessionBaseUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("WEB_SESSION_BASE_URL") ??
      // The web-session ECS family's Cloud Map name (#205) — same shape as
      // the BROWSERLESS_BASE_URL prod default; override per environment.
      "http://web-session.prossima.internal:3010"
    );
  },
  getEgressPolicyBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("EGRESS_PROXY_POLICY_BUCKET");
  },
  getEgressProxyInternalUrl: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "EGRESS_PROXY_INTERNAL_URL"
    );
  },
  getOAuthAPIConfig: (): { url: string; apiKey: string | null } => {
    return {
      url: EnvironmentConfig.getEnvVariable("OAUTH_API"),
      apiKey: EnvironmentConfig.getOptionalEnvVariable("OAUTH_API_KEY") ?? null,
    };
  },
  getRegionResolverSecret: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("REGION_RESOLVER_SECRET");
  },
  getRegion: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("REGION");
  },
  // OAuth
  getOAuthGithubApp: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_GITHUB_APP");
  },
  getOAuthGithubAppPlatformActions: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "OAUTH_GITHUB_APP_PLATFORM_ACTIONS"
    );
  },
  getOAuthGithubAppPersonalActions: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID"
    );
  },
  getOAuthGithubAppWebhooks: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "OAUTH_GITHUB_APP_WEBHOOKS_CLIENT_ID"
    );
  },
  getOAuthNotionClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_NOTION_CLIENT_ID");
  },
  getOAuthNotionPlatformActionsClientId: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "OAUTH_NOTION_PLATFORM_ACTIONS_CLIENT_ID"
    );
  },
  getOAuthConfluenceClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_CONFLUENCE_CLIENT_ID");
  },
  getOAuthConfluenceToolsClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_CONFLUENCE_TOOLS_CLIENT_ID");
  },
  getOAuthGoogleDriveClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_GOOGLE_DRIVE_CLIENT_ID");
  },
  getGoogleDrivePickerApiKey: (): string => {
    return EnvironmentConfig.getEnvVariable("GOOGLE_DRIVE_PICKER_API_KEY");
  },
  getOAuthSlackClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_SLACK_CLIENT_ID");
  },
  getOAuthSlackBotClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_SLACK_BOT_CLIENT_ID");
  },
  getOAuthSlackToolsClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_SLACK_TOOLS_CLIENT_ID");
  },
  // WhatsApp Embedded Signup (ticket #459; Meta runway #431): the Tech
  // Provider app identity the connect flow runs under. All three are
  // OPTIONAL until the runway delivers the app + config — unset means the
  // in-product connect surface reports WhatsApp as not configured (the
  // flow lights up with env alone, no code change).
  getWhatsAppMetaAppId: (): string | null => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_META_APP_ID") ?? null
    );
  },
  getWhatsAppMetaAppSecret: (): string | null => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_META_APP_SECRET") ??
      null
    );
  },
  getWhatsAppMetaConfigId: (): string | null => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_META_CONFIG_ID") ??
      null
    );
  },
  // The per-workspace monthly send cap override (ticket #461, decision #430
  // — the runaway-sweep safety valve). OPTIONAL: unset falls back to the
  // module default (front/lib/whatsapp/send_ledger.ts).
  getWhatsAppMonthlySendCap: (): number | null => {
    const raw = EnvironmentConfig.getOptionalEnvVariable(
      "WHATSAPP_MONTHLY_SEND_CAP"
    );
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  },
  getOAuthIntercomClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_INTERCOM_CLIENT_ID");
  },
  getOAuthGongClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_GONG_CLIENT_ID");
  },
  getOAuthMicrosoftClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_MICROSOFT_CLIENT_ID");
  },
  getOAuthMicrosoftToolsClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_MICROSOFT_TOOLS_CLIENT_ID");
  },
  getOAuthZendeskClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_ZENDESK_CLIENT_ID");
  },
  getOAuthProductboardClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_PRODUCTBOARD_CLIENT_ID");
  },
  getOAuthHubspotClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_HUBSPOT_CLIENT_ID");
  },
  getOAuthFreshserviceClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_FRESHWORKS_CLIENT_ID");
  },
  getOAuthFreshserviceDomain: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_FRESHWORKS_DOMAIN");
  },
  getOAuthJiraClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_JIRA_CLIENT_ID");
  },
  getOAuthMondayClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_MONDAY_CLIENT_ID");
  },
  getOAuthDiscordClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_DISCORD_CLIENT_ID");
  },
  getOAuthFathomClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_FATHOM_CLIENT_ID");
  },
  getDevOAuthRedirectBaseUrl: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "DEV_OAUTH_REDIRECT_BASE_URL"
    );
  },
  getOAuthLinearClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("OAUTH_LINEAR_CLIENT_ID");
  },

  // Text extraction.
  getTextExtractionUrl: (): string => {
    return EnvironmentConfig.getEnvVariable("TEXT_EXTRACTION_URL");
  },
  getDocumentRendererUrl: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("DOCUMENT_RENDERER_URL");
  },
  // In local dev Gotenberg runs in Docker and cannot reach localhost.
  // Set DOCUMENT_RENDERER_APP_URL=http://host.docker.internal:3011 in .env.local.
  getDocumentRendererAppUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("DOCUMENT_RENDERER_APP_URL") ??
      config.getAppUrl()
    );
  },
  // API URL reachable from Gotenberg's Chromium (inside Docker).
  // Set DOCUMENT_RENDERER_API_URL=http://host.docker.internal:3000 in .env.local.
  getDocumentRendererApiUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("DOCUMENT_RENDERER_API_URL") ??
      config.getApiBaseUrl()
    );
  },
  // Public viz URL (used by Gotenberg which routes through egress proxy).
  getVizPublicUrl: (): string => {
    return EnvironmentConfig.getEnvVariable("VIZ_PUBLIC_URL");
  },
  // Status page.
  getStatusPageProvidersPageId: (): string => {
    return EnvironmentConfig.getEnvVariable("STATUS_PAGE_PROVIDERS_PAGE_ID");
  },
  getStatusPageUdayPageId: (): string => {
    return EnvironmentConfig.getEnvVariable("STATUS_PAGE_UDAY_PAGE_ID");
  },
  getStatusPageApiToken: (): string => {
    return EnvironmentConfig.getEnvVariable("STATUS_PAGE_API_TOKEN");
  },
  getMultiActionsAgentAnthropicBetaFlags: (): string[] | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "MULTI_ACTIONS_AGENT_ANTHROPIC_BETA_FLAGS"
    )?.split(",");
  },

  // WorkOS
  getWorkOSApiKey: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_API_KEY");
  },
  getWorkOSClientId: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_CLIENT_ID");
  },
  getWorkOSCookiePassword: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_COOKIE_PASSWORD");
  },
  getWorkOSIssuerURL: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_ISSUER_URL");
  },
  getWorkOSWebhookSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_WEBHOOK_SECRET");
  },
  getWorkOSWebhookSigningSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_WEBHOOK_SIGNING_SECRET");
  },
  getWorkOSActionSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_ACTION_SECRET");
  },
  getWorkOSActionSigningSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_ACTION_SIGNING_SECRET");
  },
  getWorkOSSessionCookieDomain: (): string | undefined => {
    return isDevelopment()
      ? undefined
      : EnvironmentConfig.getEnvVariable("WORKOS_SESSION_COOKIE_DOMAIN");
  },
  getWorkOSEnvironmentId: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_ENVIRONMENT_ID");
  },
  getWorkOSAuthKitDomain: (): string => {
    return EnvironmentConfig.getEnvVariable("WORKOS_AUTHKIT_DOMAIN");
  },
  getWorkOSApiHostname: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("WORKOS_API_HOSTNAME") ??
      "uday.prossimatech.com"
    );
  },
  // Connection id of the WorkOS custom OIDC connection that fronts Zoho
  // login. Zoho is not a native WorkOS social provider: it rides an
  // organization-scoped custom connection and the login route passes the
  // connectionId. Optional — the Zoho button only renders (SPA) and only
  // works (API) when configured.
  getWorkOSZohoConnectionId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "WORKOS_ZOHO_CONNECTION_ID"
    );
  },
  // Profiler.
  getProfilerSecret: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("DEBUG_PROFILER_SECRET");
  },
  // Opt-in telemetry. WORKER_METRICS_OTEL_URL: OTLP gRPC endpoint for the
  // Temporal worker runtime's metrics exporter (start_worker.ts). Unset by
  // default — the historical hard-coded endpoint was a Kubernetes-side
  // Datadog agent that does not exist in ECS or local dev.
  getOptionalWorkerMetricsOtelUrl: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("WORKER_METRICS_OTEL_URL");
  },
  getApolloApiKey: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("APOLLO_API_KEY");
  },
  getRedisUri: (): string => {
    return EnvironmentConfig.getEnvVariable("REDIS_URI");
  },
  getRedisCacheUri: (): string => {
    return EnvironmentConfig.getEnvVariable("REDIS_CACHE_URI");
  },
  // TLS trust for rediss:// endpoints (ElastiCache): node-redis v4 defaults
  // to rejectUnauthorized=true but ElastiCache certs chain to the Amazon
  // ElastiCache CA (not in Node's trust store), so a rediss:// connection
  // needs one of these before it can verify. Both optional and unset for
  // local dev (bare redis://). See lib/api/redis_tls.ts.
  getOptionalRedisTlsCa: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("REDIS_TLS_CA");
  },
  getOptionalRedisRejectUnauthorized: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "REDIS_REJECT_UNAUTHORIZED"
    );
  },
  getContentfulSpaceId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("CONTENTFUL_SPACE_ID");
  },
  getContentfulAccessToken: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("CONTENTFUL_ACCESS_TOKEN");
  },
  getContentfulEnvironment: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("CONTENTFUL_ENVIRONMENT") ??
      "master"
    );
  },
  getContentfulPreviewSecret: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "CONTENTFUL_PREVIEW_SECRET"
    );
  },
  getContentfulPreviewToken: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("CONTENTFUL_PREVIEW_TOKEN");
  },
  // Untrusted egress proxy.
  getDisableSandboxTools: (): boolean => {
    // Global kill-switch for the Computer/code-exec sandbox tools. The
    // sandbox subsystem needs the E-phase work (egress proxy E6, S3 mounts);
    // until then prod sets DISABLE_SANDBOX_TOOLS=true so the tools are
    // VISIBLY unavailable (builder lists, skills) instead of failing per
    // use. Default unset = enabled (local dev + E-phase unaffected).
    return (
      EnvironmentConfig.getOptionalEnvVariable("DISABLE_SANDBOX_TOOLS") ===
      "true"
    );
  },
  getUntrustedEgressProxyHost: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "UNTRUSTED_EGRESS_PROXY_HOST"
    );
  },
  getUntrustedEgressProxyPort: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "UNTRUSTED_EGRESS_PROXY_PORT"
    );
  },
  getElasticsearchConfig: (): {
    url: string;
    username: string;
    password: string;
  } => {
    return {
      url: EnvironmentConfig.getEnvVariable("ELASTICSEARCH_URL"),
      username: EnvironmentConfig.getEnvVariable("ELASTICSEARCH_USERNAME"),
      password: EnvironmentConfig.getEnvVariable("ELASTICSEARCH_PASSWORD"),
    };
  },
  isLangfuseEnabled: (): boolean => {
    const isEnabled =
      EnvironmentConfig.getOptionalEnvVariable(
        "LANGFUSE_ENABLED"
      )?.toLowerCase() === "true";

    if (isEnabled) {
      // If enabled, ensure that all keys are present.
      EnvironmentConfig.getEnvVariable("LANGFUSE_PUBLIC_KEY");
      EnvironmentConfig.getEnvVariable("LANGFUSE_SECRET_KEY");
      EnvironmentConfig.getOptionalEnvVariable("LANGFUSE_BASE_URL");
    }

    return isEnabled;
  },
  getLangfuseClientConfig: (): {
    publicKey: string;
    secretKey: string;
    baseUrl: string | undefined;
  } => {
    return {
      publicKey: EnvironmentConfig.getEnvVariable("LANGFUSE_PUBLIC_KEY"),
      secretKey: EnvironmentConfig.getEnvVariable("LANGFUSE_SECRET_KEY"),
      baseUrl: EnvironmentConfig.getOptionalEnvVariable("LANGFUSE_BASE_URL"),
    };
  },
  getLangfuseUiBaseUrl: () => {
    return EnvironmentConfig.getOptionalEnvVariable("LANGFUSE_UI_BASE_URL");
  },
  getTemporalConnectorsNamespace: () => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "TEMPORAL_CONNECTORS_NAMESPACE"
    );
  },
  getTemporalAgentNamespace: () => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_AGENT_NAMESPACE");
  },
  getTemporalFrontNamespace: () => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_NAMESPACE");
  },
  // Node env with the same default getConnectionOptions used to inline
  // (["production","staging"].includes(...) defines "deployed"). Mirrors the
  // GEN11 example's getNodeEnv() shape; connectors/src/lib/api/config.ts.
  getNodeEnv: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("NODE_ENV") ?? "development"
    );
  },
  // Cert paths for Temporal Cloud client mTLS (TEMPORAL_MTLS unset/on).
  getTemporalCertPath: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_CERT_PATH");
  },
  getTemporalCertKeyPath: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_CERT_KEY_PATH");
  },
  // Self-hosted Temporal (e.g. on ECS, TICKET-C5) overrides the server address;
  // unset → getConnectionOptions derives it from the namespace (Temporal Cloud,
  // `.tmprl.cloud`). Honored only in production/staging — the non-deployed path
  // returns `{}` before reading this.
  getTemporalAddress: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_ADDRESS");
  },
  // TEMPORAL_MTLS=off is the EXPLICIT opt-out from client mTLS for self-hosted
  // Temporal running plaintext inside the VPC (C5 round-2 decision, 2026-08-14:
  // never silent inference — a forgotten cert secret must fail loudly, not
  // quietly yield plaintext). Only the exact string "off" opts out; anything
  // else (unset, "on", a typo) keeps mTLS — the fail-safe direction. Mirrored
  // in connectors/src/lib/api/config.ts.
  getTemporalMtlsDisabled: (): boolean => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_MTLS") === "off";
  },
  // Email.
  getEmailWebhookSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("EMAIL_WEBHOOK_SECRET");
  },
  getSendgridParseWebhookPublicKey: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "SENDGRID_PARSE_WEBHOOK_PUBLIC_KEY"
    );
  },
  getProductionUdayWorkspaceId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "PRODUCTION_UDAY_WORKSPACE_ID"
    );
  },
  // Email validation secret for HMAC signing of action approval tokens.
  getEmailValidationSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("EMAIL_VALIDATION_SECRET");
  },
  // Secret for signing gated asset download tokens (ebooks, whitepapers, etc.).
  getGatedAssetsTokenSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("GATED_ASSETS_TOKEN_SECRET");
  },
  // Secrets for secure storage of keys and bearer tokens.
  getDeveloperSecretsSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_DEVELOPERS_SECRETS_SECRET");
  },
  getMCPServerCredentialsSecret: (): string => {
    return EnvironmentConfig.getEnvVariable(
      "UDAY_MCP_SERVER_CREDENTIALS_SECRET"
    );
  },
  // E2B Sandbox.
  getE2BSandboxConfig: (): {
    apiKey: string;
    domain: string | undefined;
  } => {
    return {
      apiKey: EnvironmentConfig.getEnvVariable("E2B_API_KEY"),
      domain: EnvironmentConfig.getOptionalEnvVariable("E2B_DOMAIN"),
    };
  },
  // Sandbox lifetime passed to every E2B create/connect. The E2B account
  // TIER caps it: the current (free) tier rejects >1h with "Timeout cannot
  // be greater than 1 hours" (found live 2026-10-01 - every sandbox bash
  // call died at connect under the previous hard-coded 24h, which requires
  // Pro). Default 1h; set E2B_SANDBOX_LIFETIME_MS=86400000 when the account
  // upgrades to Pro.
  getE2BSandboxLifetimeMs: (): number => {
    const value =
      EnvironmentConfig.getOptionalEnvVariable("E2B_SANDBOX_LIFETIME_MS") ??
      "3600000";
    const lifetime = Number.parseInt(value, 10);
    if (Number.isNaN(lifetime) || lifetime <= 0) {
      throw new Error("E2B_SANDBOX_LIFETIME_MS must be a positive integer");
    }
    return lifetime;
  },
  getSandboxDevFrontHostName: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "SBX_DEV_FRONT_URL"
    )?.replace(/^https?:\/\//, "");
  },
  // Dev-only switch to fully unrestrict sandbox network egress: skips the
  // dsbx forwarder, tears down in-sandbox nftables redirect, and lets E2B
  // allow all outbound traffic. Only honored when isDevelopment() to avoid
  // accidental enablement in production.
  getSandboxDevUnrestrictedEgress: (): boolean => {
    if (!isDevelopment()) {
      return false;
    }
    return (
      EnvironmentConfig.getOptionalEnvVariable(
        "SBX_DEV_UNRESTRICTED_EGRESS"
      ) === "true"
    );
  },
  getSandboxGcpArtifactServiceAccountPath: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "SBX_GCP_ARTIFACT_SERVICE_ACCOUNT"
    );
  },
  getSandboxGcpArtifactRegistry: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "SBX_GCP_ARTIFACT_REGISTRY"
    );
  },
  // ECR path for sandbox template builds (E4, #24) — the fromAWSRegistry
  // counterpart of the GCP pair above. SBX_AWS_ECR_REGISTRY carries the full
  // registry + repository path (…amazonaws.com/uday/sbx-bedrock); the two
  // key getters carry the dedicated E2B pull-only IAM user's LONG-LIVED key
  // (fromAWSRegistry has no session-token support). Deliberately a separate
  // namespace from the ambient AWS_* chain: a host running the verification
  // battery carries deploy-role STS credentials for minting AND this pull
  // key at once. Selection is by presence (sandbox_image_build.ts): AWS when
  // SBX_AWS_ECR_REGISTRY is set, else the unchanged GCP path.
  getSandboxAwsEcrRegistry: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("SBX_AWS_ECR_REGISTRY");
  },
  getSandboxAwsEcrAccessKeyId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "SBX_AWS_ECR_ACCESS_KEY_ID"
    );
  },
  getSandboxAwsEcrSecretAccessKey: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "SBX_AWS_ECR_SECRET_ACCESS_KEY"
    );
  },
  // Optional explicit ARN of the IAM role assumed (STS AssumeRole) to mint
  // per-mount, prefix-scoped sandbox storage sessions (E1, issue #21). When
  // unset, the ARN is constructed from the caller account via
  // getSandboxStorageMountRoleArn (sandbox/s3/token.ts) using the TF-managed
  // role name — set this only to override (non-prod account, renamed role).
  // Deliberately NOT in env_check.ts: unset is the prod default (the
  // constructed-ARN path), so a missing-value warn would be permanent noise —
  // the UDAY_AUTH_REDIRECT_BASE_URL precedent. Register there (critical:false)
  // when E2 makes this load-bearing.
  getOptionalSandboxStorageMountRoleArn: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN"
    );
  },
  // Optional ARN of the foundation KMS key encrypting the private-uploads
  // bucket (SSE-KMS). REQUIRED for S3 sandbox mounts to WRITE: the minted
  // session policy must carry the unconditional kms pair or every PutObject
  // dies in the policy intersection (E1 battery lesson, #21). Read by the S3
  // sandbox mount adapter (E2, #22), which warns loudly when the s3fuse
  // capability is present but this is unset. TF/task-def wiring lands with the
  // S3 backend cutover (recorded on #22 — E4 ships the image + registration
  // but no production consumer); deliberately NOT in env_check.ts until then
  // (unset is the dormant default — the UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN
  // precedent).
  getOptionalSandboxStorageKmsKeyArn: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_SANDBOX_STORAGE_KMS_KEY_ARN"
    );
  },
  /**
   * Optional AssumeRole DurationSeconds override for the pod-state litestream
   * session (E5) — the host-side battery knob, mirroring the S3 adapter's
   * sessionDurationSeconds constructor param: the battery's ambient principal
   * is itself an assumed-role session, and AWS caps CHAINED AssumeRole at
   * 3600s regardless of the role's max_session_duration (E1 live lesson — a
   * larger explicit request fails with ValidationError). Production (ECS task
   * role, unchained) leaves it unset and keeps the token module's 12h default.
   */
  getOptionalSandboxSessionDurationSeconds: (): number | undefined => {
    const v = EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_SANDBOX_SESSION_DURATION_SECONDS"
    );
    return v === undefined ? undefined : Number(v);
  },
  getGoogleCloudProjectId: (): string => {
    return EnvironmentConfig.getEnvVariable("GOOGLE_CLOUD_PROJECT_ID");
  },
  // Novu notifications.
  getNovuSecretKey: (): string => {
    return EnvironmentConfig.getEnvVariable("NOVU_SECRET_KEY");
  },
  getNovuApiUrl: (): string => {
    // Using process.env here to make sure the function is usable on the client side.
    if (!process.env.NEXT_PUBLIC_NOVU_API_URL) {
      throw new Error("NEXT_PUBLIC_NOVU_API_URL is not set");
    }
    return process.env.NEXT_PUBLIC_NOVU_API_URL;
  },
  // Metronome billing.
  getMetronomeApiKey: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("METRONOME_API_KEY");
  },
  getMetronomeWebhookSecret: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("METRONOME_WEBHOOK_SECRET");
  },
  // Pins which Stripe billing-provider delivery method (connection) to use when
  // the Metronome org has more than one Stripe DIRECT_TO_BILLING_PROVIDER
  // configuration (the bare delivery_method is ambiguous and rejected). Must be
  // a delivery_method_id (UUID), discoverable via
  // `scripts/list_metronome_delivery_methods.ts`. Leave unset when the org has a
  // single Stripe connection (e.g. prod); Metronome then resolves the bare
  // delivery_method.
  getMetronomeStripeDeliveryMethodId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "METRONOME_STRIPE_DELIVERY_METHOD_ID"
    );
  },
  getDevEnvName: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("DEV_ENV_NAME");
  },
  getVertexAiProjectId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("VERTEX_AI_PROJECT_ID");
  },
  // Base URL of the self-hosted LiteLLM proxy sidecar that fronts Amazon
  // Bedrock behind an OpenAI-compatible /v1/chat/completions API. Defaults to
  // the in-cluster sidecar hostname; override (e.g. http://localhost:4000/v1)
  // via LITELLM_BASE_URL for local dev.
  getLiteLLMBaseUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("LITELLM_BASE_URL") ??
      "http://litellm-proxy:4000/v1"
    );
  },
  // Operator opt-in to prefer the LiteLLM (Bedrock) host over native endpoints
  // for the in-scope model families (Claude / Mistral / DeepSeek). Unset → null
  // → current behavior (native first). Set PREFERRED_LLM_HOST=litellm to flip
  // the default; native endpoints stay registered as automatic fallback.
  // Any other value is ignored (→ null): the raw env string must never be
  // mistyped into the Host union at the call site.
  getPreferredLlmHost: (): Host | null => {
    const value =
      EnvironmentConfig.getOptionalEnvVariable("PREFERRED_LLM_HOST") ?? null;
    return value === LITELLM_HOST ? value : null;
  },
  getUdayWebhooksPublicUrl: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("UDAY_WEBHOOKS_PUBLIC_URL");
  },
  getConvertAPIKey: (): string => {
    return EnvironmentConfig.getEnvVariable("CONVERTAPI_API_KEY");
  },

  // Cost & Architecture dashboard (spec #505). Every key is optional: a platform
  // whose key is absent is listed as "not connected", never as "$0".
  getOptionalFirecrawlApiKey: (): string | null => {
    const apiKey = EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_MANAGED_FIRECRAWL_API_KEY"
    );
    return apiKey ? apiKey : null;
  },
  getOptionalBrowserlessApiKey: (): string | null => {
    const apiKey = EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_MANAGED_BROWSERLESS_API_KEY"
    );
    return apiKey ? apiKey : null;
  },
  getOptionalWorkOSApiKey: (): string | null => {
    const apiKey = EnvironmentConfig.getOptionalEnvVariable("WORKOS_API_KEY");
    return apiKey ? apiKey : null;
  },
  // The app's AWS region, for links into the AWS console. Optional: unlike
  // the file-storage accessor it must not throw where the region is not
  // configured (the API test environment, a local run) — links are optional.
  getOptionalAwsRegion: (): string | null => {
    return EnvironmentConfig.getOptionalEnvVariable("AWS_REGION") ?? null;
  },
  getOptionalE2BApiKey: (): string | null => {
    const apiKey = EnvironmentConfig.getOptionalEnvVariable("E2B_API_KEY");
    return apiKey ? apiKey : null;
  },
  // WorkOS exposes no active-user allowance, so the quota bar only appears
  // when the operator sets the limit their plan grants (COST_WORKOS_MAU_LIMIT).
  // Unset or not a positive integer → null → no quota shown.
  getCostWorkosMauLimit: (): number | null => {
    const value = EnvironmentConfig.getOptionalEnvVariable(
      "COST_WORKOS_MAU_LIMIT"
    );
    if (value === undefined) {
      return null;
    }
    const limit = Number.parseInt(value, 10);
    return Number.isNaN(limit) || limit <= 0 ? null : limit;
  },
};

export default config;

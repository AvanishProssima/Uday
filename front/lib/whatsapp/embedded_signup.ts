import logger from "@app/logger/logger";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import {
  classifyWhatsAppGraphHttpError,
  WHATSAPP_GRAPH_API_BASE_URL,
  WHATSAPP_GRAPH_API_VERSION,
  WHATSAPP_GRAPH_REQUEST_TIMEOUT_MS,
  type WhatsAppGraphApiError,
  WhatsAppGraphClient,
} from "./client";
import type {
  WhatsAppCatalogLanguage,
  WhatsAppCatalogTemplateName,
} from "./templates";
import { STANDARD_TEMPLATE_CATALOG } from "./templates";

/**
 * The Embedded Signup v4 server-side flow — ticket #459, the connect half of
 * spec #456's Channel architecture (decision #426).
 *
 * The in-product flow hands the admin a Meta-hosted Embedded Signup (v4 only
 * — v2/v3 sunset 2026-10-15); its FB.login callback yields `code` + `waba_id`
 * + `phone_number_id`. THIS module is what must then happen server-side,
 * in order (research §2.3):
 *
 * 1. exchange the code for a customer-scoped business token;
 * 2. REGISTER the number for the Cloud API (adding a number does not finish
 *    registration — the explicit `POST /{phone_number_id}/register`);
 * 3. subscribe the app to the WhatsApp account's webhooks via
 *    `POST /{waba_id}/subscribed_apps` — probe finding F4 (ticket #432):
 *    real events NEVER route until this call; the dashboard's webhook
 *    Configuration alone does not subscribe the app;
 * 4. VERIFY the subscription by reading `/subscribed_apps` back and
 *    matching our app id — the same probe showed events silently routing
 *    to a Meta-internal app while ours appeared subscribed;
 * 5. read the number's display metadata (best-effort, for the admin
 *    surface);
 * 6. ensure the standard template catalog (WA-1's client + copy — never
 *    forked), check-then-create so a re-run never re-creates an existing
 *    name, per-entry failures (incl. the 2388025 deletion-propagation lock,
 *    finding F8) recorded as state, never fatal.
 *
 * The catalog is deliberately the ONLY non-fatal step: a connection whose
 * register/subscribe steps failed cannot receive or send anything and is
 * refused outright, while a partially-created catalog is a surfaced,
 * re-drivable state (every entry reports `created | existed | failed`).
 *
 * This module is Graph-only and DB-free (the WA-1 lane pattern): it touches
 * no DB, takes no Authenticator, and its only I/O is the mocked fetch
 * boundary the request-shape suite pins. Composition with the OAuth
 * connection storage + the workspace WhatsApp Connection record lives in
 * `connection_service.ts`.
 */

/** The Meta app credentials the flow runs under (runway config, #431). */
export interface WhatsAppMetaAppConfig {
  appId: string;
  appSecret: string;
}

/** The orchestration steps that can fail the connect outright. */
export type WhatsAppSignupStepId =
  | "code_exchange"
  | "number_registration"
  | "webhook_subscription"
  | "subscription_verification";

export interface WhatsAppSignupStepError {
  step: WhatsAppSignupStepId;
  message: string;
  /** The typed Graph error when the step failed on an HTTP layer. */
  graphError: WhatsAppGraphApiError | null;
}

/**
 * Human-facing one-liner for a failed signup step: the step's message plus
 * the typed Graph diagnostic (code / subcode / Meta's own message) when the
 * failure came from the HTTP layer. The admin's 400 response and the ops
 * log carry the same string, so a live-runway failure (pin conflict,
 * permission denial, subscription missing our app) is diagnosable from
 * either side. Network errors already carry their raw message on
 * `message` — no duplicated detail is appended.
 */
export function formatWhatsAppSignupStepError(
  error: WhatsAppSignupStepError
): string {
  const graph = error.graphError;
  if (!graph) {
    return error.message;
  }
  const segments: string[] = [];
  if (graph.code !== null) {
    segments.push(`error ${graph.code}`);
  }
  if (graph.subcode !== null) {
    segments.push(`subcode ${graph.subcode}`);
  }
  if (graph.message && graph.message !== error.message) {
    segments.push(graph.message);
  }
  return segments.length > 0
    ? `${error.message} (Meta: ${segments.join(", ")})`
    : error.message;
}

/**
 * The default two-step-verification pin set on the number at registration.
 * Meta's docs use `000000` in their register examples; the number is
 * created through OUR Embedded Signup so the pin is ours to set. A number
 * that ALREADY carries a different pin fails registration with a typed
 * Graph error (the connect is refused; ops can address the number's pin).
 */
export const WHATSAPP_REGISTER_DEFAULT_PIN = "000000";

/** One standard-catalog entry's creation state on the connected account. */
export interface WhatsAppCatalogEntryState {
  name: WhatsAppCatalogTemplateName;
  language: WhatsAppCatalogLanguage;
  /** created = we made it; existed = already on the account; failed = Meta refused. */
  outcome: "created" | "existed" | "failed";
  remoteId: string | null;
  errorCode: number | null;
  errorSubcode: number | null;
  errorMessage: string | null;
}

export interface WhatsAppEmbeddedSignupOutcome {
  accessToken: string;
  wabaId: string;
  phoneNumberId: string;
  /** From the phone metadata read — best-effort, null when unavailable. */
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  /** True only after `/subscribed_apps` listed OUR app (finding F4). */
  subscriptionVerified: boolean;
  /** All 8 entries, including the failed ones with their Meta error codes. */
  catalog: WhatsAppCatalogEntryState[];
}

export type WhatsAppEmbeddedSignupResult = Result<
  WhatsAppEmbeddedSignupOutcome,
  WhatsAppSignupStepError
>;

export type WhatsAppSignupStepResult = Result<void, WhatsAppSignupStepError>;

interface GraphCallResult {
  ok: boolean;
  status: number;
  body: unknown;
  networkErrorMessage: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class WhatsAppEmbeddedSignupFlow {
  private readonly config: WhatsAppMetaAppConfig;

  constructor(config: WhatsAppMetaAppConfig) {
    this.config = config;
  }

  /**
   * Step 1 — exchange the Embedded Signup code for the customer-scoped
   * business token (the token the WhatsApp Connection stores and sends
   * with). Business tokens from this exchange are long-lived; the stored
   * connection carries no expiry and no refresh.
   */
  async exchangeCodeForBusinessToken({
    code,
  }: {
    code: string;
  }): Promise<Result<string, WhatsAppSignupStepError>> {
    const params = new URLSearchParams({
      client_id: this.config.appId,
      client_secret: this.config.appSecret,
      code,
    });
    const call = await this.graphCall(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/oauth/access_token?${params.toString()}`
    );
    if (call.networkErrorMessage !== null) {
      return new Err(
        this.stepError("code_exchange", call.networkErrorMessage, {
          kind: "network_error",
          code: null,
          subcode: null,
          message: call.networkErrorMessage,
          httpStatus: null,
          fbtraceId: null,
        })
      );
    }
    if (!call.ok) {
      return new Err(
        this.stepError(
          "code_exchange",
          "Meta refused the Embedded Signup code exchange",
          classifyWhatsAppGraphHttpError(call.status, call.body)
        )
      );
    }
    if (
      !isRecord(call.body) ||
      typeof call.body.access_token !== "string" ||
      call.body.access_token.length === 0
    ) {
      return new Err(
        this.stepError(
          "code_exchange",
          "Graph API token response carried no access_token",
          null
        )
      );
    }
    return new Ok(call.body.access_token);
  }

  /**
   * Step 2 — register the number for the Cloud API. THE explicit call:
   * adding a number through Embedded Signup does not finish registration.
   */
  async registerPhoneNumber({
    phoneNumberId,
    accessToken,
  }: {
    phoneNumberId: string;
    accessToken: string;
  }): Promise<WhatsAppSignupStepResult> {
    const call = await this.graphCall(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${phoneNumberId}/register`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          pin: WHATSAPP_REGISTER_DEFAULT_PIN,
        }),
      }
    );
    return this.okStep(
      "number_registration",
      call,
      "Number registration failed"
    );
  }

  /**
   * Step 3 — subscribe the app to the WhatsApp account's webhooks.
   * Probe finding F4: WITHOUT this call real events (statuses AND inbound)
   * silently route elsewhere; the dashboard Configuration does not
   * subscribe the app.
   */
  async subscribeAppToWaba({
    wabaId,
    accessToken,
  }: {
    wabaId: string;
    accessToken: string;
  }): Promise<WhatsAppSignupStepResult> {
    const call = await this.graphCall(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${wabaId}/subscribed_apps`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      }
    );
    return this.okStep(
      "webhook_subscription",
      call,
      "Webhook subscription failed"
    );
  }

  /**
   * Step 4 — read the subscription list back and require OUR app id in it.
   * The probe's silent-routing failure mode (a Meta-internal app holding
   * the only subscription) must read as a failed connect, not a success.
   */
  async verifyAppSubscription({
    wabaId,
    accessToken,
    appId,
  }: {
    wabaId: string;
    accessToken: string;
    appId: string;
  }): Promise<WhatsAppSignupStepResult> {
    const call = await this.graphCall(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${wabaId}/subscribed_apps`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (call.networkErrorMessage !== null) {
      return new Err(
        this.stepError("subscription_verification", call.networkErrorMessage, {
          kind: "network_error",
          code: null,
          subcode: null,
          message: call.networkErrorMessage,
          httpStatus: null,
          fbtraceId: null,
        })
      );
    }
    const subscribed =
      call.ok &&
      isRecord(call.body) &&
      Array.isArray(call.body.data) &&
      call.body.data.some((entry) => isRecord(entry) && entry.id === appId);
    if (!subscribed) {
      return new Err(
        this.stepError(
          "subscription_verification",
          "Webhook subscription could not be verified on the WhatsApp account",
          call.ok
            ? null
            : classifyWhatsAppGraphHttpError(call.status, call.body)
        )
      );
    }
    return new Ok(undefined);
  }

  /**
   * Step 5 — best-effort display metadata for the admin surface (which
   * number am I looking at). NEVER fails the connect: metadata problems
   * resolve to nulls.
   */
  async fetchPhoneNumberMetadata({
    phoneNumberId,
    accessToken,
  }: {
    phoneNumberId: string;
    accessToken: string;
  }): Promise<
    Result<
      { displayPhoneNumber: string | null; verifiedName: string | null },
      never
    >
  > {
    const call = await this.graphCall(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${phoneNumberId}` +
        `?fields=display_phone_number,verified_name,code_verification_status`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const displayPhoneNumber =
      call.ok &&
      isRecord(call.body) &&
      typeof call.body.display_phone_number === "string"
        ? call.body.display_phone_number
        : null;
    const verifiedName =
      call.ok &&
      isRecord(call.body) &&
      typeof call.body.verified_name === "string"
        ? call.body.verified_name
        : null;
    return new Ok({ displayPhoneNumber, verifiedName });
  }

  /**
   * Step 6 — ensure the standard catalog exists on the connected account,
   * reusing WA-1's client (templates copy + create/list primitives — never
   * forked) with inert send gates: catalog ops do not consult them.
   *
   * Check-then-create (finding F8): entries already on the account (name +
   * language, region-qualified languages matched by prefix) are skipped and
   * reported `existed`; creations are sequential (Meta caps template
   * creation per hour and reviews each) and a refusal — including the
   * 2388025 deletion-propagation lock — is recorded per-entry while the run
   * continues. Never fatal: the connect completes with the state surfaced.
   */
  async ensureStandardTemplateCatalog({
    wabaId,
    accessToken,
  }: {
    wabaId: string;
    accessToken: string;
  }): Promise<Result<WhatsAppCatalogEntryState[], never>> {
    const client = new WhatsAppGraphClient(
      { wabaId, phoneNumberId: "", accessToken },
      {
        featureEnabled: false,
        isStopListed: async () => false,
        monthlyCap: {
          limit: 0,
          currentCount: async () => 0,
          recordAcceptedSend: async () => undefined,
        },
      }
    );
    const listed = await client.listMessageTemplates();
    const entries: WhatsAppCatalogEntryState[] = [];
    if (listed.isErr()) {
      // Cannot even read the account's templates — report every entry as
      // failed with the listing error and create nothing.
      for (const definition of STANDARD_TEMPLATE_CATALOG) {
        entries.push({
          name: definition.name,
          language: definition.language,
          outcome: "failed",
          remoteId: null,
          errorCode: listed.error.code,
          errorSubcode: listed.error.subcode,
          errorMessage: listed.error.message,
        });
      }
      return new Ok(entries);
    }
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      // A remote entry with a region-qualified language ("en_US") counts as
      // the bare-language catalog entry (the WA-1 drift matcher's rule).
      const remote = listed.value.find(
        (template) =>
          template.name === definition.name &&
          (template.language === definition.language ||
            template.language.startsWith(`${definition.language}_`))
      );
      if (remote) {
        entries.push({
          name: definition.name,
          language: definition.language,
          outcome: "existed",
          remoteId: remote.id,
          errorCode: null,
          errorSubcode: null,
          errorMessage: null,
        });
        continue;
      }
      const created = await client.createMessageTemplate(definition);
      if (created.isErr()) {
        entries.push({
          name: definition.name,
          language: definition.language,
          outcome: "failed",
          remoteId: null,
          errorCode: created.error.code,
          errorSubcode: created.error.subcode,
          errorMessage: created.error.message,
        });
        continue;
      }
      entries.push({
        name: definition.name,
        language: definition.language,
        outcome: "created",
        remoteId: created.value.id,
        errorCode: null,
        errorSubcode: null,
        errorMessage: null,
      });
    }
    return new Ok(entries);
  }

  /**
   * The full server-side sequence. Fail-fast through the four gating steps;
   * metadata is best-effort; the catalog never fails the connect.
   */
  async completeEmbeddedSignup({
    code,
    wabaId,
    phoneNumberId,
  }: {
    code: string;
    wabaId: string;
    phoneNumberId: string;
  }): Promise<WhatsAppEmbeddedSignupResult> {
    const token = await this.exchangeCodeForBusinessToken({ code });
    if (token.isErr()) {
      return new Err(token.error);
    }
    const accessToken = token.value;

    const registered = await this.registerPhoneNumber({
      phoneNumberId,
      accessToken,
    });
    if (registered.isErr()) {
      return new Err(registered.error);
    }

    const subscribed = await this.subscribeAppToWaba({ wabaId, accessToken });
    if (subscribed.isErr()) {
      return new Err(subscribed.error);
    }

    const verified = await this.verifyAppSubscription({
      wabaId,
      accessToken,
      appId: this.config.appId,
    });
    if (verified.isErr()) {
      return new Err(verified.error);
    }

    const metadata = await this.fetchPhoneNumberMetadata({
      phoneNumberId,
      accessToken,
    });
    if (metadata.isErr()) {
      // Unreachable — the never error channel exists only for the type
      // system; metadata and catalog failures resolve to null/failed-state
      // values by contract.
      throw metadata.error;
    }

    const catalog = await this.ensureStandardTemplateCatalog({
      wabaId,
      accessToken,
    });
    if (catalog.isErr()) {
      // Same unreachable channel — see the comment above.
      throw catalog.error;
    }

    return new Ok({
      accessToken,
      wabaId,
      phoneNumberId,
      displayPhoneNumber: metadata.value.displayPhoneNumber,
      verifiedName: metadata.value.verifiedName,
      subscriptionVerified: true,
      catalog: catalog.value,
    });
  }

  private stepError(
    step: WhatsAppSignupStepId,
    message: string,
    graphError: WhatsAppGraphApiError | null
  ): WhatsAppSignupStepError {
    return { step, message, graphError };
  }

  private async okStep(
    step: WhatsAppSignupStepId,
    call: GraphCallResult,
    failureMessage: string
  ): Promise<WhatsAppSignupStepResult> {
    if (call.networkErrorMessage !== null) {
      return new Err(
        this.stepError(step, call.networkErrorMessage, {
          kind: "network_error",
          code: null,
          subcode: null,
          message: call.networkErrorMessage,
          httpStatus: null,
          fbtraceId: null,
        })
      );
    }
    if (!call.ok) {
      return new Err(
        this.stepError(
          step,
          failureMessage,
          classifyWhatsAppGraphHttpError(call.status, call.body)
        )
      );
    }
    return new Ok(undefined);
  }

  private async graphCall(
    url: string,
    init?: {
      method: "GET" | "POST" | "DELETE";
      headers?: Record<string, string>;
      body?: string;
    }
  ): Promise<GraphCallResult> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: init?.method ?? "GET",
        headers: init?.headers,
        body: init?.body,
        // The same one-request-budget as WA-1's client: a stalled Meta
        // connection must surface as network_error, never hang the caller
        // (the connect route awaits this whole flow).
        signal: AbortSignal.timeout(WHATSAPP_GRAPH_REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      return {
        ok: false,
        status: 0,
        body: null,
        networkErrorMessage: normalizeError(err).message,
      };
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Non-JSON body — classified as a generic failure below.
    }
    return {
      ok: response.ok,
      status: response.status,
      body,
      networkErrorMessage: null,
    };
  }
}

/**
 * The disconnect's Meta-side half: remove the app's webhook subscription
 * from the WhatsApp account (`DELETE /{waba_id}/subscribed_apps`).
 *
 * Standalone (no flow instance — it needs only the connection's stored
 * token, not the app identity), because the DISCONNECT must stay possible
 * even after the deployment's Meta config is gone or the workspace flag is
 * off: an admin can always disconnect, they cannot always connect.
 *
 * Best-effort by contract — a Meta-side refusal (revoked token, removed
 * account) never blocks the local disconnect, which proceeds and is
 * audited; the app stops receiving that account's events either way.
 */
export async function unsubscribeAppFromWaba({
  wabaId,
  accessToken,
}: {
  wabaId: string;
  accessToken: string;
}): Promise<Result<void, never>> {
  let response: Response;
  try {
    response = await fetch(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${wabaId}/subscribed_apps`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
        // Same one-request-budget as the flow above — the disconnect must
        // never hang on a stalled Meta connection either.
        signal: AbortSignal.timeout(WHATSAPP_GRAPH_REQUEST_TIMEOUT_MS),
      }
    );
  } catch (err) {
    logger.warn(
      { wabaId, err: normalizeError(err).message },
      "WhatsApp disconnect: unsubscribe request failed (proceeding locally)"
    );
    return new Ok(undefined);
  }
  if (!response.ok) {
    logger.warn(
      { wabaId, httpStatus: response.status },
      "WhatsApp disconnect: Meta refused the unsubscribe (proceeding locally)"
    );
  }
  return new Ok(undefined);
}

import type { WhitelistableFeature } from "@app/types/shared/feature_flags";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { normalizeE164PhoneNumber } from "./phone";
import {
  findCatalogTemplateDefinition,
  STANDARD_TEMPLATE_CATALOG,
  type WhatsAppCatalogLanguage,
  type WhatsAppCatalogTemplateDefinition,
  type WhatsAppCatalogTemplateName,
} from "./templates";

/**
 * WhatsApp Cloud API (Graph) client — the SINGLE SEND BOUNDARY every later
 * WhatsApp ticket rides (spec #456; WA-1 is ticket #457).
 *
 * Scope fences (#457): this module is deliberately ONLY the client. No OAuth
 * provider, no webhook ingestion, no UI, no DB. The two send gates that DO
 * need persistence — the STOP list and the monthly send cap — are narrow
 * interfaces injected here and backed by Phone Bindings + the send ledger in
 * ticket #460. Until then the boundary is complete but its gate lookups are
 * caller-supplied.
 *
 * Enforced at this boundary, in order, before any HTTP call:
 * 1. the workspace feature flag (default OFF — decision #430);
 * 2. E.164 normalization of the recipient (stored bare, sent with "+");
 * 3. the STOP list (decision #427: STOP revokes consent globally);
 * 4. the workspace monthly send cap (decision #430 — a runaway sweep must
 *    never produce a surprise Meta bill).
 *
 * The monthly counter is incremented only on ACCEPTED sends (Meta answered
 * 2xx with a message id). Check-then-send-then-record is not atomic across
 * concurrent sends — the overshoot is bounded by in-flight sends and #460's
 * ledger may tighten it; the boundary's job is that no send can bypass it.
 *
 * Meta error payloads are surfaced TYPED (never raw), so callers can react:
 * 131047 window expiry (the Phase 2 re-opener trigger), 131026 recipient not
 * on WhatsApp (flag the Phone Binding, don't retry), 132000 template
 * parameter mismatch (pre-flown here), and the rate class.
 *
 * ACCEPTED IS NOT DELIVERED (the live probe, ticket #432 finding F1): the
 * send API commonly accepts an out-of-window free-form send with 200 + wamid
 * and reports the 131047 failure LATER, as a `failed` status webhook. The
 * typed `window_expired` kind covers only the rarer HTTP-layer rejection.
 * Callers must therefore treat `Ok({ wamid })` as accepted-at-Meta, never as
 * delivered — delivery truth lives on the status-webhook path (WA-6), which
 * is also where the re-opener trigger lives.
 */

export const WHATSAPP_GRAPH_API_BASE_URL = "https://graph.facebook.com";
// Graph API version pinned per `.scratch/whatsapp/research.md` (§4.4 samples,
// fetched 2026-11-12); bump deliberately — versions are retired ~2 years
// after release.
export const WHATSAPP_GRAPH_API_VERSION = "v23.0";
// One request-budget for every Graph call: sends answer in ~1-2 s; template
// creation/review can take longer. A stalled connection must surface as
// network_error (AbortError → normalizeError), never hang the caller — this
// boundary rides inside webhook/queue handlers from WA-2/#458 on.
export const WHATSAPP_GRAPH_REQUEST_TIMEOUT_MS = 30_000;

export const WHATSAPP_INTEGRATION_FEATURE_FLAG =
  "whatsapp_integration" as const satisfies WhitelistableFeature;

export function isWhatsAppIntegrationEnabled(
  featureFlags: readonly WhitelistableFeature[]
): boolean {
  return featureFlags.includes(WHATSAPP_INTEGRATION_FEATURE_FLAG);
}

/** One workspace's connected WhatsApp number (the WhatsApp Connection). */
export interface WhatsAppConnectionCredentials {
  /** WhatsApp Account id — asset addressing (templates: /{wabaId}/...). */
  wabaId: string;
  /** Phone number id — send addressing (/{phoneNumberId}/messages). */
  phoneNumberId: string;
  accessToken: string;
}

/**
 * What the boundary knows about a send it just got ACCEPTED — the ledger
 * row's raw material (ticket #461 tightened WA-1's recordAcceptedSend from
 * a bare counter tick to this: the send ledger's rows need the wamid, the
 * recipient and the template identity for delivery-receipt correlation).
 */
export interface WhatsAppAcceptedSendInfo {
  wamid: string;
  /** Recipient as Meta received it ("+"-prefixed to-field). */
  toField: string;
  /** Recipient in the bare stored form (E.164, no "+"). */
  phoneStored: string;
  /** Catalog template sent; null for free-form text sends. */
  templateName: string | null;
  /** Template language; null for free-form text sends. */
  language: string | null;
}

/**
 * The monthly send-cap gate. Backed by the per-workspace send-ledger
 * (ticket #461's ledger resource); the interface keeps the client DB-free.
 */
export interface WhatsAppMonthlyCapGate {
  limit: number;
  currentCount(): Promise<number>;
  /** Called by the boundary once per ACCEPTED send, with the send's identity. */
  recordAcceptedSend(info: WhatsAppAcceptedSendInfo): Promise<void>;
}

/**
 * The send gates. The STOP lookup receives the recipient in the BARE stored
 * form (the Phone Binding form) so #460's implementation never has to think
 * about "+"-forms.
 */
export interface WhatsAppSendGateContext {
  featureEnabled: boolean;
  isStopListed(phone: string): Promise<boolean>;
  monthlyCap: WhatsAppMonthlyCapGate;
}

export type WhatsAppGraphErrorKind =
  /**
   * 131047 — free-form sent outside the 24h customer-service window. This
   * kind is reached only when Meta rejects at the HTTP layer; the COMMON
   * path is asynchronous (probe finding F1): the send is accepted with
   * 200 + wamid and the 131047 failure arrives later as a `failed` status
   * webhook. Ok(send) never implies delivery.
   */
  | "window_expired"
  /** 131026 — recipient not on WhatsApp / ToS not accepted; don't retry. */
  | "recipient_not_on_whatsapp"
  /** 132000 — template parameter count mismatch. */
  | "template_param_mismatch"
  /** 130429, 131056, 80007, 4 — backoff + retry, reduce rate. */
  | "rate_limited"
  /** Other 132xxx template errors (missing language, paused, disabled...). */
  | "template_issue"
  | "unknown_graph_error"
  | "network_error";

export interface WhatsAppGraphApiError {
  kind: WhatsAppGraphErrorKind;
  /** The raw Graph `error.code`, preserved for unmapped codes. */
  code: number | null;
  /**
   * The raw Graph `error.error_subcode`. Some live error classes are keyed
   * on the subcode, not the code — the template parameter-to-word-ratio
   * creation rejection (2388293, probe finding F2) and the name+category
   * deletion-propagation lock (2388025, finding F8) both arrive as code
   * 132xxx; only the subcode tells a caller whether to fix copy or wait
   * for propagation.
   */
  subcode: number | null;
  message: string;
  httpStatus: number | null;
  fbtraceId: string | null;
}

export type WhatsAppSendError =
  /** Workspace flag whatsapp_integration is OFF (the default). */
  | { kind: "feature_disabled" }
  | { kind: "invalid_phone_number"; input: string }
  | { kind: "stop_listed"; phone: string }
  | { kind: "monthly_cap_exhausted"; limit: number }
  | {
      kind: "template_param_mismatch";
      templateName: WhatsAppCatalogTemplateName;
      expected: number;
      got: number;
    }
  | { kind: "graph_api_error"; graphError: WhatsAppGraphApiError };

export interface WhatsAppMessageSendSuccess {
  /**
   * Meta's message id. Acceptance only — delivery can still fail
   * asynchronously via the status webhook (probe finding F1: the common
   * 131047 window-expiry path accepts the send first). Delivery status
   * correlation is the send ledger's job (#460) / the webhook's (WA-6).
   */
  wamid: string;
}

export type WhatsAppMessageSendResult = Result<
  WhatsAppMessageSendSuccess,
  WhatsAppSendError
>;

export type WhatsAppTemplateOperationResult = Result<
  WhatsAppRemoteTemplateInfo,
  WhatsAppGraphApiError
>;

/** A template as Meta holds it (create response or list item). */
export interface WhatsAppRemoteTemplateInfo {
  id: string;
  name: string;
  /** Meta's language code — may be region-qualified ("en_US"). */
  language: string;
  status: string;
  category: string;
  /** Meta's `correct_category` — set when its AI recategorized the template. */
  correctCategory: string | null;
}

/** Declared-vs-corrected category visibility for one catalog entry. */
export interface WhatsAppTemplateCategoryDrift {
  name: WhatsAppCatalogTemplateName;
  language: WhatsAppCatalogLanguage;
  remoteId: string;
  remoteStatus: string;
  declaredCategory: "utility";
  metaCategory: string;
  correctedCategory: string | null;
  /** True when Meta's (corrected) category is no longer the declared one. */
  drifted: boolean;
}

const RATE_LIMITED_ERROR_CODES = new Set([130_429, 131_056, 80_007, 4]);
const TEMPLATE_ERROR_CODE_MIN = 132_000;
const TEMPLATE_ERROR_CODE_MAX = 132_999;

// Template-list paging (the probe's templates-status shape): Graph pages
// message_templates (default ~25), and the drift detector must see every
// catalog instance — an off-page entry would read as "no drift". Page size
// matches the probe's live-validated request; the page cap only turns a
// pathological cursor loop into a bounded read.
const TEMPLATE_LIST_PAGE_SIZE = 50;
const TEMPLATE_LIST_MAX_PAGES = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function unknownGraphApiError(message: string): WhatsAppGraphApiError {
  return {
    kind: "unknown_graph_error",
    code: null,
    subcode: null,
    message,
    httpStatus: null,
    fbtraceId: null,
  };
}

interface ParsedGraphErrorPayload {
  code: number | null;
  subcode: number | null;
  message: string;
  fbtraceId: string | null;
}

function parseGraphErrorBody(body: unknown): ParsedGraphErrorPayload | null {
  if (!isRecord(body)) {
    return null;
  }
  const error = body.error;
  if (!isRecord(error)) {
    return null;
  }
  return {
    code: typeof error.code === "number" ? error.code : null,
    subcode:
      typeof error.error_subcode === "number" ? error.error_subcode : null,
    message:
      typeof error.message === "string"
        ? error.message
        : "Graph API error without a message",
    fbtraceId: typeof error.fbtrace_id === "string" ? error.fbtrace_id : null,
  };
}

/** Map a non-2xx Graph response to the typed error surface. */
export function classifyWhatsAppGraphHttpError(
  httpStatus: number,
  body: unknown
): WhatsAppGraphApiError {
  const parsed = parseGraphErrorBody(body);
  const code = parsed?.code ?? null;
  if (code === null) {
    return {
      kind: "unknown_graph_error",
      code: null,
      subcode: parsed?.subcode ?? null,
      message:
        parsed?.message ??
        "Graph API returned a non-2xx status without a parseable error payload",
      httpStatus,
      fbtraceId: parsed?.fbtraceId ?? null,
    };
  }

  let kind: WhatsAppGraphErrorKind;
  if (code === 131_047) {
    kind = "window_expired";
  } else if (code === 131_026) {
    kind = "recipient_not_on_whatsapp";
  } else if (code === 132_000) {
    kind = "template_param_mismatch";
  } else if (RATE_LIMITED_ERROR_CODES.has(code)) {
    kind = "rate_limited";
  } else if (
    code >= TEMPLATE_ERROR_CODE_MIN &&
    code <= TEMPLATE_ERROR_CODE_MAX
  ) {
    kind = "template_issue";
  } else {
    kind = "unknown_graph_error";
  }

  return {
    kind,
    code,
    subcode: parsed?.subcode ?? null,
    message: parsed?.message ?? "Graph API error",
    httpStatus,
    fbtraceId: parsed?.fbtraceId ?? null,
  };
}

function extractWamid(body: unknown): string | null {
  if (!isRecord(body) || !Array.isArray(body.messages)) {
    return null;
  }
  const first = body.messages[0];
  if (!isRecord(first) || typeof first.id !== "string") {
    return null;
  }
  return first.id;
}

/** The `after` cursor to keep listing with, or null when this is the last page. */
function extractNextPageCursor(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.paging)) {
    return null;
  }
  const paging = body.paging;
  if (typeof paging.next !== "string" || !isRecord(paging.cursors)) {
    return null;
  }
  const cursors = paging.cursors;
  return typeof cursors.after === "string" ? cursors.after : null;
}

function parseRemoteTemplate(
  body: unknown,
  fallback: { name: string; language: string }
): WhatsAppTemplateOperationResult {
  if (!isRecord(body) || typeof body.id !== "string") {
    return new Err(
      unknownGraphApiError("Graph API template response carried no template id")
    );
  }
  return new Ok({
    id: body.id,
    name: typeof body.name === "string" ? body.name : fallback.name,
    language:
      typeof body.language === "string" ? body.language : fallback.language,
    status: typeof body.status === "string" ? body.status : "UNKNOWN",
    category: typeof body.category === "string" ? body.category : "UNKNOWN",
    correctCategory:
      typeof body.correct_category === "string" ? body.correct_category : null,
  });
}

interface GraphRequestInit {
  method: "POST" | "GET";
  headers: Record<string, string>;
  body?: string;
}

export class WhatsAppGraphClient {
  private readonly credentials: WhatsAppConnectionCredentials;
  private readonly gates: WhatsAppSendGateContext;

  constructor(
    credentials: WhatsAppConnectionCredentials,
    gates: WhatsAppSendGateContext
  ) {
    this.credentials = credentials;
    this.gates = gates;
  }

  /**
   * Send a free-form (non-template) text message. Only valid inside the 24h
   * customer-service window; an HTTP-layer rejection outside the window
   * surfaces typed as `window_expired` — the caller's re-opener trigger
   * (Phase 2). Per the live probe (ticket #432, finding F1), Meta may also
   * ACCEPT the send (200 + wamid) and deliver the 131047 failure later as a
   * `failed` status webhook: an Ok result means accepted, not delivered,
   * and the re-opener must key on the webhook failed-status path.
   */
  async sendTextMessage(input: {
    to: string;
    body: string;
    previewUrl?: boolean;
  }): Promise<WhatsAppMessageSendResult> {
    const gate = await this.enforceSendGates(input.to);
    if (gate.isErr()) {
      return new Err(gate.error);
    }
    return this.sendMessagesRequest(
      {
        messaging_product: "whatsapp",
        to: gate.value.toField,
        type: "text",
        text: {
          body: input.body,
          preview_url: input.previewUrl ?? false,
        },
      },
      { toField: gate.value.toField, phoneStored: gate.value.stored }
    );
  }

  /**
   * Send one of the standard catalog templates, in the chosen language, with
   * positional body parameters. The parameter count is pre-flown against the
   * catalog definition so a mismatch fails locally (the same class Meta
   * answers with 132000) without burning an HTTP call.
   */
  async sendTemplateMessage(input: {
    to: string;
    templateName: WhatsAppCatalogTemplateName;
    language: WhatsAppCatalogLanguage;
    bodyParams: string[];
  }): Promise<WhatsAppMessageSendResult> {
    const definition = findCatalogTemplateDefinition(
      input.templateName,
      input.language
    );
    if (!definition) {
      // Unreachable through the typed union; a miss means the catalog module
      // itself is corrupt — a bug to surface loudly, not a domain error.
      throw new Error(
        `Standard template catalog is missing ${input.templateName}/${input.language}`
      );
    }
    const expected = definition.bodyExample.length;
    if (input.bodyParams.length !== expected) {
      return new Err({
        kind: "template_param_mismatch",
        templateName: input.templateName,
        expected,
        got: input.bodyParams.length,
      });
    }

    const gate = await this.enforceSendGates(input.to);
    if (gate.isErr()) {
      return new Err(gate.error);
    }
    return this.sendMessagesRequest(
      {
        messaging_product: "whatsapp",
        to: gate.value.toField,
        type: "template",
        template: {
          name: input.templateName,
          language: { code: input.language },
          components: [
            {
              type: "body",
              parameters: input.bodyParams.map((text) => ({
                type: "text",
                text,
              })),
            },
          ],
        },
      },
      {
        toField: gate.value.toField,
        phoneStored: gate.value.stored,
        templateName: input.templateName,
        language: input.language,
      }
    );
  }

  /**
   * Create one template definition on the connected WhatsApp account.
   *
   * Catalog ops here are CREATE-ONLY (#457 scope). Two live constraints any
   * re-run hits (probe finding F8 / spec amendment 3):
   * - creating a name that already exists on the account fails (surfaced
   *   typed as `template_issue`) — retrying the catalog is safe only for
   *   entries that were never created;
   * - re-creating a name under a DIFFERENT category is blocked for minutes
   *   while the old instance's deletion propagates (subcode 2388025), so a
   *   category fix means delete → wait for propagation → create, or
   *   name-versioning. That mechanics belongs to the catalog-ops owner
   *   (#460+), not this client. `listMessageTemplates` /
   *   `getStandardCatalogDrift` are how callers learn current state.
   */
  async createMessageTemplate(
    definition: WhatsAppCatalogTemplateDefinition
  ): Promise<WhatsAppTemplateOperationResult> {
    const result = await this.graphRequest(
      `/${this.credentials.wabaId}/message_templates`,
      {
        method: "POST",
        headers: this.postHeaders(),
        body: JSON.stringify({
          name: definition.name,
          language: definition.language,
          category: definition.category,
          components: [
            {
              // Creation component types are UPPERCASE ("BODY") per the
              // Graph API docs and the probe's live-validated
              // templates-create leg; SEND payload components stay
              // lowercase ("body") — the casing split is real.
              type: "BODY",
              text: definition.bodyText,
              example: { body_text: [definition.bodyExample] },
            },
          ],
        }),
      }
    );
    if (result.isErr()) {
      return new Err(result.error);
    }
    return parseRemoteTemplate(result.value, {
      name: definition.name,
      language: definition.language,
    });
  }

  /**
   * Create the full standard catalog (8 entries). Sequential on purpose —
   * Meta caps template creation at 100/hour/messaging account and reviews
   * each on create; a failed entry is reported as Err and the run continues,
   * so the connection flow (#460+) can retry just the gaps. "Retry the
   * gaps" means entries that were NEVER created: an entry that already
   * exists fails on re-create (see {@link WhatsAppGraphClient.createMessageTemplate}
   * for the create-only constraints incl. the F8 deletion-propagation
   * lock), and existing entries are inspected via
   * `getStandardCatalogDrift` instead.
   */
  async createStandardTemplateCatalog(): Promise<
    WhatsAppTemplateOperationResult[]
  > {
    const results: WhatsAppTemplateOperationResult[] = [];
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      results.push(await this.createMessageTemplate(definition));
    }
    return results;
  }

  /**
   * List the account's templates incl. the category-drift fields, following
   * the Graph paging cursor until exhausted (page size 50, the probe's
   * live-validated shape) — a single-page read would silently drop
   * off-page catalog instances and understate drift.
   */
  async listMessageTemplates(): Promise<
    Result<WhatsAppRemoteTemplateInfo[], WhatsAppGraphApiError>
  > {
    const listPath = `/${this.credentials.wabaId}/message_templates?fields=id,name,language,status,category,correct_category&limit=${TEMPLATE_LIST_PAGE_SIZE}`;
    const templates: WhatsAppRemoteTemplateInfo[] = [];
    let path = listPath;
    for (let page = 0; page < TEMPLATE_LIST_MAX_PAGES; page++) {
      const result = await this.graphRequest(path, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.credentials.accessToken}`,
        },
      });
      if (result.isErr()) {
        return new Err(result.error);
      }
      const body = result.value;
      if (!isRecord(body) || !Array.isArray(body.data)) {
        return new Err(
          unknownGraphApiError(
            "Graph API template list response carried no data array"
          )
        );
      }
      for (const item of body.data) {
        const parsed = parseRemoteTemplate(item, {
          name: "unknown",
          language: "unknown",
        });
        if (parsed.isErr()) {
          return new Err(parsed.error);
        }
        templates.push(parsed.value);
      }
      const nextCursor = extractNextPageCursor(body);
      if (!nextCursor) {
        break;
      }
      path = `${listPath}&after=${encodeURIComponent(nextCursor)}`;
    }
    return new Ok(templates);
  }

  /**
   * Category-drift visibility for the standard catalog: each row pairs the
   * DECLARED category (always utility here) with Meta's current and corrected
   * categories. A drift to marketing silently shifts pricing (~7.5x in
   * India) — this is what later tickets surface in-product. Catalog entries
   * with no remote template yet (not created / deleted) are simply absent;
   * creation-state tracking lives on the connection record (#460+), not here.
   */
  async getStandardCatalogDrift(): Promise<
    Result<WhatsAppTemplateCategoryDrift[], WhatsAppGraphApiError>
  > {
    const listed = await this.listMessageTemplates();
    if (listed.isErr()) {
      return new Err(listed.error);
    }
    const drifts: WhatsAppTemplateCategoryDrift[] = [];
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      const remote = listed.value.find(
        (template) =>
          template.name === definition.name &&
          (template.language === definition.language ||
            template.language.startsWith(`${definition.language}_`))
      );
      if (!remote) {
        continue;
      }
      const effectiveCategory = remote.correctCategory ?? remote.category;
      drifts.push({
        name: definition.name,
        language: definition.language,
        remoteId: remote.id,
        remoteStatus: remote.status,
        declaredCategory: definition.category,
        metaCategory: remote.category,
        correctedCategory: remote.correctCategory,
        drifted:
          effectiveCategory.toLowerCase() !== definition.category.toLowerCase(),
      });
    }
    return new Ok(drifts);
  }

  private async enforceSendGates(
    to: string
  ): Promise<Result<{ stored: string; toField: string }, WhatsAppSendError>> {
    if (!this.gates.featureEnabled) {
      return new Err({ kind: "feature_disabled" });
    }
    const normalized = normalizeE164PhoneNumber(to);
    if (normalized.isErr()) {
      return new Err({ kind: "invalid_phone_number", input: to });
    }
    if (await this.gates.isStopListed(normalized.value.stored)) {
      return new Err({
        kind: "stop_listed",
        phone: normalized.value.stored,
      });
    }
    const { monthlyCap } = this.gates;
    if ((await monthlyCap.currentCount()) >= monthlyCap.limit) {
      return new Err({
        kind: "monthly_cap_exhausted",
        limit: monthlyCap.limit,
      });
    }
    return new Ok(normalized.value);
  }

  private async sendMessagesRequest(
    payload: unknown,
    sendIdentity: {
      toField: string;
      phoneStored: string;
      templateName?: string;
      language?: string;
    }
  ): Promise<WhatsAppMessageSendResult> {
    const result = await this.graphRequest(
      `/${this.credentials.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: this.postHeaders(),
        body: JSON.stringify(payload),
      }
    );
    if (result.isErr()) {
      return new Err({ kind: "graph_api_error", graphError: result.error });
    }
    const wamid = extractWamid(result.value);
    if (!wamid) {
      return new Err({
        kind: "graph_api_error",
        graphError: unknownGraphApiError(
          "Graph API send response carried no message id"
        ),
      });
    }
    await this.gates.monthlyCap.recordAcceptedSend({
      wamid,
      toField: sendIdentity.toField,
      phoneStored: sendIdentity.phoneStored,
      templateName: sendIdentity.templateName ?? null,
      language: sendIdentity.language ?? null,
    });
    return new Ok({ wamid });
  }

  private postHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.credentials.accessToken}`,
      "Content-Type": "application/json",
    };
  }

  private async graphRequest(
    path: string,
    init: GraphRequestInit
  ): Promise<Result<unknown, WhatsAppGraphApiError>> {
    const url = `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}${path}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: init.method,
        headers: init.headers,
        body: init.body,
        signal: AbortSignal.timeout(WHATSAPP_GRAPH_REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      return new Err({
        kind: "network_error",
        code: null,
        subcode: null,
        message: normalizeError(err).message,
        httpStatus: null,
        fbtraceId: null,
      });
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Non-JSON body — classification below reports it as an unknown error.
    }
    if (!response.ok) {
      return new Err(classifyWhatsAppGraphHttpError(response.status, body));
    }
    return new Ok(body);
  }
}

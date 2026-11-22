import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WHATSAPP_GRAPH_API_BASE_URL,
  WHATSAPP_GRAPH_API_VERSION,
} from "./client";
import {
  formatWhatsAppSignupStepError,
  unsubscribeAppFromWaba,
  WHATSAPP_REGISTER_DEFAULT_PIN,
  type WhatsAppCatalogEntryState,
  WhatsAppEmbeddedSignupFlow,
} from "./embedded_signup";
import { STANDARD_TEMPLATE_CATALOG } from "./templates";

// Request-shape suite (the WA-1 / sandbox-STS precedent): the fetch boundary
// is mocked and every assertion pins the HTTP request the Embedded Signup
// server-side flow WOULD SEND to Meta — URL, method, headers, body — never
// the Graph API's behavior. Red-first against ticket #459's acceptance
// criteria; the probe findings (#432 F4/F8) are pinned here too:
// - F4: the app↔WABA subscription (POST /{wabaId}/subscribed_apps) is its
//   own explicit step, and the flow VERIFIES it by reading the subscription
//   list back before the connection is accepted;
// - F8: catalog creation is check-then-create and a 2388025
//   deletion-propagation lock is recorded per-entry, never fatal.

const APP_ID = "1234567890123456";
const APP_SECRET = "shsec-test-app-secret";
const CODE = "AQA...embedded-signup-code #not-plain";
const WABA_ID = "102290129340398";
const PHONE_NUMBER_ID = "106540352301";
const BUSINESS_TOKEN = "EAAB-business-token-from-exchange";

function okFetch(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(payload),
  };
}

const fetchMock = vi.fn();

function makeFlow(): WhatsAppEmbeddedSignupFlow {
  return new WhatsAppEmbeddedSignupFlow({
    appId: APP_ID,
    appSecret: APP_SECRET,
  });
}

/** Queue fetch responses in call order. */
function queue(
  ...responses: Array<
    { body: unknown; status?: number } | Record<string, unknown> | Error
  >
) {
  for (const response of responses) {
    if (response instanceof Error) {
      fetchMock.mockRejectedValueOnce(response);
    } else if ("body" in response) {
      const status =
        "status" in response && typeof response.status === "number"
          ? response.status
          : 200;
      fetchMock.mockResolvedValueOnce(okFetch(response.body, status));
    } else {
      fetchMock.mockResolvedValueOnce(okFetch(response));
    }
  }
}

const EXCHANGE_OK = { access_token: BUSINESS_TOKEN, token_type: "bearer" };
const REGISTER_OK = { success: true };
const SUBSCRIBE_OK = { success: true };
const VERIFY_OK = {
  data: [{ id: APP_ID, name: "Uday" }],
};
const PHONE_META_OK = {
  display_phone_number: "+1 555-168-4515",
  verified_name: "Acme Ops",
  code_verification_status: "VERIFIED",
};
const TEMPLATE_CREATE_OK = {
  id: "tpl-id",
  status: "PENDING",
  category: "UTILITY",
};

function templateListBody(
  existing: Array<{ id: string; name: string; language: string }>
) {
  return { data: existing, paging: {} };
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("exchangeCodeForBusinessToken — request shape", () => {
  it("GETs the Graph oauth/access_token endpoint with client_id, client_secret and the URL-encoded code", async () => {
    queue(EXCHANGE_OK);
    const flow = makeFlow();

    const result = await flow.exchangeCodeForBusinessToken({ code: CODE });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    const parsed = new URL(String(url));
    expect(parsed.origin).toBe(WHATSAPP_GRAPH_API_BASE_URL);
    expect(parsed.pathname).toBe(
      `/${WHATSAPP_GRAPH_API_VERSION}/oauth/access_token`
    );
    expect(parsed.searchParams.get("client_id")).toBe(APP_ID);
    expect(parsed.searchParams.get("client_secret")).toBe(APP_SECRET);
    expect(parsed.searchParams.get("code")).toBe(CODE);
    expect(init.method).toBe("GET");
  });

  it("returns the business access token from the response", async () => {
    queue(EXCHANGE_OK);
    const flow = makeFlow();

    const result = await flow.exchangeCodeForBusinessToken({ code: CODE });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value).toBe(BUSINESS_TOKEN);
  });

  it("surfaces a Graph rejection typed with the code_exchange step", async () => {
    queue({
      body: { error: { code: 100, message: "Invalid verification code" } },
      status: 400,
    });
    const flow = makeFlow();

    const result = await flow.exchangeCodeForBusinessToken({ code: "stale" });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("code_exchange");
    expect(result.error.graphError?.code).toBe(100);
    expect(result.error.graphError?.httpStatus).toBe(400);
  });

  it("refuses a 200 response that carries no access token (malformed)", async () => {
    queue({ token_type: "bearer" });
    const flow = makeFlow();

    const result = await flow.exchangeCodeForBusinessToken({ code: CODE });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("code_exchange");
    expect(result.error.message).toContain("access_token");
  });

  it("surfaces network failures as network errors on the code_exchange step", async () => {
    queue(new Error("connection reset"));
    const flow = makeFlow();

    const result = await flow.exchangeCodeForBusinessToken({ code: CODE });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("code_exchange");
    expect(result.error.graphError?.kind).toBe("network_error");
  });
});

describe("registerPhoneNumber — request shape", () => {
  it("POSTs the messaging_product + pin payload to the phone-number register endpoint", async () => {
    queue(REGISTER_OK);
    const flow = makeFlow();

    const result = await flow.registerPhoneNumber({
      phoneNumberId: PHONE_NUMBER_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/register`
    );
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Bearer ${BUSINESS_TOKEN}`);
    // Adding a number does NOT finish registration — this explicit call is
    // what does (the ticket's own warning; research §2.3).
    expect(JSON.parse(init.body)).toEqual({
      messaging_product: "whatsapp",
      pin: WHATSAPP_REGISTER_DEFAULT_PIN,
    });
  });

  it("surfaces a Graph rejection typed with the number_registration step", async () => {
    queue({
      body: {
        error: { code: 138, message: "Two-step verification pin conflict" },
      },
      status: 400,
    });
    const flow = makeFlow();

    const result = await flow.registerPhoneNumber({
      phoneNumberId: PHONE_NUMBER_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("number_registration");
    expect(result.error.graphError?.code).toBe(138);
  });
});

describe("subscribeAppToWaba — request shape (probe finding F4)", () => {
  it("POSTs to the WABA subscribed_apps endpoint — the call that actually routes events", async () => {
    queue(SUBSCRIBE_OK);
    const flow = makeFlow();

    const result = await flow.subscribeAppToWaba({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${WABA_ID}/subscribed_apps`
    );
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Bearer ${BUSINESS_TOKEN}`);
  });

  it("surfaces a Graph rejection typed with the webhook_subscription step", async () => {
    queue({
      body: { error: { code: 200, message: "Missing permission" } },
      status: 403,
    });
    const flow = makeFlow();

    const result = await flow.subscribeAppToWaba({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("webhook_subscription");
    expect(result.error.graphError?.code).toBe(200);
  });
});

describe("unsubscribeAppFromWaba — the disconnect's Meta-side half", () => {
  it("DELETEs the WABA subscribed_apps entry with the stored connection's token", async () => {
    queue({ success: true });

    const result = await unsubscribeAppFromWaba({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${WABA_ID}/subscribed_apps`
    );
    expect(init.method).toBe("DELETE");
    expect(init.headers.Authorization).toBe(`Bearer ${BUSINESS_TOKEN}`);
  });

  it("never fails the disconnect — Graph errors resolve Ok (local disconnect proceeds)", async () => {
    queue({
      body: { error: { code: 10, message: "Permission denied" } },
      status: 403,
    });

    const result = await unsubscribeAppFromWaba({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
  });

  it("never fails the disconnect on a network error either", async () => {
    queue(new Error("connection reset"));

    const result = await unsubscribeAppFromWaba({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
  });
});

describe("Graph timeout boundary (WA-1's WHATSAPP_GRAPH_REQUEST_TIMEOUT_MS)", () => {
  it("carries an abort signal on the exchange call — a stalled Meta call surfaces as network_error, never hangs the connect", async () => {
    queue(EXCHANGE_OK);
    const flow = makeFlow();

    await flow.exchangeCodeForBusinessToken({ code: CODE });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("carries an abort signal on the disconnect's unsubscribe call", async () => {
    queue({ success: true });

    await unsubscribeAppFromWaba({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("verifyAppSubscription — Meta-side state check", () => {
  it("GETs the WABA subscribed_apps list and accepts when OUR app id is subscribed", async () => {
    queue(VERIFY_OK);
    const flow = makeFlow();

    const result = await flow.verifyAppSubscription({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
      appId: APP_ID,
    });

    expect(result.isOk()).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${WABA_ID}/subscribed_apps`
    );
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe(`Bearer ${BUSINESS_TOKEN}`);
  });

  it("refuses when the app is NOT in the subscription list — the silent-routing class the probe caught", async () => {
    queue({
      data: [{ id: "999999999999999", name: "WA DevX (Meta internal)" }],
    });
    const flow = makeFlow();

    const result = await flow.verifyAppSubscription({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
      appId: APP_ID,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("subscription_verification");
  });
});

describe("fetchPhoneNumberMetadata — best-effort display state", () => {
  it("GETs the phone-number fields and parses the display number + verified name", async () => {
    queue(PHONE_META_OK);
    const flow = makeFlow();

    const result = await flow.fetchPhoneNumberMetadata({
      phoneNumberId: PHONE_NUMBER_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    const [url] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${PHONE_NUMBER_ID}` +
        `?fields=display_phone_number,verified_name,code_verification_status`
    );
    if (result.isErr()) {
      return;
    }
    expect(result.value.displayPhoneNumber).toBe("+1 555-168-4515");
    expect(result.value.verifiedName).toBe("Acme Ops");
  });

  it("resolves nulls instead of failing when Meta answers oddly — metadata never blocks the connect", async () => {
    queue({ some_unexpected_shape: true });
    const flow = makeFlow();

    const result = await flow.fetchPhoneNumberMetadata({
      phoneNumberId: PHONE_NUMBER_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.displayPhoneNumber).toBeNull();
    expect(result.value.verifiedName).toBeNull();
  });

  it("resolves nulls instead of failing on a network error", async () => {
    queue(new Error("timeout"));
    const flow = makeFlow();

    const result = await flow.fetchPhoneNumberMetadata({
      phoneNumberId: PHONE_NUMBER_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.displayPhoneNumber).toBeNull();
  });
});

describe("ensureStandardTemplateCatalog — check-then-create (probe finding F8)", () => {
  it("creates every missing catalog entry when the account has none", async () => {
    queue(templateListBody([]));
    for (let i = 0; i < STANDARD_TEMPLATE_CATALOG.length; i++) {
      queue({ ...TEMPLATE_CREATE_OK, id: `tpl-${i}` });
    }
    const flow = makeFlow();

    const result = await flow.ensureStandardTemplateCatalog({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const entries = result.value;
    expect(entries).toHaveLength(STANDARD_TEMPLATE_CATALOG.length);
    expect(entries.every((e) => e.outcome === "created")).toBe(true);
    // 1 list call + 8 creates.
    expect(fetchMock).toHaveBeenCalledTimes(
      1 + STANDARD_TEMPLATE_CATALOG.length
    );
    // Every create hits the WABA message_templates endpoint (WA-1's shape).
    const createCalls = fetchMock.mock.calls.slice(1);
    for (const [url, init] of createCalls) {
      expect(url).toBe(
        `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${WABA_ID}/message_templates`
      );
      expect(init.method).toBe("POST");
      const body = JSON.parse(init.body);
      expect(body.components[0].type).toBe("BODY");
    }
  });

  it("skips entries that already exist (name + language match) and reports them as existed", async () => {
    const existing = [
      { id: "tpl-exists-1", name: "task_assigned", language: "en" },
      { id: "tpl-exists-2", name: "task_assigned", language: "hi" },
    ];
    queue(templateListBody(existing));
    for (
      let i = 0;
      i < STANDARD_TEMPLATE_CATALOG.length - existing.length;
      i++
    ) {
      queue({ ...TEMPLATE_CREATE_OK, id: `tpl-new-${i}` });
    }
    const flow = makeFlow();

    const result = await flow.ensureStandardTemplateCatalog({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const entries = result.value;
    const existed = entries.filter((e) => e.outcome === "existed");
    expect(existed).toHaveLength(2);
    expect(existed.map((e) => e.remoteId).sort()).toEqual([
      "tpl-exists-1",
      "tpl-exists-2",
    ]);
    // 1 list + only the 6 missing creates — existing entries are never re-created.
    expect(fetchMock).toHaveBeenCalledTimes(
      1 + (STANDARD_TEMPLATE_CATALOG.length - 2)
    );
  });

  it("treats a region-qualified remote language (en_US) as the en entry", async () => {
    const existing = [
      { id: "tpl-region", name: "task_assigned", language: "en_US" },
    ];
    queue(templateListBody(existing));
    for (let i = 0; i < STANDARD_TEMPLATE_CATALOG.length - 1; i++) {
      queue({ ...TEMPLATE_CREATE_OK, id: `tpl-new-${i}` });
    }
    const flow = makeFlow();

    const result = await flow.ensureStandardTemplateCatalog({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    if (result.isErr()) {
      throw new Error("expected ok");
    }
    const existed = result.value.filter((e) => e.outcome === "existed");
    expect(existed.map((e) => e.name)).toEqual(["task_assigned"]);
  });

  it("continues past a failed create and records the failure per-entry", async () => {
    queue(templateListBody([]));
    // First create fails with a generic template error, the rest succeed.
    queue({
      body: {
        error: { code: 132_005, message: "Template text violates policy" },
      },
      status: 400,
    });
    for (let i = 0; i < STANDARD_TEMPLATE_CATALOG.length - 1; i++) {
      queue({ ...TEMPLATE_CREATE_OK, id: `tpl-${i}` });
    }
    const flow = makeFlow();

    const result = await flow.ensureStandardTemplateCatalog({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const entries = result.value;
    const failed = entries.filter((e) => e.outcome === "failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].errorCode).toBe(132_005);
    // The run continued: every other entry still reports created.
    expect(entries.filter((e) => e.outcome === "created")).toHaveLength(
      STANDARD_TEMPLATE_CATALOG.length - 1
    );
  });

  it("records the 2388025 deletion-propagation lock per-entry and never dies on it", async () => {
    queue(templateListBody([]));
    queue({
      body: {
        error: {
          code: 132_001,
          error_subcode: 2388025,
          message: "Template name is locked while a prior deletion propagates",
        },
      },
      status: 400,
    });
    for (let i = 0; i < STANDARD_TEMPLATE_CATALOG.length - 1; i++) {
      queue({ ...TEMPLATE_CREATE_OK, id: `tpl-${i}` });
    }
    const flow = makeFlow();

    const result = await flow.ensureStandardTemplateCatalog({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const failed: WhatsAppCatalogEntryState[] = result.value.filter(
      (e) => e.outcome === "failed"
    );
    expect(failed).toHaveLength(1);
    expect(failed[0].errorCode).toBe(132_001);
    expect(failed[0].errorSubcode).toBe(2388025);
    expect(result.value.filter((e) => e.outcome === "created")).toHaveLength(
      STANDARD_TEMPLATE_CATALOG.length - 1
    );
  });

  it("reports every entry as failed when even the listing cannot be read", async () => {
    queue({
      body: { error: { code: 10, message: "Permission denied" } },
      status: 403,
    });
    const flow = makeFlow();

    const result = await flow.ensureStandardTemplateCatalog({
      wabaId: WABA_ID,
      accessToken: BUSINESS_TOKEN,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const entries = result.value;
    expect(entries).toHaveLength(STANDARD_TEMPLATE_CATALOG.length);
    expect(entries.every((e) => e.outcome === "failed")).toBe(true);
    expect(entries.every((e) => e.errorCode === 10)).toBe(true);
    // Only the list call was made — no creates attempted on a failed listing.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("completeEmbeddedSignup — orchestration", () => {
  it("runs exchange → register → subscribe → verify → metadata → catalog in order and aggregates the outcome", async () => {
    queue(EXCHANGE_OK, REGISTER_OK, SUBSCRIBE_OK, VERIFY_OK, PHONE_META_OK);
    queue(templateListBody([]));
    for (let i = 0; i < STANDARD_TEMPLATE_CATALOG.length; i++) {
      queue({ ...TEMPLATE_CREATE_OK, id: `tpl-${i}` });
    }
    const flow = makeFlow();

    const result = await flow.completeEmbeddedSignup({
      code: CODE,
      wabaId: WABA_ID,
      phoneNumberId: PHONE_NUMBER_ID,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const outcome = result.value;
    expect(outcome.accessToken).toBe(BUSINESS_TOKEN);
    expect(outcome.wabaId).toBe(WABA_ID);
    expect(outcome.phoneNumberId).toBe(PHONE_NUMBER_ID);
    expect(outcome.subscriptionVerified).toBe(true);
    expect(outcome.displayPhoneNumber).toBe("+1 555-168-4515");
    expect(outcome.verifiedName).toBe("Acme Ops");
    expect(outcome.catalog).toHaveLength(STANDARD_TEMPLATE_CATALOG.length);
    // Call order is the documented server-side sequence (research §2.3).
    const paths = fetchMock.mock.calls.map(
      ([url]) => new URL(String(url)).pathname
    );
    expect(paths[0]).toBe(`/${WHATSAPP_GRAPH_API_VERSION}/oauth/access_token`);
    expect(paths[1]).toBe(
      `/${WHATSAPP_GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/register`
    );
    expect(paths[2]).toBe(
      `/${WHATSAPP_GRAPH_API_VERSION}/${WABA_ID}/subscribed_apps`
    );
    expect(paths[3]).toBe(
      `/${WHATSAPP_GRAPH_API_VERSION}/${WABA_ID}/subscribed_apps`
    );
    expect(paths[4]).toBe(`/${WHATSAPP_GRAPH_API_VERSION}/${PHONE_NUMBER_ID}`);
  });

  it("stops at the first failing step and never makes the later calls", async () => {
    // Exchange succeeds, register fails — subscribe/verify/catalog must not run.
    queue(EXCHANGE_OK, {
      body: { error: { code: 138, message: "pin conflict" } },
      status: 400,
    });
    const flow = makeFlow();

    const result = await flow.completeEmbeddedSignup({
      code: CODE,
      wabaId: WABA_ID,
      phoneNumberId: PHONE_NUMBER_ID,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("number_registration");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refuses the connection when the subscription verify does not list our app", async () => {
    queue(EXCHANGE_OK, REGISTER_OK, SUBSCRIBE_OK, {
      data: [{ id: "999999999999999", name: "WA DevX" }],
    });
    const flow = makeFlow();

    const result = await flow.completeEmbeddedSignup({
      code: CODE,
      wabaId: WABA_ID,
      phoneNumberId: PHONE_NUMBER_ID,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.step).toBe("subscription_verification");
    // Metadata + catalog never ran.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("still completes when the catalog is entirely rejected — creation state surfaces per-entry", async () => {
    queue(EXCHANGE_OK, REGISTER_OK, SUBSCRIBE_OK, VERIFY_OK, PHONE_META_OK);
    queue({
      body: { error: { code: 10, message: "Permission denied" } },
      status: 403,
    });
    const flow = makeFlow();

    const result = await flow.completeEmbeddedSignup({
      code: CODE,
      wabaId: WABA_ID,
      phoneNumberId: PHONE_NUMBER_ID,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.subscriptionVerified).toBe(true);
    expect(result.value.catalog).toHaveLength(STANDARD_TEMPLATE_CATALOG.length);
    expect(result.value.catalog.every((e) => e.outcome === "failed")).toBe(
      true
    );
  });
});

describe("formatWhatsAppSignupStepError — the admin-facing diagnostic (typed Graph detail survives)", () => {
  it("appends the Graph code, subcode and Meta's message for an HTTP-layer rejection", () => {
    expect(
      formatWhatsAppSignupStepError({
        step: "number_registration",
        message: "Number registration failed",
        graphError: {
          kind: "template_issue",
          code: 132001,
          subcode: 2388025,
          message: "Template name is locked while a prior deletion propagates",
          httpStatus: 400,
          fbtraceId: "Az123",
        },
      })
    ).toBe(
      "Number registration failed (Meta: error 132001, subcode 2388025, Template name is locked while a prior deletion propagates)"
    );
  });

  it("keeps a network error's raw message without duplicating the diagnostic", () => {
    expect(
      formatWhatsAppSignupStepError({
        step: "code_exchange",
        message: "connection reset",
        graphError: {
          kind: "network_error",
          code: null,
          subcode: null,
          message: "connection reset",
          httpStatus: null,
          fbtraceId: null,
        },
      })
    ).toBe("connection reset");
  });

  it("returns the static message unchanged when no Graph diagnostic exists", () => {
    expect(
      formatWhatsAppSignupStepError({
        step: "subscription_verification",
        message:
          "Webhook subscription could not be verified on the WhatsApp account",
        graphError: null,
      })
    ).toBe(
      "Webhook subscription could not be verified on the WhatsApp account"
    );
  });

  it("carries Meta's message even when no code is parseable", () => {
    expect(
      formatWhatsAppSignupStepError({
        step: "webhook_subscription",
        message: "Webhook subscription failed",
        graphError: {
          kind: "unknown_graph_error",
          code: null,
          subcode: null,
          message: "Some odd payload",
          httpStatus: 500,
          fbtraceId: null,
        },
      })
    ).toBe("Webhook subscription failed (Meta: Some odd payload)");
  });
});

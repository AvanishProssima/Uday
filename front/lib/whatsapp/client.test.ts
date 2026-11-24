import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsAppSendGateContext } from "./client";
import {
  classifyWhatsAppGraphHttpError,
  isWhatsAppIntegrationEnabled,
  WHATSAPP_GRAPH_API_BASE_URL,
  WHATSAPP_GRAPH_API_VERSION,
  WHATSAPP_INTEGRATION_FEATURE_FLAG,
  WhatsAppGraphClient,
} from "./client";
import { STANDARD_TEMPLATE_CATALOG } from "./templates";

// Request-shape suite (the sandbox-STS precedent): the fetch boundary is
// mocked and every assertion pins the HTTP request the client WOULD SEND —
// URL, method, headers, JSON body — never the Graph API's behavior. Red-first:
// written against the #457 acceptance criteria before the implementation.

const CONNECTION = {
  wabaId: "102290129340398",
  phoneNumberId: "106540352301",
  accessToken: "EAAG-test-access-token",
};

const STORED_PHONE = "919876543210";
const TO_FIELD = "+919876543210";

const SEND_SUCCESS_BODY = {
  messaging_product: "whatsapp",
  contacts: [{ input: TO_FIELD, wa_id: STORED_PHONE }],
  messages: [{ id: "wamid.HBgMOTE5ODc2NTQzMjEwFgLRKSEyNjA1NTM4NzA0Fg" }],
};

function okFetch(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(payload),
  };
}

function errorFetch(error: unknown, status = 400) {
  return okFetch({ error }, status);
}

function graphError(code: number, message = `mock graph error ${code}`) {
  return {
    message,
    type: "OAuthException",
    code,
    error_data: { messaging_product: "whatsapp" },
    error_subcode: 2494065,
    fbtrace_id: `AbCdEf${code}`,
  };
}

function makeGates(
  overrides: {
    featureEnabled?: boolean;
    stopListed?: boolean;
    currentCount?: number;
    limit?: number;
  } = {}
) {
  const isStopListed = vi.fn(async () => overrides.stopListed ?? false);
  const currentCount = vi.fn(async () => overrides.currentCount ?? 0);
  const recordAcceptedSend = vi.fn(async () => undefined);
  const gates = {
    featureEnabled: overrides.featureEnabled ?? true,
    isStopListed,
    monthlyCap: {
      limit: overrides.limit ?? 1_000,
      currentCount,
      recordAcceptedSend,
    },
  } satisfies WhatsAppSendGateContext;
  return { gates, isStopListed, currentCount, recordAcceptedSend };
}

function makeClient(gates: WhatsAppSendGateContext): WhatsAppGraphClient {
  return new WhatsAppGraphClient(CONNECTION, gates);
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("WhatsAppGraphClient.sendTextMessage — request shape", () => {
  it("POSTs the text payload to the phone-number-id messages endpoint", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "Tender IREPS/2026/041 documents reviewed.",
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.wamid).toBe(SEND_SUCCESS_BODY.messages[0].id);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${CONNECTION.phoneNumberId}/messages`
    );
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Authorization: `Bearer ${CONNECTION.accessToken}`,
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init.body)).toEqual({
      messaging_product: "whatsapp",
      to: TO_FIELD,
      type: "text",
      text: {
        body: "Tender IREPS/2026/041 documents reviewed.",
        preview_url: false,
      },
    });
  });

  it("normalizes a stored bare 91… number to the +91… send form (E.164 rule)", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: "91 98765 43210",
      body: "hello",
    });

    expect(result.isOk()).toBe(true);
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body).to).toBe("+919876543210");
  });

  it("forwards preview_url when requested", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));
    const { gates } = makeGates();
    const client = makeClient(gates);

    await client.sendTextMessage({
      to: STORED_PHONE,
      body: "see https://uday.prossimatech.com",
      previewUrl: true,
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body).text.preview_url).toBe(true);
  });
});

describe("WhatsAppGraphClient.sendTemplateMessage — request shape", () => {
  it("POSTs the template payload with ordered body parameters", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTemplateMessage({
      to: STORED_PHONE,
      templateName: "document_request",
      language: "en",
      bodyParams: [
        "the GST certificate",
        "tender IREPS/2026/041",
        "Fri, 20 Nov",
      ],
    });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${CONNECTION.phoneNumberId}/messages`
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      messaging_product: "whatsapp",
      to: TO_FIELD,
      type: "template",
      template: {
        name: "document_request",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "the GST certificate" },
              { type: "text", text: "tender IREPS/2026/041" },
              { type: "text", text: "Fri, 20 Nov" },
            ],
          },
        ],
      },
    });
  });

  it("sends the hi variant under the same name when asked", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));
    const { gates } = makeGates();
    const client = makeClient(gates);

    await client.sendTemplateMessage({
      to: STORED_PHONE,
      templateName: "task_reminder",
      language: "hi",
      bodyParams: ["Priya", "GST certificate ko 5 PM tak bhejein"],
    });

    const [, init] = fetchMock.mock.calls[0];
    const payload = JSON.parse(init.body);
    expect(payload.template.name).toBe("task_reminder");
    expect(payload.template.language).toEqual({ code: "hi" });
  });

  it("refuses a parameter-count mismatch before any HTTP call (the 132000 class)", async () => {
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTemplateMessage({
      to: STORED_PHONE,
      templateName: "document_request",
      language: "en",
      bodyParams: ["the GST certificate"],
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error).toEqual({
      kind: "template_param_mismatch",
      templateName: "document_request",
      expected: 3,
      got: 1,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("WhatsAppGraphClient — the send boundary gates (#427/#430)", () => {
  it("refuses when the workspace flag is OFF, before any other gate or fetch", async () => {
    const { gates, isStopListed, currentCount } = makeGates({
      featureEnabled: false,
    });
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error).toEqual({ kind: "feature_disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isStopListed).not.toHaveBeenCalled();
    expect(currentCount).not.toHaveBeenCalled();
  });

  it("refuses STOP-listed numbers inside the boundary, consulting the bare stored form", async () => {
    const { gates, isStopListed, currentCount } = makeGates({
      stopListed: true,
    });
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error).toEqual({ kind: "stop_listed", phone: STORED_PHONE });
    expect(isStopListed).toHaveBeenCalledWith(STORED_PHONE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentCount).not.toHaveBeenCalled();
  });

  it("refuses when the workspace monthly send cap is exhausted", async () => {
    const { gates } = makeGates({ currentCount: 1_000, limit: 1_000 });
    const client = makeClient(gates);

    const result = await client.sendTemplateMessage({
      to: STORED_PHONE,
      templateName: "task_assigned",
      language: "en",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error).toEqual({
      kind: "monthly_cap_exhausted",
      limit: 1_000,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an unparseable phone number before any gate IO or fetch", async () => {
    const { gates, isStopListed } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: "not-a-phone",
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error).toEqual({
      kind: "invalid_phone_number",
      input: "not-a-phone",
    });
    expect(isStopListed).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("increments the monthly counter on an accepted send", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));
    const { gates, recordAcceptedSend } = makeGates({ currentCount: 999 });
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isOk()).toBe(true);
    expect(recordAcceptedSend).toHaveBeenCalledTimes(1);
  });

  it("does not increment the monthly counter when Meta rejects the send", async () => {
    fetchMock.mockResolvedValueOnce(
      errorFetch(graphError(131026, "Unable to deliver message"))
    );
    const { gates, recordAcceptedSend } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    expect(recordAcceptedSend).not.toHaveBeenCalled();
  });
});

describe("WhatsAppGraphClient — Meta error codes surface typed (#457)", () => {
  async function sendTextAndGetError(): Promise<{
    kind: string;
    code: number | null;
  }> {
    const { gates } = makeGates();
    const client = makeClient(gates);
    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });
    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      throw new Error("expected an error result");
    }
    if (result.error.kind !== "graph_api_error") {
      return { kind: result.error.kind, code: null };
    }
    return {
      kind: result.error.graphError.kind,
      code: result.error.graphError.code,
    };
  }

  it("maps 131047 (24h window expired) to window_expired", async () => {
    fetchMock.mockResolvedValueOnce(
      errorFetch(
        graphError(
          131047,
          "More than 24 hours have passed since the recipient last replied"
        )
      )
    );
    expect(await sendTextAndGetError()).toEqual({
      kind: "window_expired",
      code: 131047,
    });
  });

  it("maps 131026 (not on WhatsApp) to recipient_not_on_whatsapp", async () => {
    fetchMock.mockResolvedValueOnce(
      errorFetch(graphError(131026, "Unable to deliver message"))
    );
    expect(await sendTextAndGetError()).toEqual({
      kind: "recipient_not_on_whatsapp",
      code: 131026,
    });
  });

  it("maps 132000 (template variable mismatch) to template_param_mismatch", async () => {
    fetchMock.mockResolvedValueOnce(
      errorFetch(
        graphError(
          132000,
          "Number of parameters in the template does not match"
        )
      )
    );
    expect(await sendTextAndGetError()).toEqual({
      kind: "template_param_mismatch",
      code: 132000,
    });
  });

  it.each([
    130429, 131056, 80007, 4,
  ])("maps rate-class code %i to rate_limited", async (code) => {
    fetchMock.mockResolvedValueOnce(errorFetch(graphError(code)));
    expect(await sendTextAndGetError()).toEqual({
      kind: "rate_limited",
      code,
    });
  });

  it("maps other 132xxx template errors to template_issue", async () => {
    fetchMock.mockResolvedValueOnce(
      errorFetch(graphError(132001, "Template does not exist in the language"))
    );
    expect(await sendTextAndGetError()).toEqual({
      kind: "template_issue",
      code: 132001,
    });
  });

  it("keeps the code, message and fbtrace_id of unmapped graph errors", async () => {
    fetchMock.mockResolvedValueOnce(errorFetch(graphError(131048)));
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    if (result.error.kind !== "graph_api_error") {
      throw new Error("expected a graph_api_error");
    }
    expect(result.error.graphError).toEqual({
      kind: "unknown_graph_error",
      code: 131048,
      subcode: 2494065,
      message: "mock graph error 131048",
      httpStatus: 400,
      fbtraceId: "AbCdEf131048",
    });
  });

  it("preserves error_subcode so the subcode-keyed classes stay distinguishable (F2 ratio 2388293 / F8 deletion lock 2388025)", () => {
    const f2Ratio = classifyWhatsAppGraphHttpError(400, {
      error: {
        message: "(#132001) Invalid parameter",
        type: "OAuthException",
        code: 132001,
        error_subcode: 2388293,
        fbtrace_id: "AbCdEf2388293",
      },
    });
    expect(f2Ratio.kind).toBe("template_issue");
    expect(f2Ratio.code).toBe(132001);
    expect(f2Ratio.subcode).toBe(2388293);

    const f8DeletionLock = classifyWhatsAppGraphHttpError(400, {
      error: {
        message: "(#132001) Template name already exists",
        type: "OAuthException",
        code: 132001,
        error_subcode: 2388025,
        fbtrace_id: "AbCdEf2388025",
      },
    });
    expect(f8DeletionLock.kind).toBe("template_issue");
    expect(f8DeletionLock.subcode).toBe(2388025);

    const noSubcode = classifyWhatsAppGraphHttpError(400, {
      error: {
        message: "plain failure",
        type: "OAuthException",
        code: 131047,
        fbtrace_id: "AbCdEfnosub",
      },
    });
    expect(noSubcode.kind).toBe("window_expired");
    expect(noSubcode.subcode).toBeNull();
  });

  it("surfaces a network failure as a network_error without throwing", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ECONNRESET"));
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    if (result.error.kind !== "graph_api_error") {
      throw new Error("expected a graph_api_error");
    }
    expect(result.error.graphError.kind).toBe("network_error");
  });
});

describe("WhatsAppGraphClient — template catalog management", () => {
  it("POSTs a catalog definition to the WABA message_templates endpoint", async () => {
    fetchMock.mockResolvedValueOnce(
      okFetch({ id: "111", status: "PENDING", category: "UTILITY" })
    );
    const { gates } = makeGates();
    const client = makeClient(gates);

    const [definition] = STANDARD_TEMPLATE_CATALOG;

    const result = await client.createMessageTemplate(definition);

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value).toEqual({
      id: "111",
      name: definition.name,
      language: definition.language,
      status: "PENDING",
      category: "UTILITY",
      correctCategory: null,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${CONNECTION.wabaId}/message_templates`
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      name: definition.name,
      language: definition.language,
      category: "utility",
      components: [
        {
          // Creation component casing is UPPERCASE ("BODY") — the probe's
          // live-validated templates-create shape; sends stay lowercase.
          type: "BODY",
          text: definition.bodyText,
          example: { body_text: [definition.bodyExample] },
        },
      ],
    });
  });

  it("creates the full standard catalog (12 POSTs, one per name x language)", async () => {
    fetchMock.mockImplementation(async () =>
      okFetch({ id: "x", status: "PENDING", category: "UTILITY" })
    );
    const { gates } = makeGates();
    const client = makeClient(gates);

    const results = await client.createStandardTemplateCatalog();

    expect(results).toHaveLength(12);
    for (const result of results) {
      expect(result.isOk()).toBe(true);
    }
    expect(fetchMock).toHaveBeenCalledTimes(12);
    const createdKeys = fetchMock.mock.calls.map(
      ([, init]) =>
        `${JSON.parse(init.body).name}:${JSON.parse(init.body).language}`
    );
    expect(new Set(createdKeys)).toEqual(
      new Set(STANDARD_TEMPLATE_CATALOG.map((d) => `${d.name}:${d.language}`))
    );
  });

  it("continues the catalog creation past a failed entry, reporting it as Err", async () => {
    let call = 0;
    fetchMock.mockImplementation(async () => {
      call += 1;
      if (call === 2) {
        return errorFetch(graphError(2388019, "Template limit exceeded"));
      }
      return okFetch({ id: "x", status: "PENDING", category: "UTILITY" });
    });
    const { gates } = makeGates();
    const client = makeClient(gates);

    const results = await client.createStandardTemplateCatalog();

    expect(fetchMock).toHaveBeenCalledTimes(12);
    expect(results).toHaveLength(12);
    expect(results[1].isErr()).toBe(true);
    const okCount = results.filter((r) => r.isOk()).length;
    expect(okCount).toBe(11);
  });

  it("GETs the template list with the category-drift fields", async () => {
    fetchMock.mockResolvedValueOnce(
      okFetch({
        data: [
          {
            id: "111",
            name: "task_assigned",
            language: "en",
            status: "ACTIVE",
            category: "UTILITY",
          },
        ],
      })
    );
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.listMessageTemplates();

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value).toEqual([
      {
        id: "111",
        name: "task_assigned",
        language: "en",
        status: "ACTIVE",
        category: "UTILITY",
        correctCategory: null,
      },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${CONNECTION.wabaId}/message_templates?fields=id,name,language,status,category,correct_category&limit=50`
    );
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({
      Authorization: `Bearer ${CONNECTION.accessToken}`,
    });
  });

  it("follows the paging cursor so off-page templates are listed (the drift detector must see every page)", async () => {
    // Page 1: two catalog instances + a paging cursor; page 2: the rest.
    // Graph pages message_templates (default ~25) — a single-page read
    // silently misses entries, and drift for an off-page entry is never
    // computed (the exact ~7.5x repricing this function exists to catch).
    fetchMock
      .mockResolvedValueOnce(
        okFetch({
          data: [
            {
              id: "111",
              name: "task_assigned",
              language: "en",
              status: "ACTIVE",
              category: "UTILITY",
            },
            {
              id: "222",
              name: "task_due_soon",
              language: "en",
              status: "ACTIVE",
              category: "UTILITY",
            },
          ],
          paging: {
            cursors: {
              after: "MAZDZDZD-page2-cursor",
              before: "MAZDZDZD-page1-cursor",
            },
            next: "https://graph.facebook.com/v23.0/…/message_templates?after=MAZDZDZD-page2-cursor",
          },
        })
      )
      .mockResolvedValueOnce(
        okFetch({
          data: [
            {
              id: "333",
              name: "task_reminder",
              language: "en",
              status: "ACTIVE",
              category: "UTILITY",
            },
          ],
        })
      );
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.listMessageTemplates();

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstUrl = fetchMock.mock.calls[0][0] as string;
    expect(firstUrl).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${CONNECTION.wabaId}/message_templates?fields=id,name,language,status,category,correct_category&limit=50`
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      `${firstUrl}&after=MAZDZDZD-page2-cursor`
    );
    expect(result.value.map((template) => template.id)).toEqual([
      "111",
      "222",
      "333",
    ]);
  });

  it("surfaces category drift for a catalog entry living on the second page", async () => {
    fetchMock
      .mockResolvedValueOnce(
        okFetch({
          data: [
            {
              id: "111",
              name: "task_assigned",
              language: "en",
              status: "ACTIVE",
              category: "UTILITY",
            },
          ],
          paging: {
            cursors: { after: "CUR-2" },
            next: "https://graph.facebook.com/v23.0/…",
          },
        })
      )
      .mockResolvedValueOnce(
        okFetch({
          data: [
            {
              id: "999",
              name: "document_request",
              language: "en",
              status: "ACTIVE",
              category: "UTILITY",
              correct_category: "MARKETING",
            },
          ],
        })
      );
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.getStandardCatalogDrift();

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const drifted = result.value.find(
      (drift) => drift.name === "document_request"
    );
    expect(drifted?.drifted).toBe(true);
  });

  it("reports category drift: declared utility vs Meta's corrected category", async () => {
    fetchMock.mockResolvedValueOnce(
      okFetch({
        data: [
          {
            id: "111",
            name: "task_assigned",
            language: "en",
            status: "ACTIVE",
            category: "UTILITY",
          },
          {
            id: "222",
            name: "task_due_soon",
            language: "en",
            status: "ACTIVE",
            category: "UTILITY",
            correct_category: "MARKETING",
          },
          {
            id: "333",
            name: "document_request",
            language: "en_US",
            status: "REJECTED",
            category: "MARKETING",
          },
        ],
      })
    );
    const { gates } = makeGates();
    const client = makeClient(gates);

    const result = await client.getStandardCatalogDrift();

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value).toEqual([
      {
        name: "task_assigned",
        language: "en",
        remoteId: "111",
        remoteStatus: "ACTIVE",
        declaredCategory: "utility",
        metaCategory: "UTILITY",
        correctedCategory: null,
        drifted: false,
      },
      {
        name: "task_due_soon",
        language: "en",
        remoteId: "222",
        remoteStatus: "ACTIVE",
        declaredCategory: "utility",
        metaCategory: "UTILITY",
        correctedCategory: "MARKETING",
        drifted: true,
      },
      {
        name: "document_request",
        language: "en",
        remoteId: "333",
        remoteStatus: "REJECTED",
        declaredCategory: "utility",
        metaCategory: "MARKETING",
        correctedCategory: null,
        drifted: true,
      },
    ]);
  });
});

describe("isWhatsAppIntegrationEnabled — workspace flag (default OFF)", () => {
  it("is OFF for a workspace without the flag", () => {
    expect(isWhatsAppIntegrationEnabled([])).toBe(false);
  });

  it("is OFF when only unrelated flags are set", () => {
    expect(isWhatsAppIntegrationEnabled(["audit_logs", "plan_mode"])).toBe(
      false
    );
  });

  it("is ON only when the whatsapp flag is whitelisted", () => {
    expect(
      isWhatsAppIntegrationEnabled([WHATSAPP_INTEGRATION_FEATURE_FLAG])
    ).toBe(true);
  });
});

describe("WhatsAppGraphClient — request timeout (pr-review gap 1)", () => {
  it("classifies an aborted Graph call as network_error", async () => {
    // A fetch that rejects the way AbortSignal.timeout does on expiry. The
    // catch path must normalize the AbortError into network_error — a hung
    // request can never silently stall the caller.
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(
            () =>
              reject(
                new DOMException("The operation was aborted", "AbortError")
              ),
            10
          );
        }) as Promise<Response>
    );

    const client = makeClient(makeGates().gates);
    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr() && result.error.kind === "graph_api_error") {
      expect(result.error.graphError.kind).toBe("network_error");
    } else {
      throw new Error("expected a graph_api_error carrying network_error");
    }
  });

  it("attaches an AbortSignal timeout to every Graph request", async () => {
    fetchMock.mockResolvedValueOnce(okFetch(SEND_SUCCESS_BODY));

    const client = makeClient(makeGates().gates);
    const result = await client.sendTextMessage({
      to: STORED_PHONE,
      body: "hello",
    });
    expect(result.isOk()).toBe(true);

    const [, init] = fetchMock.mock.calls[0] as [
      string,
      { signal?: AbortSignal },
    ];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal?.aborted).toBe(false);
  });
});

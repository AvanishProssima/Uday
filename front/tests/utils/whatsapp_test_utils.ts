import { isString } from "@app/types/shared/utils/general";
import { type Mock, vi } from "vitest";

/**
 * Test helpers shared by the WhatsApp suites (ticket #461): a stub for the
 * one HTTP edge the send path has — Meta's Graph API — plus guards to read
 * the requests it received without casts.
 */

/** One request the stubbed Graph edge received. */
export interface CapturedGraphRequest {
  url: string;
  body: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Stub the global `fetch` the WhatsApp client calls. Every request is
 * recorded for request-shape assertions; Meta answers with the given body
 * (an accepted send by default).
 */
export function stubWhatsAppGraphFetch(
  metaAnswer: unknown = { messages: [{ id: "wamid_test" }] }
): { requests: CapturedGraphRequest[]; fetchMock: Mock } {
  const requests: CapturedGraphRequest[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    requests.push({
      url,
      body: isString(init.body) ? JSON.parse(init.body) : null,
    });
    return Response.json(metaAnswer);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { requests, fetchMock };
}

/**
 * Stub the global `fetch` the WhatsApp client calls with a SEQUENCE of
 * answers, consumed in order (ticket #462: the media path resolves a URL,
 * downloads, and may re-resolve on expiry — each call needs its own
 * answer). Requests are recorded like {@link stubWhatsAppGraphFetch}.
 */
export function stubWhatsAppGraphFetchSequence(
  answers: readonly {
    body: unknown;
    status?: number;
  }[]
): { requests: CapturedGraphRequest[]; fetchMock: Mock } {
  const requests: CapturedGraphRequest[] = [];
  let next = 0;
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    requests.push({
      url,
      body: isString(init.body) ? safeParseJson(init.body) : null,
    });
    const answer = answers[next];
    next += 1;
    if (!answer) {
      throw new Error(
        `stubWhatsAppGraphFetchSequence: unexpected request #${next} to ${url}`
      );
    }
    return Response.json(answer.body, { status: answer.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { requests, fetchMock };
}

function safeParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * The body parameters of the n-th template send the stubbed edge received
 * (in order).
 */
export function sentTemplateParams(
  requests: CapturedGraphRequest[],
  index = 0
): string[] {
  const body = requests[index]?.body;
  if (
    !isPlainObject(body) ||
    !isPlainObject(body.template) ||
    !Array.isArray(body.template.components)
  ) {
    throw new Error(`request ${index} is not a template send`);
  }
  return body.template.components.flatMap((component) => {
    if (!isPlainObject(component) || !Array.isArray(component.parameters)) {
      return [];
    }
    return component.parameters.flatMap((parameter) =>
      isPlainObject(parameter) && isString(parameter.text)
        ? [parameter.text]
        : []
    );
  });
}

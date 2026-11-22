import { describe, expect, it, vi } from "vitest";
import {
  drainPendingWhatsAppEvents,
  type PendingWhatsAppEvent,
  type WhatsAppEventDurableStore,
} from "./durable_sink";
import type { WhatsAppNormalizedEvent } from "./events";
import type { WhatsAppEventForwarderConfig } from "./forwarder";

/**
 * The durable sink's drain logic (ticket #460), DB-free: an in-memory store
 * + a stubbed fetch assert the forward contract (URL, bearer auth, batch
 * body), the claim/mark lifecycle, and the failure taxonomy (gaps 4/5/7 of
 * the pr-review): infra failures (network/5xx) release the claim WITHOUT
 * burning an attempt (a front outage must never permanently skip rows), a
 * 4xx batch rejection isolates per-event (one poison row must not cap out
 * its batch-mates), and attempts are counted only against 4xx rejects. The
 * Meta webhook itself must never talk to front — only this drain does.
 */

function statusEvent(eventId: string): WhatsAppNormalizedEvent {
  return {
    kind: "status",
    eventId,
    phoneNumberId: "109876543210987",
    wamid: "wamid_out_1",
    waId: "919876543210",
    status: "delivered",
    timestamp: "1749416400",
  };
}

function makeMemoryStore(
  pendingEventIds: string[]
): WhatsAppEventDurableStore & {
  recorded: string[];
  swept: number[];
  attemptsById: Map<number, number>;
  errorById: Map<number, string>;
  attemptsOf(id: number): number;
} {
  const rows = pendingEventIds.map((eventId, index) => ({
    id: index + 1,
    event: statusEvent(eventId),
    claimed: false,
    forwarded: false,
    attempts: 0,
    lastError: null as string | null,
  }));
  const attemptsById = new Map<number, number>();
  const errorById = new Map<number, string>();
  return {
    recorded: [],
    swept: [],
    attemptsById,
    errorById,
    async record(event) {
      this.recorded.push(event.eventId);
    },
    async claimPending(limit) {
      const claimed: PendingWhatsAppEvent[] = [];
      for (const row of rows) {
        if (claimed.length >= limit) {
          break;
        }
        if (!row.claimed && !row.forwarded) {
          row.claimed = true;
          claimed.push({ id: row.id, event: row.event });
        }
      }
      return claimed;
    },
    async markForwarded(ids) {
      for (const row of rows) {
        if (ids.includes(row.id)) {
          row.forwarded = true;
        }
      }
    },
    async recordForwardError(ids, error, opts) {
      for (const row of rows) {
        if (ids.includes(row.id)) {
          row.claimed = false;
          if (opts?.countAttempt) {
            row.attempts += 1;
          }
          row.lastError = error;
          attemptsById.set(row.id, row.attempts);
          errorById.set(row.id, error);
        }
      }
    },
    async sweepForwarded(olderThanDays) {
      this.swept.push(olderThanDays);
      return 0;
    },
    attemptsOf(id: number): number {
      return attemptsById.get(id) ?? 0;
    },
  };
}

const CONFIG: WhatsAppEventForwarderConfig = {
  frontApiUrl: "https://front.test",
  secret: "shared-secret",
};

describe("drainPendingWhatsAppEvents", () => {
  it("claims pending rows and POSTs them to front with the bearer contract", async () => {
    const store = makeMemoryStore(["wamid_out_1:delivered:t1"]);
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));

    const forwarded = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: fetchMock },
    });

    expect(forwarded).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as
      | [
          string,
          { method: string; headers: Record<string, string>; body: string },
        ]
      | undefined;
    if (!call) {
      throw new Error("fetch was not called");
    }
    const [url, init] = call;
    expect(url).toBe("https://front.test/api/whatsapp/events");
    expect(init.method).toBe("POST");
    expect(init.headers["Authorization"]).toBe("Bearer shared-secret");
    const body = JSON.parse(init.body) as { events: unknown[] };
    expect(body.events).toHaveLength(1);
    const firstEvent = body.events[0] as { eventId: string };
    expect(firstEvent.eventId).toBe("wamid_out_1:delivered:t1");
  });

  it("marks claimed rows forwarded on success", async () => {
    const store = makeMemoryStore(["wamid_out_1:delivered:t1"]);
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));

    await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: fetchMock },
    });
    const second = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: fetchMock },
    });

    // The row was consumed — the second drain finds nothing new.
    expect(second).toBe(0);
  });

  it("releases the claim on an infra failure WITHOUT counting an attempt — the row stays retryable forever", async () => {
    const store = makeMemoryStore(["wamid_out_1:delivered:t1"]);
    const failing = vi.fn(async () => new Response("boom", { status: 503 }));

    const first = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: failing },
    });
    expect(first).toBe(0);
    expect(store.attemptsOf(1)).toBe(0); // infra: no attempt burned

    // Retry with a healthy front: the same row forwards (it did not cap out).
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    const second = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: fetchMock },
    });
    expect(second).toBe(1);
  });

  it("a network failure also releases the claim without an attempt", async () => {
    const store = makeMemoryStore(["wamid_out_1:delivered:t1"]);
    const failing = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });

    const forwarded = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: failing },
    });

    expect(forwarded).toBe(0);
    expect(store.attemptsOf(1)).toBe(0);
  });

  it("a 4xx batch rejection isolates per event: the good one forwards, only the poison row burns attempts", async () => {
    const store = makeMemoryStore([
      "wamid_good:t1",
      "wamid_poison:t1",
      "wamid_good2:t1",
    ]);
    // First call (the batch) is rejected 400; the per-event retries then
    // succeed for rows 1 and 3 and 400 for the poison row 2.
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        async () => new Response("bad event", { status: 400 })
      )
      .mockImplementationOnce(async () => new Response(null, { status: 200 })) // row 1
      .mockImplementationOnce(async () => new Response("bad", { status: 400 })) // row 2
      .mockImplementationOnce(async () => new Response(null, { status: 200 })); // row 3

    const forwarded = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: fetchMock },
    });

    expect(forwarded).toBe(0); // the batch-level count; isolation ran
    expect(fetchMock).toHaveBeenCalledTimes(4); // 1 batch + 3 isolated
    expect(store.attemptsOf(1)).toBe(0);
    expect(store.attemptsOf(2)).toBe(1); // the poison row alone
    expect(store.attemptsOf(3)).toBe(0);
    const error = store.errorById.get(2) ?? "";
    expect(error).toMatch(/400/);
  });

  it("sweeps forwarded rows past retention on every drain", async () => {
    const store = makeMemoryStore([]);
    await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: vi.fn() },
    });
    expect(store.swept).toHaveLength(1);
    expect(store.swept[0]).toBe(8);
  });
});

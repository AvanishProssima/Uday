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
 * body), the claim/mark lifecycle, and the failure path (rows stay pending
 * for retry). The Meta webhook itself must never talk to front — only this
 * drain does.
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
): WhatsAppEventDurableStore & { recorded: string[]; swept: number[] } {
  const rows = pendingEventIds.map((eventId, index) => ({
    id: index + 1,
    event: statusEvent(eventId),
    claimed: false,
    forwarded: false,
    attempts: 0,
  }));
  return {
    recorded: [],
    swept: [],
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
    async recordForwardError(ids) {
      for (const row of rows) {
        if (ids.includes(row.id)) {
          row.claimed = false;
          row.attempts += 1;
        }
      }
    },
    async sweepForwarded(olderThanDays) {
      this.swept.push(olderThanDays);
      return 0;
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

  it("releases the claim on a forward failure — the row stays pending", async () => {
    const store = makeMemoryStore(["wamid_out_1:delivered:t1"]);
    const failing = vi.fn(async () => new Response("boom", { status: 500 }));

    const first = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: failing },
    });
    expect(first).toBe(0);

    // Retry with a healthy front: the same row forwards.
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    const second = await drainPendingWhatsAppEvents({
      store,
      forwarderConfig: { ...CONFIG, fetchImpl: fetchMock },
    });
    expect(second).toBe(1);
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

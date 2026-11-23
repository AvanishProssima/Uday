import { Authenticator } from "@app/lib/auth";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { deliverWhatsAppNotificationRowActivity } from "@app/temporal/whatsapp/activities";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { stubWhatsAppGraphFetch } from "@app/tests/utils/whatsapp_test_utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// The release path's quiet-hours hold is exercised in due_sweep.db.test.ts.
// Here daytime is pinned, so the delivery-activity test reaches the send
// whatever the wall clock says.
vi.mock("@app/lib/whatsapp/whatsapp_time", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/lib/whatsapp/whatsapp_time")>();
  return { ...actual, isWithinWhatsAppQuietHours: () => false };
});

/**
 * The notification queue (ticket #461): the Reminder record + the
 * hold-and-release mechanism. Dedupe keys fire once; the atomic claim is
 * race-safe; quiet-shifted releaseAt gates the claim; a claim that dies with
 * its process is reclaimed instead of stranding the row.
 */

async function makeWorkspaceAuth(): Promise<Authenticator> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  const admin = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  return Authenticator.fromUserIdAndWorkspaceId(admin.sId, workspace.sId);
}

describe("enqueue (dedupe + quiet-shifted releaseAt)", () => {
  it("inserts a queued row carrying the payload and releaseAt", async () => {
    const auth = await makeWorkspaceAuth();
    const releaseAt = new Date("2026-11-23T04:30:00.000Z"); // 10:00 IST
    const res = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "reminder-abc",
      releaseAt,
      payload: { userId: "u1", message: "send the GST certificate" },
    });
    expect(res.isOk()).toBe(true);
    if (!res.isOk()) {
      return;
    }
    expect(res.value.created).toBe(true);
    expect(res.value.notification.status).toBe("queued");
    expect(res.value.notification.releaseAt.getTime()).toBe(
      releaseAt.getTime()
    );
    expect(res.value.notification.payloadString("message")).toBe(
      "send the GST certificate"
    );
  });

  it("a second enqueue with the same dedupe key returns the EXISTING row (created: false)", async () => {
    const auth = await makeWorkspaceAuth();
    const first = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "due_sweep_24h",
      dedupeKey: "task-24h-9-2026-11-24T09:00:00.000Z",
      releaseAt: new Date("2026-11-23T10:00:00.000Z"),
      payload: { userId: "u1" },
    });
    expect(first.isOk() && first.value.created).toBe(true);

    const second = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "due_sweep_24h",
      dedupeKey: "task-24h-9-2026-11-24T09:00:00.000Z",
      releaseAt: new Date("2026-11-23T11:00:00.000Z"),
      payload: { userId: "u1" },
    });
    expect(second.isOk()).toBe(true);
    if (!second.isOk()) {
      return;
    }
    expect(second.value.created).toBe(false);
    // The ORIGINAL releaseAt wins — a re-scan never moves the fire time.
    expect(second.value.notification.releaseAt.getTime()).toBe(
      new Date("2026-11-23T10:00:00.000Z").getTime()
    );

    const sameKeyOtherWorkspace = await makeWorkspaceAuth();
    const other = await WhatsAppNotificationResource.enqueue(
      sameKeyOtherWorkspace,
      {
        kind: "due_sweep_24h",
        dedupeKey: "task-24h-9-2026-11-24T09:00:00.000Z",
        releaseAt: new Date("2026-11-23T10:00:00.000Z"),
        payload: {},
      }
    );
    expect(other.isOk() && other.value.created).toBe(true);
  });
});

describe("claimDue (atomic, due-only, earliest first)", () => {
  it("claims only rows with releaseAt <= now, flips them to sending, earliest first", async () => {
    const auth = await makeWorkspaceAuth();
    const now = new Date("2026-11-23T10:00:00.000Z");
    await WhatsAppNotificationResource.enqueue(auth, {
      kind: "due_sweep_24h",
      dedupeKey: "k-late",
      releaseAt: new Date("2026-11-23T09:00:00.000Z"),
      payload: {},
    });
    await WhatsAppNotificationResource.enqueue(auth, {
      kind: "due_sweep_at_due",
      dedupeKey: "k-earlier",
      releaseAt: new Date("2026-11-23T08:00:00.000Z"),
      payload: {},
    });
    await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-future",
      releaseAt: new Date("2026-11-23T23:00:00.000Z"),
      payload: {},
    });

    const claimed = await WhatsAppNotificationResource.claimDue({
      now,
      limit: 10,
    });
    expect(claimed.map((row) => row.dedupeKey)).toEqual([
      "k-earlier",
      "k-late",
    ]);
    for (const row of claimed) {
      expect(row.status).toBe("sending");
    }

    // A second claim sees neither row (already sending) nor the future one.
    const again = await WhatsAppNotificationResource.claimDue({
      now,
      limit: 10,
    });
    expect(again).toHaveLength(0);
  });

  it("never delivers the same row twice across concurrent claimants", async () => {
    const auth = await makeWorkspaceAuth();
    const now = new Date("2026-11-23T10:00:00.000Z");
    await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-race",
      releaseAt: new Date("2026-11-23T09:30:00.000Z"),
      payload: {},
    });

    const [a, b] = await Promise.all([
      WhatsAppNotificationResource.claimDue({ now, limit: 10 }),
      WhatsAppNotificationResource.claimDue({ now, limit: 10 }),
    ]);
    // Exactly ONE of the two claimants got the row.
    expect(a.length + b.length).toBe(1);
  });

  it("does not claim terminal rows (sent / skipped / failed)", async () => {
    const auth = await makeWorkspaceAuth();
    const now = new Date("2026-11-23T10:00:00.000Z");
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-done",
      releaseAt: new Date("2026-11-23T09:00:00.000Z"),
      payload: {},
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error("expected the enqueued row");
    }
    await row.markSkipped("consent_revoked");

    const claimed = await WhatsAppNotificationResource.claimDue({
      now,
      limit: 10,
    });
    expect(claimed).toHaveLength(0);
  });

  // A process that dies between the claim and the terminal update leaves the
  // row `sending`. Nothing else may ever pick it up — unless the claim can
  // go stale and be reclaimed.
  it("reclaims a `sending` row whose claim went stale (a crash between claim and terminal update)", async () => {
    const auth = await makeWorkspaceAuth();
    const now = new Date();
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-stale",
      releaseAt: new Date(now.getTime() - 60_000),
      payload: {},
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error("expected the enqueued row");
    }

    // The first claim flips it to sending — then the process dies.
    expect(
      await WhatsAppNotificationResource.claimDue({ now, limit: 10 })
    ).toHaveLength(1);

    // A fresh claim is left alone: its deliverer is still working on it.
    expect(
      await WhatsAppNotificationResource.claimDue({ now, limit: 10 })
    ).toHaveLength(0);

    // Once the claim is older than the stale cutoff it is reclaimed.
    const reclaimed = await WhatsAppNotificationResource.claimDue({
      now,
      limit: 10,
      staleBefore: new Date(now.getTime() + 60_000),
    });
    expect(reclaimed.map((claimed) => claimed.dedupeKey)).toEqual(["k-stale"]);
    expect(
      (await WhatsAppNotificationResource.fetchByNotificationModelId(row.id))
        ?.status
    ).toBe("sending");
  });
});

describe("claimByModelId (the per-reminder workflow's claim)", () => {
  it("claims a queued row exactly once", async () => {
    const auth = await makeWorkspaceAuth();
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-single",
      releaseAt: new Date("2026-11-23T09:00:00.000Z"),
      payload: {},
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error("expected the enqueued row");
    }

    const claimed = await WhatsAppNotificationResource.claimByModelId(row.id);
    expect(claimed?.id).toBe(row.id);
    expect(claimed?.status).toBe("sending");

    // A second claimant gets nothing.
    expect(
      await WhatsAppNotificationResource.claimByModelId(row.id)
    ).toBeNull();
  });

  it("returns null for a row that is no longer queued, and for an unknown id", async () => {
    const auth = await makeWorkspaceAuth();
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-terminal",
      releaseAt: new Date("2026-11-23T09:00:00.000Z"),
      payload: {},
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error("expected the enqueued row");
    }
    await row.markSent("wamid_terminal");

    expect(
      await WhatsAppNotificationResource.claimByModelId(row.id)
    ).toBeNull();
    expect(
      await WhatsAppNotificationResource.claimByModelId(987_654_321)
    ).toBeNull();
  });
});

describe("deliverWhatsAppNotificationRowActivity (the reminder workflow's delivery)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("claims the row, runs delivery and leaves the row terminal — never stuck in sending", async () => {
    const auth = await makeWorkspaceAuth();
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-activity",
      releaseAt: new Date(Date.now() - 60_000),
      payload: {
        userIdModelId: 1,
        templateName: "task_reminder",
        bodyParams: ["Priya", "send the GST certificate"],
      },
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error("expected the enqueued row");
    }

    await deliverWhatsAppNotificationRowActivity({
      notificationModelId: row.id,
    });

    const after = await WhatsAppNotificationResource.fetchByNotificationModelId(
      row.id
    );
    // (Daytime is pinned above, so the quiet-hours hold does not apply.)
    // This bare workspace has no WhatsApp flag: delivery is skipped with
    // that reason and the row is terminal.
    expect(after?.status).toBe("skipped");
    expect(after?.skipReason).toBe("feature_disabled");
  });

  it("stands down when the row is not claimable (terminal, or unknown)", async () => {
    const auth = await makeWorkspaceAuth();
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-standdown",
      releaseAt: new Date(Date.now() - 60_000),
      payload: {
        userIdModelId: 1,
        templateName: "task_reminder",
        bodyParams: ["Priya", "send the GST certificate"],
      },
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error("expected the enqueued row");
    }
    await row.markSkipped("consent_revoked");

    const { fetchMock } = stubWhatsAppGraphFetch();

    // A terminal row and an unknown id are both a quiet stand-down.
    await deliverWhatsAppNotificationRowActivity({
      notificationModelId: row.id,
    });
    await deliverWhatsAppNotificationRowActivity({
      notificationModelId: 987_654_321,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    const after = await WhatsAppNotificationResource.fetchByNotificationModelId(
      row.id
    );
    expect(after?.status).toBe("skipped");
    expect(after?.skipReason).toBe("consent_revoked");
  });
});

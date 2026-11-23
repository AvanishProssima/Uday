import { Authenticator } from "@app/lib/auth";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { describe, expect, it } from "vitest";

/**
 * The notification queue (ticket #461): the Reminder record + the
 * hold-and-release mechanism. Dedupe keys fire once; the atomic claim is
 * race-safe; quiet-shifted releaseAt gates the claim.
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
    await row!.markSkipped("consent_revoked");

    const claimed = await WhatsAppNotificationResource.claimDue({
      now,
      limit: 10,
    });
    expect(claimed).toHaveLength(0);
  });
});

describe("row terminal transitions", () => {
  it("markSent records the wamid; markSkipped records the reason", async () => {
    const auth = await makeWorkspaceAuth();
    const enq = await WhatsAppNotificationResource.enqueue(auth, {
      kind: "reminder",
      dedupeKey: "k-term",
      releaseAt: new Date("2026-11-23T09:00:00.000Z"),
      payload: {},
    });
    const row = enq.isOk() ? enq.value.notification : null;
    expect(row).not.toBeNull();

    await row!.markSent("wamid_sent_1");
    let fetched = await WhatsAppNotificationResource.fetchByNotificationModelId(
      row!.id
    );
    expect(fetched?.status).toBe("sent");
    expect(fetched?.sentWamid).toBe("wamid_sent_1");

    await fetched!.markSkipped("muted_by_user");
    fetched = await WhatsAppNotificationResource.fetchByNotificationModelId(
      row!.id
    );
    expect(fetched?.status).toBe("skipped");
    expect(fetched?.skipReason).toBe("muted_by_user");
  });
});

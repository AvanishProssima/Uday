import { Authenticator } from "@app/lib/auth";
import type { ProjectTaskModel as ProjectTaskModelType } from "@app/lib/resources/storage/models/project_task";
import { ProjectTaskModel } from "@app/lib/resources/storage/models/project_task";
import { WhatsAppNotificationModel } from "@app/lib/resources/storage/models/whatsapp_notification";
import { WhatsAppPhoneBindingModel } from "@app/lib/resources/storage/models/whatsapp_phone_binding";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import {
  deliverWhatsAppNotificationRow,
  digestReleaseAt,
  releaseDueWhatsAppNotifications,
  sweepWhatsAppDueDates,
} from "@app/lib/whatsapp/due_sweep";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { SpaceFactory } from "@app/tests/utils/SpaceFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { CreationAttributes } from "sequelize";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The OAuth token hop is mocked (core API unreachable in tests); the Graph
// HTTP edge is mocked per-test. The REAL gates (STOP list, ledger cap,
// targeting) run in every release.
vi.mock("@app/types/oauth/oauth_api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/types/oauth/oauth_api")>();
  void actual;
  const { Ok } = await import("@app/types/shared/result");
  class FakeOAuthAPI {
    async getAccessToken(_params: { connectionId: string }) {
      return new Ok({ access_token: "test-access-token" });
    }
  }
  return { OAuthAPI: FakeOAuthAPI };
});

// The quiet-hours predicate is mockable so the hold-and-release path can be
// exercised at any wall-clock time (the tests must not depend on when they
// run). Default behavior = the real predicate; each test that needs quiet
// hours overrides and restores.
vi.mock("@app/lib/whatsapp/whatsapp_time", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/lib/whatsapp/whatsapp_time")>();
  return {
    ...actual,
    isWithinWhatsAppQuietHours: vi.fn(actual.isWithinWhatsAppQuietHours),
    shiftForWhatsAppQuietHours: vi.fn(actual.shiftForWhatsAppQuietHours),
  };
});

import { isWithinWhatsAppQuietHours } from "@app/lib/whatsapp/whatsapp_time";

const HOUR_MS = 3_600_000;

async function makeReadyWorkspace() {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  const admin = await UserFactory.basic();
  const member = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  await MembershipFactory.associate(workspace, member, { role: "user" });
  const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );
  await FeatureFlagFactory.basic(adminAuth, "whatsapp_integration");
  await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_sweep",
    phoneNumberId: "pnid_sweep",
    displayPhoneNumber: null,
    verifiedName: null,
    oauthConnectionId: "con_sweep",
    catalogState: [],
  });
  const space = await SpaceFactory.project(workspace, admin.id);
  await addWhatsAppPhoneBinding(adminAuth, {
    userId: member.sId,
    phoneNumber: "919876543210",
    consentSource: "admin_attestation",
  });
  return { workspace, adminAuth, member, space };
}

async function createTask({
  workspace,
  space,
  member,
  text,
  dueAt,
  overrides = {},
}: {
  workspace: { id: number };
  space: { id: number };
  member: { id: number };
  text: string;
  dueAt: Date | null;
  overrides?: Partial<CreationAttributes<ProjectTaskModelType>>;
}): Promise<ProjectTaskModelType> {
  return ProjectTaskModel.create({
    workspaceId: workspace.id,
    spaceId: space.id,
    userId: member.id,
    createdByType: "user",
    createdByUserId: member.id,
    createdByAgentConfigurationId: null,
    markedAsDoneByType: null,
    markedAsDoneByUserId: null,
    markedAsDoneByAgentConfigurationId: null,
    category: "to_do",
    text,
    status: "todo",
    dueAt,
    actorRationale: null,
    agentInstructions: null,
    agentSuggestionStatus: null,
    agentSuggestionReviewedAt: null,
    agentSuggestionReviewedByUserId: null,
    doneAt: null,
    priority: null,
    deletedAt: null,
    ...overrides,
  } as CreationAttributes<ProjectTaskModelType>);
}

function istHourOf(date: Date): number {
  return Number.parseInt(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date),
    10
  );
}

describe("sweepWhatsAppDueDates (window scheduling + dedupe)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ messages: [{ id: "wamid_x" }] }))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(isWithinWhatsAppQuietHours).mockImplementation((date: Date) => {
      const hour = istHourOf(date);
      return hour >= 21 || hour < 8;
    });
  });

  it("schedules 24h-before + digest rows for a task due in 24h exactly, and never duplicates on a re-scan", async () => {
    const { workspace, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      workspace,
      space,
      member,
      text: "Prepare tender response",
      dueAt: new Date(now.getTime() + 24 * HOUR_MS),
    });

    const first = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(first.scannedWorkspaces).toBe(1);

    const dedupeKeys = first.scheduled.map((s) => s.dedupeKey);
    // 24h-before + digest (at-due is 24h away — outside its window).
    expect(dedupeKeys).toHaveLength(2);
    const key24h = dedupeKeys.find((k) => k.startsWith("task-24h-"));
    const keyDigest = dedupeKeys.find((k) => k.startsWith("digest-"));
    expect(key24h).toBeDefined();
    expect(keyDigest).toBeDefined();
    // The due instant is part of the key (re-dating re-arms; the same date
    // never double-fires).
    expect(key24h).toContain("task-24h-");

    const rows = await WhatsAppNotificationModel.findAll({
      where: { workspaceId: workspace.id },
    });
    expect(rows).toHaveLength(2);
    // Every scheduled releaseAt is already quiet-shifted (never inside
    // 21:00-08:00 IST).
    for (const row of rows) {
      const hour = istHourOf(row.releaseAt);
      expect(hour >= 21 || hour < 8).toBe(false);
    }

    // Re-scan: no duplicates (fire-once, created: false).
    const second = await sweepWhatsAppDueDates({
      now: new Date(now.getTime() + 60_000),
      workspaceModelIds: [workspace.id],
    });
    expect(second.scheduled.filter((s) => s.created)).toHaveLength(0);
    expect(
      await WhatsAppNotificationModel.count({
        where: { workspaceId: workspace.id },
      })
    ).toBe(2);
  });

  it("schedules an at-due row when the task's due moment is now", async () => {
    const { workspace, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      workspace,
      space,
      member,
      text: "File the paperwork",
      dueAt: new Date(now.getTime() + 5 * 60_000), // within the 15m early window
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    const atDue = result.scheduled.filter((s) => s.kind === "due_sweep_at_due");
    expect(atDue).toHaveLength(1);
    expect(atDue[0]?.dedupeKey).toContain("task-atdue-");
  });

  it("does not schedule for unassigned, done or undated tasks", async () => {
    const { workspace, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      workspace,
      space,
      member,
      text: "unassigned",
      dueAt: new Date(now.getTime() + 24 * HOUR_MS),
      overrides: { userId: null },
    });
    await createTask({
      workspace,
      space,
      member,
      text: "done task",
      dueAt: new Date(now.getTime() + 24 * HOUR_MS),
      overrides: { status: "done", doneAt: now },
    });
    await createTask({
      workspace,
      space,
      member,
      text: "no due date",
      dueAt: null,
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(result.scheduled).toHaveLength(0);
    expect(
      await WhatsAppNotificationModel.count({
        where: { workspaceId: workspace.id },
      })
    ).toBe(0);
  });

  it("skips workspaces without the flag and does not schedule for them", async () => {
    const workspace = await WorkspaceFactory.basic();
    await GroupFactory.defaults(workspace);
    const admin = await UserFactory.basic();
    const member = await UserFactory.basic();
    await MembershipFactory.associate(workspace, admin, { role: "admin" });
    await MembershipFactory.associate(workspace, member, { role: "user" });
    const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
      admin.sId,
      workspace.sId
    );
    // Connection WITHOUT the flag:
    await WhatsAppConnectionResource.makeNew(adminAuth, {
      wabaId: "waba_noflag",
      phoneNumberId: "pnid_noflag",
      displayPhoneNumber: null,
      verifiedName: null,
      oauthConnectionId: "con_noflag",
      catalogState: [],
    });

    const result = await sweepWhatsAppDueDates({
      workspaceModelIds: [workspace.id],
    });
    expect(result.scannedWorkspaces).toBe(0);
    expect(result.skippedWorkspaces).toEqual([
      { workspaceId: workspace.sId, reason: "feature_disabled" },
    ]);
  });

  it("surfaces the digest skip with a reason for an unmessagable assignee", async () => {
    const { workspace, member, space, adminAuth } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      workspace,
      space,
      member,
      text: "due soon but muted",
      dueAt: new Date(now.getTime() + 6 * HOUR_MS),
    });
    const binding = await WhatsAppPhoneBindingModel.findOne({
      where: { workspaceId: workspace.id },
    });
    await binding!.update({ whatsappEnabled: false });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(
      result.skippedWorkspaces.some(
        (s) =>
          s.workspaceId === `${workspace.sId}:${member.id}` &&
          s.reason === "digest:muted_by_user"
      )
    ).toBe(true);
    // The 24h-before row still schedules (its release re-checks targeting);
    // the digest does not.
    expect(
      result.scheduled.filter((s) => s.kind === "due_digest")
    ).toHaveLength(0);
    void adminAuth;
  });
});

describe("digest aggregation", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ messages: [{ id: "wamid_x" }] }))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("aggregates an assignee's due-soon tasks into ONE digest row", async () => {
    const { workspace, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      workspace,
      space,
      member,
      text: "Prepare tender response",
      dueAt: new Date(now.getTime() + 6 * HOUR_MS),
    });
    await createTask({
      workspace,
      space,
      member,
      text: "Collect GST certificate",
      dueAt: new Date(now.getTime() + 12 * HOUR_MS),
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    const digests = result.scheduled.filter((s) => s.kind === "due_digest");
    // ONE digest row for the assignee (not one per task).
    expect(digests).toHaveLength(1);

    const digestRow = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, kind: "due_digest" },
    });
    expect(digestRow).not.toBeNull();
    const payload = digestRow?.payload as {
      templateName: string;
      bodyParams: string[];
    };
    expect(payload.bodyParams[0]).toContain("Prepare tender response");
    expect(payload.bodyParams[0]).toContain("Collect GST certificate");
    expect(payload.templateName).toBe("task_digest");
    // One message, not scattered pings: exactly one due_digest row exists.
    expect(
      await WhatsAppNotificationModel.count({
        where: { workspaceId: workspace.id, kind: "due_digest" },
      })
    ).toBe(1);
  });

  it("digestReleaseAt returns today's 08:30 IST, or now once passed", () => {
    // 07:00 IST -> digest moment today 08:30 IST == 03:00 UTC.
    const early = digestReleaseAt(new Date("2026-11-23T01:30:00.000Z"));
    expect(early.toISOString()).toBe("2026-11-23T03:00:00.000Z");
    // 14:00 IST -> already past 08:30: digest goes out now.
    const late = digestReleaseAt(new Date("2026-11-23T08:30:00.000Z"));
    expect(late.toISOString()).toBe("2026-11-23T08:30:00.000Z");
  });
});

describe("releaseDueWhatsAppNotifications (hold-and-release + targeting at release)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ messages: [{ id: "wamid_rel" }] }))
    );
    // Deterministic daytime: the release path must not silently depend on
    // the wall clock (the quiet re-queue has its own test below).
    vi.mocked(isWithinWhatsAppQuietHours).mockReturnValue(false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(isWithinWhatsAppQuietHours).mockImplementation((date: Date) => {
      const hour = istHourOf(date);
      return hour >= 21 || hour < 8;
    });
  });

  it("delivers a due row through the send service and marks it sent", async () => {
    const { workspace, member, adminAuth } = await makeReadyWorkspace();
    await WhatsAppNotificationResource.enqueue(adminAuth, {
      kind: "reminder",
      dedupeKey: "reminder-rel-1",
      releaseAt: new Date(Date.now() - 60_000), // due
      payload: {
        userIdModelId: member.id,
        templateName: "task_reminder",
        bodyParams: ["Priya", "send the GST certificate by 5 PM"],
      },
    });

    const released = await releaseDueWhatsAppNotifications();
    expect(released).toHaveLength(1);
    expect(released[0]?.outcome.outcome).toBe("sent");

    const row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, dedupeKey: "reminder-rel-1" },
    });
    expect(row?.status).toBe("sent");
    expect(row?.sentWamid).toBe("wamid_rel");
  });

  it("skips with a recorded reason when consent was revoked between scheduling and release", async () => {
    const { workspace, member, adminAuth } = await makeReadyWorkspace();
    await WhatsAppNotificationResource.enqueue(adminAuth, {
      kind: "reminder",
      dedupeKey: "reminder-rel-2",
      releaseAt: new Date(Date.now() - 60_000),
      payload: {
        userIdModelId: member.id,
        templateName: "task_reminder",
        bodyParams: ["Priya", "send the GST certificate by 5 PM"],
      },
    });
    // Consent revoked AFTER scheduling.
    const binding = await WhatsAppPhoneBindingModel.findOne({
      where: { workspaceId: workspace.id },
    });
    await binding!.update({ consentState: "revoked", whatsappEnabled: false });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const released = await releaseDueWhatsAppNotifications();
    expect(released).toHaveLength(1);
    expect(released[0]?.outcome.outcome).toBe("skipped");
    if (released[0]?.outcome.outcome === "skipped") {
      expect(released[0].outcome.reason).toBe("consent_revoked");
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, dedupeKey: "reminder-rel-2" },
    });
    expect(row?.status).toBe("skipped");
    expect(row?.skipReason).toBe("consent_revoked");
  });

  it("re-queues a claimed row whose delivery lands inside quiet hours", async () => {
    vi.mocked(isWithinWhatsAppQuietHours).mockReturnValue(true);
    // The shift uses the same predicate — pin its release instant to a
    // fixed 08:00 IST so the assertion is deterministic.
    const { shiftForWhatsAppQuietHours } = await import(
      "@app/lib/whatsapp/whatsapp_time"
    );
    vi.mocked(shiftForWhatsAppQuietHours).mockReturnValue(
      new Date("2026-11-24T02:30:00.000Z") // 08:00 IST
    );
    const { workspace, member, adminAuth } = await makeReadyWorkspace();

    await WhatsAppNotificationResource.enqueue(adminAuth, {
      kind: "reminder",
      dedupeKey: "reminder-quiet",
      releaseAt: new Date(Date.now() - 60_000),
      payload: {
        userIdModelId: member.id,
        templateName: "task_reminder",
        bodyParams: ["Priya", "send the GST certificate by 5 PM"],
      },
    });
    const claimed = await WhatsAppNotificationResource.claimDue({
      now: new Date(),
      limit: 10,
    });
    expect(claimed).toHaveLength(1);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await deliverWhatsAppNotificationRow(claimed[0]!);
    expect(
      outcome.outcome === "skipped" && outcome.reason === "quiet_hours"
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    const row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, dedupeKey: "reminder-quiet" },
    });
    expect(row?.status).toBe("queued");
    expect(row?.attempts).toBe(1);
    // Re-queued to the next 08:00 IST — the claimable-after-quiet instant.
    expect(row!.releaseAt.toISOString()).toBe("2026-11-24T02:30:00.000Z");
  });

  it("marks terminal failure after the attempt budget on retryable errors", async () => {
    const { workspace, member, adminAuth } = await makeReadyWorkspace();
    await WhatsAppNotificationResource.enqueue(adminAuth, {
      kind: "reminder",
      dedupeKey: "reminder-fail",
      releaseAt: new Date(Date.now() - 60_000),
      payload: {
        userIdModelId: member.id,
        templateName: "task_reminder",
        bodyParams: ["Priya", "send the GST certificate by 5 PM"],
      },
    });

    // Meta answers 429 rate-limited every time.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 131_056,
              message: "(#131056) rate limit hit",
              type: "OAuthException",
            },
          },
          { status: 429 }
        )
      )
    );

    const first = await releaseDueWhatsAppNotifications();
    expect(first[0]?.outcome.outcome).toBe("failed");

    // Retryable -> requeued (claimable again next tick).
    let row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, dedupeKey: "reminder-fail" },
    });
    expect(row?.status).toBe("queued");
    expect(row?.attempts).toBe(1);

    // Two more failed attempts exhaust the budget (3 total). Each retry
    // requeues +15 min, so advance the clock past the backoff on every
    // subsequent release.
    await releaseDueWhatsAppNotifications({
      now: new Date(Date.now() + 16 * 60_000),
    });
    row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, dedupeKey: "reminder-fail" },
    });
    expect(row?.attempts).toBe(2);
    expect(row?.status).toBe("queued");

    await releaseDueWhatsAppNotifications({
      now: new Date(Date.now() + 32 * 60_000),
    });
    row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, dedupeKey: "reminder-fail" },
    });
    expect(row?.status).toBe("failed");
    expect(row?.attempts).toBe(3);
    void workspace;
  });
});

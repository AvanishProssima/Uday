import { Authenticator } from "@app/lib/auth";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { ProjectTaskResource } from "@app/lib/resources/project_task_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import {
  deliverWhatsAppNotificationRow,
  digestReleaseAt,
  releaseDueWhatsAppNotifications,
  sweepWhatsAppDueDates,
} from "@app/lib/whatsapp/due_sweep";
import {
  addWhatsAppPhoneBinding,
  setWhatsAppToggleForCurrentUser,
} from "@app/lib/whatsapp/phone_bindings";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { SpaceFactory } from "@app/tests/utils/SpaceFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { stubWhatsAppGraphFetch } from "@app/tests/utils/whatsapp_test_utils";
import { isStringArray } from "@app/types/shared/utils/general";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// The OAuth token hop is mocked (core API unreachable in tests); the Graph
// HTTP edge is stubbed per-test. The REAL gates (STOP list, ledger cap,
// targeting, membership) run in every release.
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

// Creating an assigned task fires the assignment-ping launch (fire-and-
// forget); Temporal is not reachable in tests, so the launch surface is a mock.
vi.mock("@app/temporal/whatsapp/client", () => ({
  launchWhatsAppTaskAssignmentWorkflow: vi.fn(),
  launchWhatsAppScheduledReminderWorkflow: vi.fn(),
  ensureWhatsAppSweepSchedule: vi.fn(),
}));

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

import {
  isWithinWhatsAppQuietHours,
  shiftForWhatsAppQuietHours,
} from "@app/lib/whatsapp/whatsapp_time";

const HOUR_MS = 3_600_000;

type TestUser = Awaited<ReturnType<typeof UserFactory.basic>>;
type TestWorkspace = Awaited<ReturnType<typeof WorkspaceFactory.basic>>;
type TestSpace = Awaited<ReturnType<typeof SpaceFactory.project>>;

async function makeReadyWorkspace(): Promise<{
  workspace: TestWorkspace;
  adminAuth: Authenticator;
  memberAuth: Authenticator;
  member: TestUser;
  other: TestUser;
  space: TestSpace;
}> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  const admin = await UserFactory.basic();
  const member = await UserFactory.basic();
  const other = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  await MembershipFactory.associate(workspace, member, { role: "user" });
  await MembershipFactory.associate(workspace, other, { role: "user" });
  const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );
  const memberAuth = await Authenticator.fromUserIdAndWorkspaceId(
    member.sId,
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
  return { workspace, adminAuth, memberAuth, member, other, space };
}

async function createTask({
  adminAuth,
  space,
  assignee,
  creator,
  text,
  dueAt,
}: {
  adminAuth: Authenticator;
  space: TestSpace;
  /** null = an unassigned task. */
  assignee: TestUser | null;
  /** Defaults to the assignee. */
  creator?: TestUser;
  text: string;
  dueAt: Date | null;
}): Promise<ProjectTaskResource> {
  return ProjectTaskResource.makeNew(adminAuth, {
    spaceId: space.id,
    userId: assignee === null ? null : assignee.id,
    createdByType: "user",
    createdByUserId: (creator ?? assignee)?.id ?? null,
    createdByAgentConfigurationId: null,
    markedAsDoneByType: null,
    markedAsDoneByUserId: null,
    markedAsDoneByAgentConfigurationId: null,
    text,
    status: "todo",
    dueAt,
  });
}

async function fetchQueuedRow(workspaceId: number, dedupeKey: string) {
  const row =
    await WhatsAppNotificationResource.fetchByDedupeKeyForWorkspaceModelId({
      workspaceModelId: workspaceId,
      dedupeKey,
    });
  expect(row).not.toBeNull();
  if (row === null) {
    throw new Error(`expected the queue row ${dedupeKey}`);
  }
  return row;
}

async function fetchQueuedRows(workspaceId: number) {
  return WhatsAppNotificationResource.listForWorkspaceModelId(workspaceId);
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

type QuietHoursModule = typeof import("@app/lib/whatsapp/whatsapp_time");

/** The module's REAL quiet-hours functions, loaded once (the mock wraps them). */
let realQuietHours: Pick<
  QuietHoursModule,
  "isWithinWhatsAppQuietHours" | "shiftForWhatsAppQuietHours"
>;

beforeAll(async () => {
  realQuietHours = await vi.importActual<QuietHoursModule>(
    "@app/lib/whatsapp/whatsapp_time"
  );
});

/** Reinstates the real quiet-hours functions after every test. */
function restoreRealQuietHours() {
  vi.mocked(isWithinWhatsAppQuietHours).mockImplementation(
    realQuietHours.isWithinWhatsAppQuietHours
  );
  vi.mocked(shiftForWhatsAppQuietHours).mockImplementation(
    realQuietHours.shiftForWhatsAppQuietHours
  );
}

describe("sweepWhatsAppDueDates (window scheduling + dedupe)", () => {
  beforeEach(() => {
    stubWhatsAppGraphFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    restoreRealQuietHours();
  });

  it("schedules 24h-before + digest rows for a task due in 24h exactly, and never duplicates on a re-scan", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    const now = new Date();
    const dueAt = new Date(now.getTime() + 24 * HOUR_MS);
    const task = await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "Prepare tender response",
      dueAt,
    });

    const first = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(first.scannedWorkspaces).toBe(1);

    const dedupeKeys = first.scheduled.map((s) => s.dedupeKey);
    // 24h-before + digest (at-due is 24h away — outside its window).
    expect(dedupeKeys).toHaveLength(2);
    // The due instant is part of the key: re-dating re-arms; the same date
    // never double-fires.
    expect(dedupeKeys).toContain(`task-24h-${task.id}-${dueAt.toISOString()}`);

    const rows = await fetchQueuedRows(workspace.id);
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
    expect(await fetchQueuedRows(workspace.id)).toHaveLength(2);
  });

  it("schedules an at-due row when the task's due moment is now", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    const now = new Date();
    const dueAt = new Date(now.getTime() + 5 * 60_000); // within the 15m early window
    const task = await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "File the paperwork",
      dueAt,
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    const atDue = result.scheduled.filter((s) => s.kind === "due_sweep_at_due");
    expect(atDue).toHaveLength(1);
    expect(atDue[0]?.dedupeKey).toBe(
      `task-atdue-${task.id}-${dueAt.toISOString()}`
    );
  });

  it("still schedules the reminders when the sweep tick runs late (a missed tick delivers late, never drops)", async () => {
    // Daytime, no shift: the assertion is about the windows, not the hold.
    vi.mocked(isWithinWhatsAppQuietHours).mockReturnValue(false);
    vi.mocked(shiftForWhatsAppQuietHours).mockImplementation(
      (date: Date) => date
    );
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    // The tick runs 90 minutes after it should have (a deploy, a short
    // Temporal outage) — well past the old 30-minute tolerance.
    const lateNow = new Date(Date.now() + 90 * 60_000);
    // Its 24h-before moment passed 1.5 hours ago.
    const almostDueAt = new Date(lateNow.getTime() + 22.5 * HOUR_MS);
    const almostDue = await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "24h reminder moment passed",
      dueAt: almostDueAt,
    });
    // It fell due an hour ago.
    const fellDueAt = new Date(lateNow.getTime() - HOUR_MS);
    const fellDue = await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "fell due during the outage",
      dueAt: fellDueAt,
    });

    const result = await sweepWhatsAppDueDates({
      now: lateNow,
      workspaceModelIds: [workspace.id],
    });
    const createdKeys = result.scheduled
      .filter((s) => s.created)
      .map((s) => s.dedupeKey);
    expect(createdKeys).toContain(
      `task-24h-${almostDue.id}-${almostDueAt.toISOString()}`
    );
    expect(createdKeys).toContain(
      `task-atdue-${fellDue.id}-${fellDueAt.toISOString()}`
    );
    // A late reminder releases now, not at the moment that already passed.
    // (The digest is not a reminder: it releases at its own 08:30 moment.)
    const lateReminders = result.scheduled.filter(
      (scheduled) => scheduled.kind !== "due_digest"
    );
    expect(lateReminders.length).toBeGreaterThan(0);
    for (const scheduled of lateReminders) {
      expect(new Date(scheduled.releaseAtISO).getTime()).toBeLessThanOrEqual(
        lateNow.getTime()
      );
    }
  });

  it("does not schedule for unassigned, done or undated tasks", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      adminAuth,
      space,
      assignee: null,
      creator: member,
      text: "unassigned",
      dueAt: new Date(now.getTime() + 24 * HOUR_MS),
    });
    const done = await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "done task",
      dueAt: new Date(now.getTime() + 24 * HOUR_MS),
    });
    await done.updateWithVersion(adminAuth, { status: "done" });
    await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "no due date",
      dueAt: null,
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(result.scheduled).toHaveLength(0);
    expect(await fetchQueuedRows(workspace.id)).toHaveLength(0);
  });

  it("skips workspaces without the flag and does not schedule for them", async () => {
    const workspace = await WorkspaceFactory.basic();
    await GroupFactory.defaults(workspace);
    const admin = await UserFactory.basic();
    await MembershipFactory.associate(workspace, admin, { role: "admin" });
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

  it("reports the digest skip per assignee with its reason (a muted teammate gets no digest row)", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "due soon but muted",
      dueAt: new Date(now.getTime() + 6 * HOUR_MS),
    });
    const binding =
      await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
        workspace.id,
        member.id
      );
    expect(binding).not.toBeNull();
    if (binding === null) {
      throw new Error("expected the member's Phone Binding");
    }
    await binding.setConsentState({
      state: "granted",
      source: "admin_attestation",
      whatsappEnabled: false,
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(result.skippedDigests).toEqual([
      {
        workspaceId: workspace.sId,
        userIdModelId: member.id,
        reason: "muted_by_user",
      },
    ]);
    // The 24h-before row still schedules (its release re-checks targeting);
    // the digest does not.
    expect(
      result.scheduled.filter((s) => s.kind === "due_digest")
    ).toHaveLength(0);
  });

  it("gets no digest to a teammate removed from the workspace", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "due soon",
      dueAt: new Date(now.getTime() + 6 * HOUR_MS),
    });
    // The membership ends; the binding (and the task assignment) stays.
    await MembershipResource.revokeMembership({ user: member, workspace });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    expect(result.skippedDigests).toEqual([
      {
        workspaceId: workspace.sId,
        userIdModelId: member.id,
        reason: "no_membership",
      },
    ]);
    expect(
      result.scheduled.filter((s) => s.kind === "due_digest")
    ).toHaveLength(0);
  });
});

describe("digest aggregation", () => {
  beforeEach(() => {
    stubWhatsAppGraphFetch();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    restoreRealQuietHours();
  });

  it("aggregates an assignee's due-soon tasks into ONE digest row", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    const now = new Date();
    await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "Prepare tender response",
      dueAt: new Date(now.getTime() + 6 * HOUR_MS),
    });
    await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "Collect GST certificate",
      dueAt: new Date(now.getTime() + 12 * HOUR_MS),
    });

    const result = await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    // ONE digest for the assignee (not one per task).
    expect(
      result.scheduled.filter((s) => s.kind === "due_digest")
    ).toHaveLength(1);

    const digests = (await fetchQueuedRows(workspace.id)).filter(
      (row) => row.kind === "due_digest"
    );
    expect(digests).toHaveLength(1);
    const digestRow = digests[0];
    expect(digestRow?.payloadString("templateName")).toBe("task_digest");
    const bodyParams = digestRow?.payloadRecord.bodyParams;
    expect(isStringArray(bodyParams)).toBe(true);
    if (isStringArray(bodyParams)) {
      expect(bodyParams).toHaveLength(1);
      expect(bodyParams[0]).toContain("Prepare tender response");
      expect(bodyParams[0]).toContain("Collect GST certificate");
    }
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

/** A change made to a task while one of its reminders is held in the queue. */
type HeldTaskChange = (args: {
  task: ProjectTaskResource;
  auth: Authenticator;
  other: TestUser;
}) => Promise<unknown>;

const HELD_REMINDER_CHANGES: readonly {
  label: string;
  reason: string;
  change: HeldTaskChange;
}[] = [
  {
    label: "completed",
    reason: "task_done",
    change: async ({ task, auth }) =>
      task.updateWithVersion(auth, { status: "done" }),
  },
  {
    label: "reassigned",
    reason: "task_reassigned",
    change: async ({ task, auth, other }) =>
      task.updateWithVersion(auth, { userId: other.id }),
  },
  {
    label: "re-dated",
    reason: "task_rescheduled",
    change: async ({ task, auth }) =>
      task.updateWithVersion(auth, {
        dueAt: new Date(Date.now() + 48 * HOUR_MS),
      }),
  },
  {
    label: "soft-deleted",
    reason: "task_deleted",
    change: async ({ task, auth }) =>
      task.updateWithVersion(auth, { deletedAt: new Date() }),
  },
  {
    label: "hard-deleted",
    reason: "task_deleted",
    change: async ({ task, auth }) => {
      const deleted = await task.delete(auth, {});
      expect(deleted.isOk()).toBe(true);
    },
  },
];

describe("releaseDueWhatsAppNotifications (hold-and-release + targeting at release)", () => {
  beforeEach(() => {
    stubWhatsAppGraphFetch({ messages: [{ id: "wamid_rel" }] });
    // Deterministic daytime: the release path must not silently depend on
    // the wall clock (the quiet re-queue has its own test below).
    vi.mocked(isWithinWhatsAppQuietHours).mockReturnValue(false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    restoreRealQuietHours();
  });

  it("delivers a due row through the send service and marks it sent", async () => {
    const { workspace, adminAuth, member } = await makeReadyWorkspace();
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

    const row = await fetchQueuedRow(workspace.id, "reminder-rel-1");
    expect(row.status).toBe("sent");
    expect(row.sentWamid).toBe("wamid_rel");
  });

  it("skips with a recorded reason when consent was revoked between scheduling and release", async () => {
    const { workspace, adminAuth, member, memberAuth } =
      await makeReadyWorkspace();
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
    // Consent revoked AFTER scheduling (the teammate turns their toggle off).
    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: false,
    });
    expect(toggled.isOk()).toBe(true);

    const { fetchMock } = stubWhatsAppGraphFetch();

    const released = await releaseDueWhatsAppNotifications();
    expect(released).toHaveLength(1);
    const outcome = released[0]?.outcome;
    expect(outcome?.outcome === "skipped" && outcome.reason).toBe(
      "consent_revoked"
    );
    expect(fetchMock).not.toHaveBeenCalled();

    const row = await fetchQueuedRow(workspace.id, "reminder-rel-2");
    expect(row.status).toBe("skipped");
    expect(row.skipReason).toBe("consent_revoked");
  });

  it("re-queues a claimed row whose delivery lands inside quiet hours", async () => {
    vi.mocked(isWithinWhatsAppQuietHours).mockReturnValue(true);
    // The shift uses the same predicate — pin its release instant to a
    // fixed 08:00 IST so the assertion is deterministic.
    vi.mocked(shiftForWhatsAppQuietHours).mockReturnValue(
      new Date("2026-11-24T02:30:00.000Z") // 08:00 IST
    );
    const { workspace, adminAuth, member } = await makeReadyWorkspace();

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
    const claimedRow = claimed[0];
    if (claimedRow === undefined) {
      throw new Error("expected the quiet row to be claimed");
    }
    const { fetchMock } = stubWhatsAppGraphFetch();

    const outcome = await deliverWhatsAppNotificationRow(claimedRow);
    expect(
      outcome.outcome === "skipped" && outcome.reason === "quiet_hours"
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    const row = await fetchQueuedRow(workspace.id, "reminder-quiet");
    expect(row.status).toBe("queued");
    expect(row.attempts).toBe(1);
    // Re-queued to the next 08:00 IST — the claimable-after-quiet instant.
    expect(row.releaseAt.toISOString()).toBe("2026-11-24T02:30:00.000Z");
  });
  it("marks terminal failure after the attempt budget on retryable errors", async () => {
    const { workspace, adminAuth, member } = await makeReadyWorkspace();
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
    let row = await fetchQueuedRow(workspace.id, "reminder-fail");
    expect(row.status).toBe("queued");
    expect(row.attempts).toBe(1);

    // Two more failed attempts exhaust the budget (3 total). Each retry
    // requeues +15 min, so advance the clock past the backoff on every
    // subsequent release.
    await releaseDueWhatsAppNotifications({
      now: new Date(Date.now() + 16 * 60_000),
    });
    row = await fetchQueuedRow(workspace.id, "reminder-fail");
    expect(row.attempts).toBe(2);
    expect(row.status).toBe("queued");

    await releaseDueWhatsAppNotifications({
      now: new Date(Date.now() + 32 * 60_000),
    });
    row = await fetchQueuedRow(workspace.id, "reminder-fail");
    expect(row.status).toBe("failed");
    expect(row.attempts).toBe(3);
  });

  // A reminder can sit in the queue for hours (quiet hours, a retry
  // back-off, an outage backlog). The task may change underneath it: the
  // release must not send a reminder for a task that is no longer the
  // assignee's to do, with the due time it no longer has.
  it.each(
    HELD_REMINDER_CHANGES
  )("re-checks the task at release: a $label task skips the held reminder ($reason) with no HTTP call", async ({
    reason,
    change,
  }) => {
    const { workspace, adminAuth, member, other, space } =
      await makeReadyWorkspace();
    const now = new Date();
    const dueAt = new Date(now.getTime() + 24 * HOUR_MS);
    const task = await createTask({
      adminAuth,
      space,
      assignee: member,
      text: "Prepare tender response",
      dueAt,
    });

    await sweepWhatsAppDueDates({
      now,
      workspaceModelIds: [workspace.id],
    });
    const row = await fetchQueuedRow(
      workspace.id,
      `task-24h-${task.id}-${dueAt.toISOString()}`
    );

    // Hold the row, then claim it.
    await row.requeue(new Date(now.getTime() - 60_000));
    const claimed = await WhatsAppNotificationResource.claimDue({
      now: new Date(now.getTime() + 60_000),
      limit: 50,
    });
    const claimedRow = claimed.find((candidate) => candidate.id === row.id);
    if (claimedRow === undefined) {
      throw new Error("expected the 24h-before row to be claimed");
    }

    // The task changes while the row is claimed but not yet delivered.
    await change({ task, auth: adminAuth, other });

    const { fetchMock } = stubWhatsAppGraphFetch();
    const outcome = await deliverWhatsAppNotificationRow(claimedRow);
    expect(outcome.outcome === "skipped" && outcome.reason).toBe(reason);
    expect(fetchMock).not.toHaveBeenCalled();

    const after = await WhatsAppNotificationResource.fetchByNotificationModelId(
      row.id
    );
    expect(after?.status).toBe("skipped");
    expect(after?.skipReason).toBe(reason);
  });
});

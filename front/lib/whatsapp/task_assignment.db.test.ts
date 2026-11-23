import { Authenticator } from "@app/lib/auth";
import { ProjectTaskResource } from "@app/lib/resources/project_task_resource";
import { WhatsAppSendLedgerModel } from "@app/lib/resources/storage/models/whatsapp_send_ledger";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import { sendWhatsAppTaskAssignmentActivity } from "@app/lib/whatsapp/task_notifications";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { SpaceFactory } from "@app/tests/utils/SpaceFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The launch surface is mocked: the resource hooks are fire-and-forget
// temporal launches (no temporal in tests) — the test asserts the HOOK
// behavior (fires on assignment changes only) and then proves the SEND
// through the real activity + send service with only the HTTP edges mocked.
const launchMock = vi.fn();
vi.mock("@app/temporal/whatsapp/client", () => ({
  launchWhatsAppTaskAssignmentWorkflow: (...args: unknown[]) =>
    launchMock(...args),
  launchWhatsAppScheduledReminderWorkflow: vi.fn(),
  ensureWhatsAppSweepSchedule: vi.fn(),
}));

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

/**
 * The assignment event source (ticket #461, scope (b)): creating a task
 * WITH an assignee, or re-assigning one, fires the notification launch;
 * un-assigning and no-op updates do not. The activity sends the immediate
 * task_assigned template with the ledger dedupe key
 * task-assigned-<task>-<user> (exactly once per assignment).
 */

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
    wabaId: "waba_assign",
    phoneNumberId: "pnid_assign",
    displayPhoneNumber: null,
    verifiedName: null,
    oauthConnectionId: "con_assign",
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

function taskBlob(space: { id: number }, member: { id: number }) {
  return {
    spaceId: space.id,
    userId: member.id,
    createdByType: "user" as const,
    createdByUserId: member.id,
    createdByAgentConfigurationId: null,
    markedAsDoneByType: null,
    markedAsDoneByUserId: null,
    markedAsDoneByAgentConfigurationId: null,
    text: "Prepare tender response",
    status: "todo" as const,
    dueAt: new Date("2026-11-24T09:00:00.000Z"),
  };
}

describe("the assignment event source (resource hooks)", () => {
  beforeEach(() => {
    launchMock.mockClear();
  });

  it("fires on creation WITH an assignee", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    void workspace;
    const created = await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member)
    );
    expect(created.userId).toBe(member.id);
    // The hook is a fire-and-forget async launch — wait for the microtask.
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    const args = launchMock.mock.calls[0]?.[0] as {
      assigneeUserIdModelId: number;
      taskText: string;
    };
    expect(args.assigneeUserIdModelId).toBe(member.id);
    expect(args.taskText).toBe("Prepare tender response");
  });

  it("does not fire on creation without an assignee", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    void workspace;
    void member;
    await ProjectTaskResource.makeNew(adminAuth, {
      ...taskBlob(space, member),
      userId: null,
    });
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("fires on re-assignment but not on a no-op or un-assign update", async () => {
    const { workspace, adminAuth, member, space } = await makeReadyWorkspace();
    void workspace;
    // Another user row (the resource hook only needs a user id; the
    // pod_tasks tool layer owns the membership check, not the resource).
    const other = await UserFactory.basic();

    const created = await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member)
    );
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));

    // No-op update (same assignee, different text):
    await created.updateWithVersion(adminAuth, { text: "Renamed task" });
    expect(launchMock).toHaveBeenCalledTimes(1); // sync no-op: still just the creation launch

    // Re-assignment:
    await created.updateWithVersion(adminAuth, { userId: other.id });
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(2));
    const args = launchMock.mock.calls[1]?.[0] as {
      assigneeUserIdModelId: number;
    };
    expect(args.assigneeUserIdModelId).toBe(other.id);

    // Un-assign:
    await created.updateWithVersion(adminAuth, { userId: null });
    await new Promise((resolve) => setImmediate(resolve));
    expect(launchMock).toHaveBeenCalledTimes(2);
  });
});

describe("sendWhatsAppTaskAssignmentActivity (the ping)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ messages: [{ id: "wamid_assign" }] }))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the task_assigned template once per (task, assignee) with the dedupe key", async () => {
    const { workspace, member } = await makeReadyWorkspace();

    await sendWhatsAppTaskAssignmentActivity({
      workspaceSId: workspace.sId,
      taskModelId: 4242,
      taskText: "Prepare tender response",
      dueAtISO: "2026-11-24T09:00:00.000Z",
      assigneeUserIdModelId: member.id,
    });

    const ledger = await WhatsAppSendLedgerModel.findAll({
      where: { workspaceId: workspace.id, kind: "task_assignment" },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.dedupeKey).toBe("task-assigned-4242-" + member.id);
    expect(ledger[0]?.templateName).toBe("task_assigned");

    // A second firing of the same assignment (a retried workflow) is a
    // duplicate skip — exactly-once per (task, assignee).
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await sendWhatsAppTaskAssignmentActivity({
      workspaceSId: workspace.sId,
      taskModelId: 4242,
      taskText: "Prepare tender response",
      dueAtISO: "2026-11-24T09:00:00.000Z",
      assigneeUserIdModelId: member.id,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      await WhatsAppSendLedgerModel.count({
        where: { workspaceId: workspace.id, kind: "task_assignment" },
      })
    ).toBe(1);
  });
});

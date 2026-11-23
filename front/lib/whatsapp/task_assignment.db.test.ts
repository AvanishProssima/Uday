import { Authenticator } from "@app/lib/auth";
import { ProjectTaskResource } from "@app/lib/resources/project_task_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import {
  assignmentDueParam,
  sendWhatsAppTaskAssignmentActivity,
} from "@app/lib/whatsapp/task_notifications";
import { WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH } from "@app/lib/whatsapp/templates";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { SpaceFactory } from "@app/tests/utils/SpaceFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import {
  sentTemplateParams,
  stubWhatsAppGraphFetch,
} from "@app/tests/utils/whatsapp_test_utils";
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
 * WITH an assignee, or re-assigning one, fires the notification launch —
 * only in a workspace that can actually send on WhatsApp; un-assigning and
 * no-op updates do not. The activity sends the immediate task_assigned
 * template with the ledger dedupe key task-assigned-<task>-<user>.
 */

async function makeWorkspace({ whatsapp = true } = {}) {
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
  const space = await SpaceFactory.project(workspace, admin.id);
  if (whatsapp) {
    await FeatureFlagFactory.basic(adminAuth, "whatsapp_integration");
    await WhatsAppConnectionResource.makeNew(adminAuth, {
      wabaId: "waba_assign",
      phoneNumberId: "pnid_assign",
      displayPhoneNumber: null,
      verifiedName: null,
      oauthConnectionId: "con_assign",
      catalogState: [],
    });
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
  }
  return { workspace, adminAuth, member, space };
}

function taskBlob(
  space: { id: number },
  creator: { id: number },
  assignee: { id: number } | null,
  text: string
) {
  return {
    spaceId: space.id,
    userId: assignee === null ? null : assignee.id,
    createdByType: "user" as const,
    createdByUserId: creator.id,
    createdByAgentConfigurationId: null,
    markedAsDoneByType: null,
    markedAsDoneByUserId: null,
    markedAsDoneByAgentConfigurationId: null,
    text,
    status: "todo" as const,
    dueAt: new Date("2026-11-24T09:00:00.000Z"),
  };
}

/** Give a fire-and-forget launch room to run before asserting it did not. */
function settle(ms = 500): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("the assignment event source (resource hooks)", () => {
  beforeEach(() => {
    launchMock.mockClear();
  });

  it("fires on creation WITH an assignee", async () => {
    const { adminAuth, member, space } = await makeWorkspace();
    const created = await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member, member, "Prepare tender response")
    );
    expect(created.userId).toBe(member.id);
    // The hook is a fire-and-forget async launch — wait for it.
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    const args = launchMock.mock.calls[0]?.[0];
    expect(args).toMatchObject({
      taskModelId: created.id,
      assigneeUserIdModelId: member.id,
      taskText: "Prepare tender response",
    });
  });

  it("does not fire on creation without an assignee", async () => {
    const { adminAuth, member, space } = await makeWorkspace();
    await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member, null, "Unassigned task")
    );
    await settle();
    expect(launchMock).not.toHaveBeenCalled();
  });

  it("fires on re-assignment but not on a no-op or un-assign update", async () => {
    const { adminAuth, member, space } = await makeWorkspace();
    // Another user row (the resource hook only needs a user id; who may be
    // assigned is the caller's rule, not the resource's).
    const other = await UserFactory.basic();

    const created = await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member, member, "Prepare tender response")
    );
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));

    // No-op update (same assignee, different text):
    await created.updateWithVersion(adminAuth, { text: "Renamed task" });
    expect(launchMock).toHaveBeenCalledTimes(1); // sync no-op: still just the creation launch

    // Re-assignment:
    await created.updateWithVersion(adminAuth, { userId: other.id });
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(2));
    const args = launchMock.mock.calls[1]?.[0];
    expect(args).toMatchObject({ assigneeUserIdModelId: other.id });

    // Un-assign:
    await created.updateWithVersion(adminAuth, { userId: null });
    await settle();
    expect(launchMock).toHaveBeenCalledTimes(2);
  });

  // The flag is OFF by default on every workspace: an assigned-task write
  // there must not cost a Temporal workflow whose only job is to find that
  // out.
  it("launches nothing while the workspace cannot send on WhatsApp (flag off, or no connection)", async () => {
    const { adminAuth, member, space } = await makeWorkspace({
      whatsapp: false,
    });

    await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member, member, "a")
    );
    await settle();
    expect(launchMock).not.toHaveBeenCalled();

    // The flag alone is not enough: there is no WhatsApp connection.
    await FeatureFlagFactory.basic(adminAuth, "whatsapp_integration");
    await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member, member, "b")
    );
    await settle();
    expect(launchMock).not.toHaveBeenCalled();

    // Control: the same write in a workspace that can send does launch.
    await WhatsAppConnectionResource.makeNew(adminAuth, {
      wabaId: "waba_late",
      phoneNumberId: "pnid_late",
      displayPhoneNumber: null,
      verifiedName: null,
      oauthConnectionId: "con_late",
      catalogState: [],
    });
    await ProjectTaskResource.makeNew(
      adminAuth,
      taskBlob(space, member, member, "c")
    );
    await vi.waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
  });
});

describe("sendWhatsAppTaskAssignmentActivity (the ping)", () => {
  beforeEach(() => {
    stubWhatsAppGraphFetch({ messages: [{ id: "wamid_assign" }] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the task_assigned template once per (task, assignee) with the dedupe key", async () => {
    const { workspace, member } = await makeWorkspace();
    const assignment = {
      workspaceId: workspace.sId,
      taskModelId: 4242,
      taskText: "Prepare tender response",
      dueAtISO: "2026-11-24T09:00:00.000Z",
      assigneeUserIdModelId: member.id,
    };

    await sendWhatsAppTaskAssignmentActivity(assignment);

    const ledger = await WhatsAppSendLedgerResource.listForWorkspaceModelId(
      workspace.id
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.kind).toBe("task_assignment");
    expect(ledger[0]?.dedupeKey).toBe(`task-assigned-4242-${member.id}`);
    expect(ledger[0]?.templateName).toBe("task_assigned");

    // A second firing of the same assignment (a retried workflow) is a
    // duplicate skip — exactly-once per (task, assignee).
    const { fetchMock } = stubWhatsAppGraphFetch();
    await sendWhatsAppTaskAssignmentActivity(assignment);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      await WhatsAppSendLedgerResource.listForWorkspaceModelId(workspace.id)
    ).toHaveLength(1);
  });

  // Task text is unbounded, possibly multi-line user content; Meta rejects
  // a template parameter that carries a newline (error 132000) and caps the
  // rendered body at 1,024 characters.
  it("flattens and bounds the task title in the ping", async () => {
    const { workspace, member } = await makeWorkspace();
    const { requests } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_title" }],
    });

    await sendWhatsAppTaskAssignmentActivity({
      workspaceId: workspace.sId,
      taskModelId: 4343,
      taskText: "Prepare\n  the tender   response " + "X".repeat(300),
      dueAtISO: "2026-11-24T09:00:00.000Z",
      assigneeUserIdModelId: member.id,
    });

    const [title] = sentTemplateParams(requests);
    expect(title).not.toMatch(/[\n\t]/);
    expect(title?.startsWith("Prepare the tender response XXXX")).toBe(true);
    expect(title?.length).toBe(WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH);
  });

  it("reads as a sentence for a task without a due date", async () => {
    const { workspace, member } = await makeWorkspace();
    const { requests } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_nodue" }],
    });

    await sendWhatsAppTaskAssignmentActivity({
      workspaceId: workspace.sId,
      taskModelId: 4545,
      taskText: "File the paperwork",
      dueAtISO: null,
      assigneeUserIdModelId: member.id,
    });

    const [, due] = sentTemplateParams(requests);
    // The template reads `... and it is due by {{2}}.`
    expect(`and it is due by ${due}.`).not.toMatch(/due by no due date/);
    expect(assignmentDueParam(null)).toMatch(/has not been set yet/);
  });
});

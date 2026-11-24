import { getWorkOSSessionWithSetCookies } from "@app/lib/api/workos/user";
import { Authenticator } from "@app/lib/auth";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { AgentConfigurationFactory } from "@app/tests/utils/AgentConfigurationFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { AgentConfigurationType } from "@app/types/assistant/agent";
import type { WorkspaceType } from "@app/types/user";
import { honoApp } from "@front-api/app";
import { describe, expect, it, vi } from "vitest";

// The session resolver is module-mocked so each request authenticates as a
// specific user (the designation is admin-only).
vi.mock(import("@app/lib/api/workos/user"), async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    getWorkOSSessionWithSetCookies: vi.fn(),
  };
});

/**
 * The WhatsApp Agent designation's HTTP contract (ticket #462): an admin
 * sets or clears the agent through POST /api/w/:wId/whatsapp/connection/agent
 * and gets the connection state back; non-admins are refused; a bad body or
 * an unusable agent is a 400 with the guidance. DB-backed.
 */

type TestUser = Awaited<ReturnType<typeof UserFactory.basic>>;

async function mockSessionFor(user: TestUser, workspace: WorkspaceType) {
  vi.mocked(getWorkOSSessionWithSetCookies).mockResolvedValue({
    session: {
      type: "workos" as const,
      sessionId: "test-session-id",
      user: {
        workOSUserId: user.workOSUserId!,
        email: user.email!,
        email_verified: true,
        name: user.username!,
        nickname: user.username!,
      },
      authenticationMethod: "GoogleOAuth",
      isSSO: false,
      workspaceId: workspace.sId,
      organizationId: workspace.workOSOrganizationId ?? undefined,
      region: "us-central1" as const,
    },
    setCookies: [],
  });
}

function agentUrl(wId: string) {
  return `/api/w/${wId}/whatsapp/connection/agent`;
}

function postJson(url: string, body: unknown) {
  return honoApp.request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/w/:wId/whatsapp/connection/agent", () => {
  it("lets an admin designate the WhatsApp Agent and returns the connection state", async () => {
    const { workspace, admin, agent } = await makeConnectedWorkspace();
    await mockSessionFor(admin, workspace);

    const res = await postJson(agentUrl(workspace.sId), {
      agentConfigurationId: agent.sId,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      connection: expect.objectContaining({
        whatsappAgent: {
          agentConfigurationId: agent.sId,
          agentName: agent.name,
        },
      }),
    });
  });

  it("lets an admin clear the designation with null", async () => {
    const { workspace, admin, agent, adminAuth } =
      await makeConnectedWorkspace();
    const connection =
      await WhatsAppConnectionResource.fetchForWorkspace(adminAuth);
    await connection?.setWhatsAppAgent({ agentConfigurationId: agent.sId });
    await mockSessionFor(admin, workspace);

    const res = await postJson(agentUrl(workspace.sId), {
      agentConfigurationId: null,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.connection.whatsappAgent).toBeNull();
  });

  it("refuses a teammate who is not an admin", async () => {
    const { workspace, member, agent } = await makeConnectedWorkspace();
    await mockSessionFor(member, workspace);

    const res = await postJson(agentUrl(workspace.sId), {
      agentConfigurationId: agent.sId,
    });

    expect(res.status).toBe(403);
  });

  it("refuses a body without the agent field", async () => {
    const { workspace, admin } = await makeConnectedWorkspace();
    await mockSessionFor(admin, workspace);

    const res = await postJson(agentUrl(workspace.sId), {});

    expect(res.status).toBe(400);
  });

  it("refuses an agent that is not in the workspace, with guidance", async () => {
    const { workspace, admin } = await makeConnectedWorkspace();
    await mockSessionFor(admin, workspace);

    const res = await postJson(agentUrl(workspace.sId), {
      agentConfigurationId: "nope",
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toBe("No such agent in this workspace.");
  });
});

async function makeConnectedWorkspace(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  admin: TestUser;
  member: TestUser;
  agent: AgentConfigurationType;
}> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);

  const admin = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );

  const member = await UserFactory.basic();
  await MembershipFactory.associate(workspace, member, { role: "user" });

  const agent = await AgentConfigurationFactory.createTestAgent(adminAuth, {
    name: "Tender Ops",
  });

  const connection = await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "102290129340398",
    phoneNumberId: "106540352301",
    displayPhoneNumber: null,
    verifiedName: null,
    oauthConnectionId: "con_whatsapp_agent_route_test",
    catalogState: [],
  });
  if (connection.isErr()) {
    throw new Error(`connection setup failed: ${connection.error.message}`);
  }

  return { workspace, adminAuth, admin, member, agent };
}

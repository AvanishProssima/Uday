import { archiveAgentConfiguration } from "@app/lib/api/assistant/configuration/agent";
import { Authenticator } from "@app/lib/auth";
import { FeatureFlagResource } from "@app/lib/resources/feature_flag_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { resolveWhatsAppAgent } from "@app/lib/whatsapp/agent_resolution";
import {
  getWhatsAppConnectionState,
  setWhatsAppAgentDesignation,
} from "@app/lib/whatsapp/connection_service";
import { AgentConfigurationFactory } from "@app/tests/utils/AgentConfigurationFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { AgentConfigurationType } from "@app/types/assistant/agent";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import type { WorkspaceType } from "@app/types/user";
import { describe, expect, it, vi } from "vitest";

// The WhatsApp Agent (ticket #462, CONTEXT.md "WhatsApp Agent"; decision
// #429: one workspace-designated agent, resolved by explicit designation ->
// workspace default -> global default, the Slack-bot order) and its admin
// control. Setup and assertions go through resources and the lib API.

vi.mock(import("@app/lib/api/audit/workos_audit"), async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    emitAuditLogEvent: vi.fn().mockResolvedValue(undefined),
  };
});

const GLOBAL_DEFAULT = {
  kind: "agent",
  agentConfigurationId: GLOBAL_AGENTS_SID.UDAY,
  source: "global_default",
} as const;

describe("resolveWhatsAppAgent (the WhatsApp Agent resolution order)", () => {
  it("falls back to the global default agent when nothing is designated", async () => {
    const { freshMemberAuth } = await makeConnectedWorkspace();

    expect(await resolveWhatsAppAgent(await freshMemberAuth())).toEqual(
      GLOBAL_DEFAULT
    );
  });

  it("resolves the explicitly designated agent ahead of the defaults", async () => {
    const { freshMemberAuth, agent, adminAuth } =
      await makeConnectedWorkspace();
    await designate(adminAuth, agent);

    expect(await resolveWhatsAppAgent(await freshMemberAuth())).toEqual({
      kind: "agent",
      agentConfigurationId: agent.sId,
      source: "designated",
    });
  });

  it("uses the workspace default agent when one is set and nothing is designated", async () => {
    const { freshMemberAuth, agent, workspace } =
      await makeConnectedWorkspace();
    await FeatureFlagResource.enable(workspace, "workspace_default_agent");
    const updated = await WorkspaceResource.updateMetadata(workspace.id, {
      workspaceDefaultAgentId: agent.sId,
    });
    expect(updated.isOk()).toBe(true);

    expect(await resolveWhatsAppAgent(await freshMemberAuth())).toEqual({
      kind: "agent",
      agentConfigurationId: agent.sId,
      source: "workspace_default",
    });
  });

  it("falls back when the designated agent no longer resolves (it was archived)", async () => {
    const { freshMemberAuth, agent, adminAuth } =
      await makeConnectedWorkspace();
    await designate(adminAuth, agent);
    await archiveAgentConfiguration(adminAuth, agent.sId);

    expect(await resolveWhatsAppAgent(await freshMemberAuth())).toEqual(
      GLOBAL_DEFAULT
    );
  });

  it("resolves to none when no agent at all can be used", async () => {
    const { freshMemberAuth } = await makeConnectedWorkspace();

    // The lookup is the resolver's one injected seam: answer "unusable" for
    // every candidate (a real workspace always has the global default).
    const resolved = await resolveWhatsAppAgent(await freshMemberAuth(), {
      isAgentUsable: async () => false,
    });

    expect(resolved).toEqual({ kind: "none" });
  });

  it("skips a designated agent its sender cannot use and takes the next tier", async () => {
    const { freshMemberAuth, agent, adminAuth } =
      await makeConnectedWorkspace();
    await designate(adminAuth, agent);

    const resolved = await resolveWhatsAppAgent(await freshMemberAuth(), {
      isAgentUsable: async (_auth, agentConfigurationId) =>
        agentConfigurationId !== agent.sId,
    });

    expect(resolved).toEqual(GLOBAL_DEFAULT);
  });
});

describe("setWhatsAppAgentDesignation (the admin control)", () => {
  it("lets an admin designate an active agent, and the connection state shows it", async () => {
    const { adminAuth, agent } = await makeConnectedWorkspace();

    await designate(adminAuth, agent);

    const state = await getWhatsAppConnectionState(adminAuth);
    expect(state?.whatsappAgent).toEqual({
      agentConfigurationId: agent.sId,
      agentName: agent.name,
    });
  });

  it("refuses a teammate who is not an admin", async () => {
    const { freshMemberAuth, agent, adminAuth } =
      await makeConnectedWorkspace();

    const designated = await setWhatsAppAgentDesignation(
      await freshMemberAuth(),
      { agentConfigurationId: agent.sId }
    );

    expect(designated.isErr()).toBe(true);
    if (designated.isErr()) {
      expect(designated.error.code).toBe("not_admin");
    }
    expect(
      (await getWhatsAppConnectionState(adminAuth))?.whatsappAgent
    ).toBeNull();
  });

  it("refuses an agent that does not exist in the workspace", async () => {
    const { adminAuth } = await makeConnectedWorkspace();

    const designated = await setWhatsAppAgentDesignation(adminAuth, {
      agentConfigurationId: "nope",
    });

    expect(designated.isErr()).toBe(true);
    if (designated.isErr()) {
      expect(designated.error.code).toBe("agent_not_found");
    }
  });

  it("refuses an archived agent", async () => {
    const { adminAuth, agent } = await makeConnectedWorkspace();
    await archiveAgentConfiguration(adminAuth, agent.sId);

    const designated = await setWhatsAppAgentDesignation(adminAuth, {
      agentConfigurationId: agent.sId,
    });

    expect(designated.isErr()).toBe(true);
    if (designated.isErr()) {
      expect(designated.error.code).toBe("agent_not_active");
    }
  });

  it("clears the designation, so the defaults answer again", async () => {
    const { freshMemberAuth, agent, adminAuth } =
      await makeConnectedWorkspace();
    await designate(adminAuth, agent);

    const cleared = await setWhatsAppAgentDesignation(adminAuth, {
      agentConfigurationId: null,
    });
    expect(cleared.isOk()).toBe(true);

    expect(
      (await getWhatsAppConnectionState(adminAuth))?.whatsappAgent
    ).toBeNull();
    expect(await resolveWhatsAppAgent(await freshMemberAuth())).toEqual(
      GLOBAL_DEFAULT
    );
  });

  it("refuses when the workspace has no WhatsApp connection to designate for", async () => {
    const workspace = await WorkspaceFactory.basic();
    await GroupFactory.defaults(workspace);
    const admin = await UserFactory.basic();
    await MembershipFactory.associate(workspace, admin, { role: "admin" });
    const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
      admin.sId,
      workspace.sId
    );

    const designated = await setWhatsAppAgentDesignation(adminAuth, {
      agentConfigurationId: GLOBAL_AGENTS_SID.UDAY,
    });

    expect(designated.isErr()).toBe(true);
    if (designated.isErr()) {
      expect(designated.error.code).toBe("no_connection");
    }
  });

  it("carries the designation across a reconnect (the connection row is replaced)", async () => {
    const { adminAuth, agent } = await makeConnectedWorkspace();
    await designate(adminAuth, agent);

    // A reconnect retires the live row and creates a new one.
    const reconnected = await WhatsAppConnectionResource.makeNew(adminAuth, {
      wabaId: "102290129340398",
      phoneNumberId: "106540352309",
      displayPhoneNumber: null,
      verifiedName: null,
      oauthConnectionId: "con_whatsapp_designation_reconnect",
      catalogState: [],
    });
    expect(reconnected.isOk()).toBe(true);

    expect(
      (await getWhatsAppConnectionState(adminAuth))?.whatsappAgent
    ).toEqual({
      agentConfigurationId: agent.sId,
      agentName: agent.name,
    });
  });

  it("audits the designation", async () => {
    const { adminAuth, agent } = await makeConnectedWorkspace();
    const { emitAuditLogEvent } = await import(
      "@app/lib/api/audit/workos_audit"
    );

    await designate(adminAuth, agent);

    const call = vi
      .mocked(emitAuditLogEvent)
      .mock.calls.find(
        (candidate) =>
          candidate[0].action === "whatsapp_connection.agent_designated"
      );
    expect(call).toBeDefined();
    expect(call?.[0].metadata).toEqual({ agent_id: agent.sId });
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function designate(
  adminAuth: Authenticator,
  agent: AgentConfigurationType
): Promise<void> {
  const designated = await setWhatsAppAgentDesignation(adminAuth, {
    agentConfigurationId: agent.sId,
  });
  expect(designated.isOk()).toBe(true);
}

/**
 * A workspace with a connected WhatsApp number, an admin, a teammate, and an
 * active workspace agent "Tender Ops". `freshMemberAuth` mints a NEW teammate
 * Authenticator on each call, so a read made after a workspace-level change
 * (a flag, metadata) never sees a stale one.
 */
async function makeConnectedWorkspace(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  freshMemberAuth: () => Promise<Authenticator>;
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
  const freshMemberAuth = () =>
    Authenticator.fromUserIdAndWorkspaceId(member.sId, workspace.sId);

  const agent = await AgentConfigurationFactory.createTestAgent(adminAuth, {
    name: "Tender Ops",
  });

  const connection = await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "102290129340398",
    phoneNumberId: "106540352301",
    displayPhoneNumber: null,
    verifiedName: null,
    oauthConnectionId: "con_whatsapp_designation_test",
    catalogState: [],
  });
  if (connection.isErr()) {
    throw new Error(`connection setup failed: ${connection.error.message}`);
  }

  return { workspace, adminAuth, freshMemberAuth, agent };
}

import { Authenticator } from "@app/lib/auth";
import { GroupResource } from "@app/lib/resources/group_resource";
import { SpaceResource } from "@app/lib/resources/space_resource";
import { GroupSpaceFactory } from "@app/tests/utils/GroupSpaceFactory";
import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { MCPServerViewFactory } from "@app/tests/utils/MCPServerViewFactory";
import { RemoteMCPServerFactory } from "@app/tests/utils/RemoteMCPServerFactory";
import { SpaceFactory } from "@app/tests/utils/SpaceFactory";
import { honoApp } from "@front-api/app";
import { describe, expect, it } from "vitest";

// Permission matrix for space tools (spec #242):
//   view listings — anyone who can read OR administrate the space
//   attach        — at-least-builder workspace role (+ read on the space)
//   detach        — workspace admin
// Covered across an OPEN and a RESTRICTED regular space in the same workspace.

async function setupSpaces(
  workspace: { sId: string; id: number },
  globalGroup: GroupResource
) {
  const adminAuth = await Authenticator.internalAdminForWorkspace(
    workspace.sId
  );

  // OPEN space: regular + global group (all workspace members can read).
  const openSpace = await SpaceFactory.regular(workspace as never);
  await GroupSpaceFactory.associate(openSpace, globalGroup);

  // RESTRICTED space: regular, NO global group. Only its member group (and
  // workspace admins via the administrate path) can reach it.
  const restrictedSpace = await SpaceFactory.regular(workspace as never);

  // Tool X: attached to BOTH spaces.
  const toolX = await RemoteMCPServerFactory.create(workspace as never, {
    name: "Tool X",
  });
  await MCPServerViewFactory.create(workspace as never, toolX.sId, openSpace);
  await MCPServerViewFactory.create(
    workspace as never,
    toolX.sId,
    restrictedSpace
  );

  // Tool Y: activated at the workspace level only (system-space view, created
  // by the remote server factory) — the "already added, addable to a space"
  // tool.
  const toolY = await RemoteMCPServerFactory.create(workspace as never, {
    name: "Tool Y",
  });

  return { adminAuth, openSpace, restrictedSpace, toolX, toolY };
}

async function addMemberToSpaceGroup(
  auth: Authenticator,
  spaceSId: string,
  user: { toJSON(): unknown }
) {
  const space = await SpaceResource.fetchById(auth, spaceSId);
  const memberRef = space?.groups.find((g) => g.groupSpaceKind === "member");
  expect(memberRef, "restricted space must have a member group").toBeTruthy();
  const [group] = await GroupResource.fetchByModelIds(auth, [
    memberRef!.groupId,
  ]);
  await group.dangerouslyAddMembers(auth, {
    users: [user.toJSON() as never],
  });
}

async function getJson(path: string) {
  const res = await honoApp.request(path);
  const body = res.status === 200 ? await res.json() : null;
  return { status: res.status, body };
}

const serverSIds = (body: { serverViews: { server: { sId: string } }[] }) =>
  body.serverViews.map((v) => v.server.sId);

describe("space tool listing permissions (#243)", () => {
  it("non-member workspace admin: all three listings work on both space kinds", async () => {
    const { workspace, globalGroup } = await createPrivateApiMockRequest({
      role: "admin",
    });
    const { openSpace, restrictedSpace, toolX, toolY } = await setupSpaces(
      workspace,
      globalGroup
    );

    for (const [label, space] of [
      ["open", openSpace],
      ["restricted", restrictedSpace],
    ] as const) {
      // Attached tools.
      const attached = await getJson(
        `/api/w/${workspace.sId}/spaces/${space.sId}/mcp_views`
      );
      expect(attached.status, `${label} attached status`).toBe(200);
      expect(
        serverSIds(attached.body),
        `${label} attached lists tool X`
      ).toContain(toolX.sId);

      // Already-activated workspace tools addable to this space.
      const notActivated = await getJson(
        `/api/w/${workspace.sId}/spaces/${space.sId}/mcp_views/not_activated`
      );
      expect(notActivated.status, `${label} not_activated status`).toBe(200);
      expect(
        serverSIds(notActivated.body),
        `${label} not_activated lists tool Y`
      ).toContain(toolY.sId);

      // Servers available to add.
      const available = await getJson(
        `/api/w/${workspace.sId}/spaces/${space.sId}/mcp/available`
      );
      expect(available.status, `${label} available status`).toBe(200);
      expect(
        available.body.servers.map((s: { sId: string }) => s.sId),
        `${label} available lists tool Y`
      ).toContain(toolY.sId);
    }
  });

  it("member of the restricted space: all three listings work", async () => {
    const { workspace, globalGroup, user } = await createPrivateApiMockRequest({
      role: "user",
    });
    const { adminAuth, openSpace, restrictedSpace, toolX, toolY } =
      await setupSpaces(workspace, globalGroup);

    await addMemberToSpaceGroup(adminAuth, restrictedSpace.sId, user);

    for (const [label, space] of [
      ["open", openSpace],
      ["restricted", restrictedSpace],
    ] as const) {
      const attached = await getJson(
        `/api/w/${workspace.sId}/spaces/${space.sId}/mcp_views`
      );
      expect(attached.status, `${label} attached status`).toBe(200);
      expect(
        serverSIds(attached.body),
        `${label} attached lists tool X`
      ).toContain(toolX.sId);

      const notActivated = await getJson(
        `/api/w/${workspace.sId}/spaces/${space.sId}/mcp_views/not_activated`
      );
      expect(notActivated.status, `${label} not_activated status`).toBe(200);
      expect(
        serverSIds(notActivated.body),
        `${label} not_activated lists tool Y`
      ).toContain(toolY.sId);
    }
  });

  it("plain non-member user: restricted space stays invisible, open space lists fine", async () => {
    const { workspace, globalGroup } = await createPrivateApiMockRequest({
      role: "user",
    });
    const { openSpace, restrictedSpace, toolX, toolY } = await setupSpaces(
      workspace,
      globalGroup
    );

    // Open space: readable by any workspace member.
    const attached = await getJson(
      `/api/w/${workspace.sId}/spaces/${openSpace.sId}/mcp_views`
    );
    expect(attached.status, "open attached status").toBe(200);
    expect(serverSIds(attached.body), "open attached lists tool X").toContain(
      toolX.sId
    );

    // Restricted space: not-found on all listings — invisibility preserved.
    for (const path of [
      "mcp_views",
      "mcp_views/not_activated",
      "mcp/available",
    ]) {
      const { status } = await getJson(
        `/api/w/${workspace.sId}/spaces/${restrictedSpace.sId}/${path}`
      );
      expect(status, `restricted ${path} stays invisible`).toBe(404);
    }
    expect(toolY).toBeTruthy();
  });
});

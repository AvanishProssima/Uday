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
  const openView = await MCPServerViewFactory.create(
    workspace as never,
    toolX.sId,
    openSpace
  );
  const restrictedView = await MCPServerViewFactory.create(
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

  return {
    adminAuth,
    openSpace,
    restrictedSpace,
    openView,
    restrictedView,
    toolX,
    toolY,
  };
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
    const { openSpace, restrictedSpace, toolX } = await setupSpaces(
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
  });
});

async function postAttach(
  workspaceSId: string,
  spaceSId: string,
  mcpServerId: string
) {
  const res = await honoApp.request(
    `/api/w/${workspaceSId}/spaces/${spaceSId}/mcp_views`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mcpServerId }),
    }
  );
  return res.status;
}

async function deleteView(
  workspaceSId: string,
  spaceSId: string,
  svId: string
) {
  const res = await honoApp.request(
    `/api/w/${workspaceSId}/spaces/${spaceSId}/mcp_views/${svId}`,
    { method: "DELETE" }
  );
  return res.status;
}

describe("space tool mutation permissions (#244)", () => {
  it("builder attaches to an open space; member does not; admin still does", async () => {
    const { workspace, globalGroup } = await createPrivateApiMockRequest({
      role: "admin",
    });
    const { openSpace, toolY } = await setupSpaces(workspace, globalGroup);

    // Plain member: view-only — attach denied with a permission error.
    await createPrivateApiMockRequest({ role: "user", workspace });
    expect(await postAttach(workspace.sId, openSpace.sId, toolY.sId)).toBe(403);

    // Builder: attach succeeds.
    await createPrivateApiMockRequest({ role: "builder", workspace });
    expect(await postAttach(workspace.sId, openSpace.sId, toolY.sId)).toBe(200);

    // Admin: attach still succeeds (fresh tool — tool Y is now attached).
    const toolZ = await RemoteMCPServerFactory.create(workspace as never, {
      name: "Tool Z",
    });
    await createPrivateApiMockRequest({ role: "admin", workspace });
    expect(await postAttach(workspace.sId, openSpace.sId, toolZ.sId)).toBe(200);
  });

  it("manager attaches like a builder (intermediate role maps to the intermediate power)", async () => {
    const { workspace, globalGroup } = await createPrivateApiMockRequest({
      role: "admin",
    });
    const { openSpace, toolY } = await setupSpaces(workspace, globalGroup);

    await createPrivateApiMockRequest({ role: "manager", workspace });
    expect(await postAttach(workspace.sId, openSpace.sId, toolY.sId)).toBe(200);
  });

  it("builder attaches to a restricted space only as a member of it", async () => {
    const { workspace, globalGroup } = await createPrivateApiMockRequest({
      role: "admin",
    });
    const { adminAuth, restrictedSpace, toolY } = await setupSpaces(
      workspace,
      globalGroup
    );

    // Builder NOT a member: the restricted space stays invisible.
    await createPrivateApiMockRequest({ role: "builder", workspace });
    expect(
      await postAttach(workspace.sId, restrictedSpace.sId, toolY.sId)
    ).toBe(404);

    // Builder who IS a member: attach succeeds.
    const { user } = await createPrivateApiMockRequest({
      role: "builder",
      workspace,
    });
    await addMemberToSpaceGroup(adminAuth, restrictedSpace.sId, user);
    expect(
      await postAttach(workspace.sId, restrictedSpace.sId, toolY.sId)
    ).toBe(200);
  });

  it("detach stays admin-only: builder 403, admin 200", async () => {
    const { workspace, globalGroup } = await createPrivateApiMockRequest({
      role: "admin",
    });
    const { restrictedSpace, restrictedView } = await setupSpaces(
      workspace,
      globalGroup
    );

    await createPrivateApiMockRequest({ role: "builder", workspace });
    expect(
      await deleteView(workspace.sId, restrictedSpace.sId, restrictedView.sId)
    ).toBe(403);

    await createPrivateApiMockRequest({ role: "admin", workspace });
    expect(
      await deleteView(workspace.sId, restrictedSpace.sId, restrictedView.sId)
    ).toBe(200);
  });

  it("attaching to the company (global) space stays admin-only", async () => {
    const { workspace, globalGroup, globalSpace } =
      await createPrivateApiMockRequest({ role: "admin" });
    const { toolY } = await setupSpaces(workspace, globalGroup);

    await createPrivateApiMockRequest({ role: "builder", workspace });
    expect(await postAttach(workspace.sId, globalSpace.sId, toolY.sId)).toBe(
      403
    );

    await createPrivateApiMockRequest({ role: "admin", workspace });
    expect(await postAttach(workspace.sId, globalSpace.sId, toolY.sId)).toBe(
      200
    );
  });
});

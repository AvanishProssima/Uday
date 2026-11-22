import { getWorkOSSessionWithSetCookies } from "@app/lib/api/workos/user";
import { Authenticator } from "@app/lib/auth";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { honoApp } from "@front-api/app";
import { describe, expect, it, vi } from "vitest";

// The session resolver is module-mocked here so each request block can
// authenticate as a specific user (the admin surface / the toggle are
// exercised under distinct identities).
vi.mock(import("@app/lib/api/workos/user"), async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    getWorkOSSessionWithSetCookies: vi.fn(),
  };
});

/**
 * The Phone Bindings admin surface's HTTP contract (ticket #460): admin
 * enter/edit/remove through /api/w/:wId/whatsapp/phone_bindings, guidance
 * errors for duplicates + malformed numbers, non-admins refused. The
 * per-user toggle lives at /api/w/:wId/me/whatsapp (the consent control).
 * DB-backed: the state machines behind the routes are the stored ones.
 */

async function makeWorkspaceWithUsers(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  admin: Awaited<ReturnType<typeof UserFactory.basic>>;
  member: Awaited<ReturnType<typeof UserFactory.basic>>;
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

  return { workspace, adminAuth, admin, member };
}

/** Point the (module-mocked) session resolver at a specific user. */
async function mockSessionFor(
  user: Awaited<ReturnType<typeof UserFactory.basic>>,
  workspace: WorkspaceType
): Promise<void> {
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

function bindingsUrl(wId: string) {
  return `/api/w/${wId}/whatsapp/phone_bindings`;
}

function bindingUrl(wId: string, bindingId: string) {
  return `${bindingsUrl(wId)}/${bindingId}`;
}

function meWhatsappUrl(wId: string) {
  return `/api/w/${wId}/me/whatsapp`;
}

function postJson(url: string, body: unknown) {
  return honoApp.request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function putJson(url: string, body: unknown) {
  return honoApp.request(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/api/w/:wId/whatsapp/phone_bindings", () => {
  it("adds a member's number with an admin attestation (normalized, granted)", async () => {
    const { workspace, admin, member } = await makeWorkspaceWithUsers();
    await mockSessionFor(admin, workspace);

    const response = await postJson(bindingsUrl(workspace.sId), {
      userId: member.sId,
      phoneNumber: "+91 98765 43210",
      consentSource: "admin_attestation",
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      binding: {
        phone: string;
        consentState: string;
        consentSource: string;
      };
    };
    expect(body.binding.phone).toBe("919876543210");
    expect(body.binding.consentState).toBe("granted");
    expect(body.binding.consentSource).toBe("admin_attestation");
  });

  it("rejects a malformed number with E.164 guidance (400)", async () => {
    const { workspace, admin, member } = await makeWorkspaceWithUsers();
    await mockSessionFor(admin, workspace);

    const response = await postJson(bindingsUrl(workspace.sId), {
      userId: member.sId,
      phoneNumber: "12345",
      consentSource: null,
    });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/E\.164/);
  });

  it("rejects a duplicate number with guidance (400)", async () => {
    const { workspace, admin, member } = await makeWorkspaceWithUsers();
    await mockSessionFor(admin, workspace);

    await postJson(bindingsUrl(workspace.sId), {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    const duplicate = await postJson(bindingsUrl(workspace.sId), {
      userId: admin.sId,
      phoneNumber: "+919876543210",
      consentSource: null,
    });

    expect(duplicate.status).toBe(400);
    const body = (await duplicate.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/already bound/);
  });

  it("refuses non-admin callers (403)", async () => {
    const { workspace, member, admin } = await makeWorkspaceWithUsers();
    await mockSessionFor(member, workspace);

    const response = await postJson(bindingsUrl(workspace.sId), {
      userId: admin.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    expect(response.status).toBe(403);
  });

  it("lists, edits the number, and removes a binding", async () => {
    const { workspace, admin, member } = await makeWorkspaceWithUsers();
    await mockSessionFor(admin, workspace);

    const added = await postJson(bindingsUrl(workspace.sId), {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    expect(added.status).toBe(200);
    const { binding } = (await added.json()) as { binding: { sId: string } };

    const list = await honoApp.request(bindingsUrl(workspace.sId));
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { bindings: unknown[] };
    expect(listed.bindings).toHaveLength(1);

    const patched = await honoApp.request(
      bindingUrl(workspace.sId, binding.sId),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: "+918123456789" }),
      }
    );
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as {
      binding: { phone: string };
    };
    expect(patchedBody.binding.phone).toBe("918123456789");

    const removed = await honoApp.request(
      bindingUrl(workspace.sId, binding.sId),
      { method: "DELETE" }
    );
    expect(removed.status).toBe(200);
    const after = await honoApp.request(bindingsUrl(workspace.sId));
    const afterBody = (await after.json()) as { bindings: unknown[] };
    expect(afterBody.bindings).toHaveLength(0);
  });
});

describe("/api/w/:wId/me/whatsapp (the per-user toggle)", () => {
  it("reads null before a binding exists, then toggles consent off and on", async () => {
    const { workspace, admin, member } = await makeWorkspaceWithUsers();

    await mockSessionFor(member, workspace);
    const before = await honoApp.request(meWhatsappUrl(workspace.sId));
    expect(before.status).toBe(200);
    expect(((await before.json()) as { binding: unknown }).binding).toBeNull();

    await mockSessionFor(admin, workspace);
    await postJson(bindingsUrl(workspace.sId), {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    await mockSessionFor(member, workspace);
    const off = await putJson(meWhatsappUrl(workspace.sId), {
      enabled: false,
    });
    expect(off.status).toBe(200);
    const offBody = (await off.json()) as {
      binding: {
        consentState: string;
        consentSource: string;
        whatsappEnabled: boolean;
      };
    };
    expect(offBody.binding.consentState).toBe("revoked");
    expect(offBody.binding.consentSource).toBe("user_toggle");
    expect(offBody.binding.whatsappEnabled).toBe(false);

    const on = await putJson(meWhatsappUrl(workspace.sId), { enabled: true });
    expect(on.status).toBe(200);
    const onBody = (await on.json()) as {
      binding: { consentState: string; consentSource: string };
    };
    expect(onBody.binding.consentState).toBe("granted");
    expect(onBody.binding.consentSource).toBe("checkbox");
  });
});

import { Authenticator } from "@app/lib/auth";
import {
  addWhatsAppPhoneBinding,
  applyWhatsAppStop,
  setWhatsAppToggleForCurrentUser,
} from "@app/lib/whatsapp/phone_bindings";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import type { WhatsAppPhoneBindingType } from "@app/types/whatsapp";
import { describe, expect, it } from "vitest";

/**
 * Consent state + source (ticket #460, decision #427, CONTEXT.md
 * "Consent"): the teammate's own in-product toggle is the preferred consent
 * source; an admin attestation is the accepted fallback; STOP revokes
 * consent globally, syncs the toggle off, and locks the binding. DB-backed.
 */

describe("consent + source", () => {
  it("records an admin attestation as granted consent with its source", async () => {
    const { adminAuth, member } = await makeWorkspaceWithUsers();

    const added = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    expect(added.isOk()).toBe(true);
    if (added.isOk()) {
      expect(added.value.consentState).toBe("granted");
      expect(added.value.consentSource).toBe("admin_attestation");
      expect(added.value.whatsappEnabled).toBe(true);
    }
  });

  it("the teammate's own toggle grants consent with the checkbox source", async () => {
    const { adminAuth, member, memberAuth } = await makeWorkspaceWithUsers();
    const added = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    if (!added.isOk()) {
      throw new Error("fixture failed");
    }

    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: true,
    });

    expect(toggled.isOk()).toBe(true);
    if (toggled.isOk()) {
      expect(toggled.value.consentState).toBe("granted");
      expect(toggled.value.consentSource).toBe("checkbox");
      expect(toggled.value.whatsappEnabled).toBe(true);
    }
  });

  it("the teammate's own toggle off revokes consent (the glossary's mute path)", async () => {
    const { adminAuth, member, memberAuth } = await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: false,
    });

    expect(toggled.isOk()).toBe(true);
    if (toggled.isOk()) {
      expect(toggled.value.consentState).toBe("revoked");
      expect(toggled.value.consentSource).toBe("user_toggle");
      expect(toggled.value.whatsappEnabled).toBe(false);
    }
  });

  it("a user without a binding cannot toggle", async () => {
    const { memberAuth } = await makeWorkspaceWithUsers();

    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: true,
    });

    expect(toggled.isErr()).toBe(true);
    if (toggled.isErr()) {
      expect(toggled.error.code).toBe("not_found");
    }
  });
});

describe("STOP (inbound consent revocation)", () => {
  it("revokes consent, syncs the toggle off, and lands the number on the STOP list", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "+919876543210", // plus form — the wa_id compares bare
      consentSource: "admin_attestation",
    });

    const applied = await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });

    expect(applied).toBe(true);

    const bindings = await listForAssertions(adminAuth);
    expect(bindings).toHaveLength(1);
    const binding = bindings[0];
    expect(binding.consentState).toBe("revoked");
    expect(binding.consentSource).toBe("stop_inbound");
    expect(binding.stoppedAt).not.toBeNull();
    expect(binding.whatsappEnabled).toBe(false);
  });

  it("is idempotent — a repeat STOP leaves the first stoppedAt in place", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });
    const afterFirst = await listForAssertions(adminAuth);
    const firstStoppedAt = afterFirst[0].stoppedAt;

    await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });
    const afterSecond = await listForAssertions(adminAuth);

    expect(afterSecond[0].stoppedAt).toBe(firstStoppedAt);
  });

  it("locks the binding — the teammate's toggle cannot re-enable after STOP", async () => {
    const { adminAuth, member, memberAuth, workspace } =
      await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });

    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: true,
    });

    expect(toggled.isErr()).toBe(true);
    if (toggled.isErr()) {
      expect(toggled.error.code).toBe("stopped_binding");
    }
  });

  it("a mute on a STOP-ed binding is a no-op — the stop_inbound provenance survives (gap 3)", async () => {
    const { adminAuth, member, memberAuth, workspace } =
      await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });
    const before = (await listForAssertions(adminAuth))[0];
    expect(before.consentSource).toBe("stop_inbound");

    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: false,
    });

    expect(toggled.isOk()).toBe(true);
    const after = (await listForAssertions(adminAuth))[0];
    expect(after.consentSource).toBe("stop_inbound");
    expect(after.consentState).toBe("revoked");
    expect(after.whatsappEnabled).toBe(false);
    expect(after.stoppedAt).toBe(before.stoppedAt);
  });

  it("ignores an unknown number (no binding -> no effect, never a reply)", async () => {
    const { workspace } = await makeWorkspaceWithUsers();

    const applied = await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "910000000000",
      source: "stop_inbound",
    });

    expect(applied).toBe(false);
  });

  it("honors the transcribed-audio seam (F5: STOP via voice note)", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const applied = await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "transcribed_stop",
    });

    expect(applied).toBe(true);
    const bindings = await listForAssertions(adminAuth);
    expect(bindings[0].consentState).toBe("revoked");
    expect(bindings[0].consentSource).toBe("transcribed_stop");
    expect(bindings[0].stoppedAt).not.toBeNull();
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function listForAssertions(
  adminAuth: Authenticator
): Promise<WhatsAppPhoneBindingType[]> {
  const { listWhatsAppPhoneBindings } = await import(
    "@app/lib/whatsapp/phone_bindings"
  );
  return listWhatsAppPhoneBindings(adminAuth);
}

async function makeWorkspaceWithUsers(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  memberAuth: Authenticator;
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
  const memberAuth = await Authenticator.fromUserIdAndWorkspaceId(
    member.sId,
    workspace.sId
  );

  return { workspace, adminAuth, memberAuth, member };
}

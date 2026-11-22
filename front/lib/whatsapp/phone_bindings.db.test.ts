import { Authenticator } from "@app/lib/auth";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import {
  addWhatsAppPhoneBinding,
  applyWhatsAppStop,
  listWhatsAppPhoneBindings,
  removeWhatsAppPhoneBinding,
  updateWhatsAppPhoneBindingNumber,
} from "@app/lib/whatsapp/phone_bindings";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { describe, expect, it } from "vitest";

/**
 * Phone Binding lifecycle (ticket #460, decision #427, CONTEXT.md
 * "Phone Binding"): the workspace admin enters teammates' numbers,
 * E.164-normalized through WA-1's phone.ts (stored bare), duplicates and
 * malformed numbers rejected with guidance. DB-backed: the state machines
 * under test are the stored ones.
 *
 * Naming: `.db.test.ts` files run under the MAIN vitest lane (live test DB,
 * vite.globalSetup.ts recipe) and are excluded from the DB-free WhatsApp
 * lane (vitest.whatsapp.config.mjs).
 */

describe("addWhatsAppPhoneBinding", () => {
  it("stores the normalized number for a workspace member with pending consent", async () => {
    const { adminAuth, member } = await makeWorkspaceWithUsers();

    const result = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "+91 98765 43210", // presentation separators must not survive
      consentSource: null,
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.phone).toBe("919876543210"); // stored bare, no "+"
    expect(result.value.consentState).toBe("pending");
    expect(result.value.consentSource).toBeNull();
    expect(result.value.whatsappEnabled).toBe(false);
    expect(result.value.verifiedAt).toBeNull();
    expect(result.value.stoppedAt).toBeNull();
    expect(result.value.lastDeliveryError).toBeNull();
  });

  it("rejects a malformed number with guidance", async () => {
    const { adminAuth, member } = await makeWorkspaceWithUsers();

    const result = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "98765", // too short — not E.164
      consentSource: null,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.code).toBe("invalid_phone_number");
    expect(result.error.message).toMatch(/E\.164/i);
  });

  it("rejects a duplicate number in the workspace with guidance naming the holder", async () => {
    const { adminAuth, admin, member, otherMember } =
      await makeWorkspaceWithUsers();

    const first = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    expect(first.isOk()).toBe(true);

    const duplicate = await addWhatsAppPhoneBinding(adminAuth, {
      userId: otherMember.sId,
      phoneNumber: "+919876543210", // same number, plus-form
      consentSource: null,
    });

    expect(duplicate.isErr()).toBe(true);
    if (duplicate.isOk()) {
      return;
    }
    expect(duplicate.error.code).toBe("duplicate_phone");
    expect(duplicate.error.message).toMatch(/919876543210/);
    // The guidance names the user already holding the number.
    expect(duplicate.error.message).toMatch(
      new RegExp(member.email.split("@")[0])
    );
    expect(admin.sId).toBeTruthy();
  });

  it("rejects a second number for a user who already has one, with guidance", async () => {
    const { adminAuth, member } = await makeWorkspaceWithUsers();

    const first = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    expect(first.isOk()).toBe(true);

    const second = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "918123456789",
      consentSource: null,
    });

    expect(second.isErr()).toBe(true);
    if (second.isOk()) {
      return;
    }
    expect(second.error.code).toBe("duplicate_user");
    expect(second.error.message).toMatch(/already has a Phone Binding/i);
  });

  it("refuses non-admin callers", async () => {
    const { adminAuth, memberAuth, member } = await makeWorkspaceWithUsers();
    expect(adminAuth.isAdmin()).toBe(true);

    const result = await addWhatsAppPhoneBinding(memberAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.code).toBe("not_admin");
  });

  it("clears a stale delivery flag when the number is edited (the flag described the old number)", async () => {
    const { adminAuth, member } = await makeWorkspaceWithUsers();
    const added = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    expect(added.isOk()).toBe(true);
    if (!added.isOk()) {
      throw new Error("fixture failed");
    }
    // Seed a failure flag directly (the processor owns the flag's writes; the
    // edit behavior under test is the resource's).
    const binding = await WhatsAppPhoneBindingResource.fetchByPhone(
      adminAuth,
      "919876543210"
    );
    if (!binding) {
      throw new Error("binding missing");
    }
    await binding.recordDeliveryFailure({
      code: 131026,
      message:
        "Delivery failed (131026): this number does not appear to be on WhatsApp.",
    });
    expect(
      (await listWhatsAppPhoneBindings(adminAuth))[0].lastDeliveryError
    ).not.toBeNull();

    const edited = await updateWhatsAppPhoneBindingNumber(adminAuth, {
      bindingId: added.value.sId,
      phoneNumber: "918123456789",
    });

    expect(edited.isOk()).toBe(true);
    const after = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(after.phone).toBe("918123456789");
    expect(after.lastDeliveryError).toBeNull();
  });
});

// ─── the STOP lock (a stopped number stays locked — gap 1) ───────────────────

describe("the STOP lock across remove/re-add", () => {
  it("refuses re-adding a number whose prior binding sent STOP, even after removal", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    const added = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    expect(added.isOk()).toBe(true);
    if (!added.isOk()) {
      throw new Error("fixture failed");
    }
    const stopped = await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });
    expect(stopped).toBe(true);
    const removed = await removeWhatsAppPhoneBinding(adminAuth, {
      bindingId: added.value.sId,
    });
    expect(removed.isOk()).toBe(true);

    // The number is off the live list now — re-adding it must still refuse:
    // the STOP decision is the teammate's, not the workspace's.
    const reAdded = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    expect(reAdded.isErr()).toBe(true);
    if (reAdded.isOk()) {
      return;
    }
    expect(reAdded.error.code).toBe("stopped_binding");
    expect(reAdded.error.message).toMatch(/STOP/i);
  });

  it("refuses re-adding a stopped number for a DIFFERENT teammate", async () => {
    const { adminAuth, member, otherMember, workspace } =
      await makeWorkspaceWithUsers();
    const added = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    expect(added.isOk()).toBe(true);
    if (!added.isOk()) {
      throw new Error("fixture failed");
    }
    await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });
    await removeWhatsAppPhoneBinding(adminAuth, {
      bindingId: added.value.sId,
    });

    const reAdded = await addWhatsAppPhoneBinding(adminAuth, {
      userId: otherMember.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    expect(reAdded.isErr()).toBe(true);
    if (reAdded.isOk()) {
      return;
    }
    expect(reAdded.error.code).toBe("stopped_binding");
  });

  it("refuses editing a binding's number onto a previously-stopped number", async () => {
    const { adminAuth, member, otherMember, workspace } =
      await makeWorkspaceWithUsers();
    const stoppedHolder = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    expect(stoppedHolder.isOk()).toBe(true);
    if (!stoppedHolder.isOk()) {
      throw new Error("fixture failed");
    }
    await applyWhatsAppStop({
      workspace: { sId: workspace.sId, id: workspace.id },
      waId: "919876543210",
      source: "stop_inbound",
    });
    await removeWhatsAppPhoneBinding(adminAuth, {
      bindingId: stoppedHolder.value.sId,
    });

    const survivor = await addWhatsAppPhoneBinding(adminAuth, {
      userId: otherMember.sId,
      phoneNumber: "918123456789",
      consentSource: "admin_attestation",
    });
    expect(survivor.isOk()).toBe(true);
    if (!survivor.isOk()) {
      throw new Error("fixture failed");
    }

    const edited = await updateWhatsAppPhoneBindingNumber(adminAuth, {
      bindingId: survivor.value.sId,
      phoneNumber: "919876543210", // the previously-stopped number
    });
    expect(edited.isErr()).toBe(true);
    if (edited.isOk()) {
      return;
    }
    expect(edited.error.code).toBe("stopped_binding");
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function makeWorkspaceWithUsers(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  memberAuth: Authenticator;
  admin: Awaited<ReturnType<typeof UserFactory.basic>>;
  member: Awaited<ReturnType<typeof UserFactory.basic>>;
  otherMember: Awaited<ReturnType<typeof UserFactory.basic>>;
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

  const otherMember = await UserFactory.basic();
  await MembershipFactory.associate(workspace, otherMember, { role: "user" });

  return {
    workspace,
    adminAuth,
    memberAuth,
    admin,
    member,
    otherMember,
  };
}

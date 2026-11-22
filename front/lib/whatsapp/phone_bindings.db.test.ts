import { Authenticator } from "@app/lib/auth";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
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

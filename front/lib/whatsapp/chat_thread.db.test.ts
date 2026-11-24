import { createConversation } from "@app/lib/api/assistant/conversation";
import { Authenticator } from "@app/lib/auth";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { UniqueConstraintError } from "sequelize";
import { describe, expect, it, vi } from "vitest";

/**
 * The conversation cache + window + Re-opener bookkeeping store (ticket
 * #462): one row per sender (the Slack thread-cache precedent,
 * SlackChatBotMessageModel). Fixed instants only — no wall clock. Setup and
 * assertions go through resources and the lib API, never models (TEST5) —
 * the one exception is a refused insert, injected on the resource's own
 * model handle.
 */

const HOUR_MS = 60 * 60 * 1000;
// Mon, 23 Nov 2026, 10:00:00 UTC.
const T0_MS = Date.UTC(2026, 10, 23, 10, 0, 0);

describe("WhatsAppChatThreadResource", () => {
  it("round-trips a sender's thread by its binding", async () => {
    const { auth, bindingModelId, memberModelId, conversationModelId } =
      await makeSenderWithConversation();

    const created = await WhatsAppChatThreadResource.makeNew(auth, {
      bindingModelId,
      userModelId: memberModelId,
      conversationModelId,
      agentConfigurationId: "agent_a",
      lastInboundAt: new Date(T0_MS),
      lastInboundWamid: "wamid.1",
    });
    expect(created.isOk()).toBe(true);

    const thread = await WhatsAppChatThreadResource.fetchByBindingModelId(
      auth,
      bindingModelId
    );

    expect(thread?.conversationId).toBe(conversationModelId);
    // The thread carries its sender (the binding's user).
    expect(thread?.userId).toBe(memberModelId);
    expect(thread?.agentConfigurationId).toBe("agent_a");
    expect(thread?.lastInboundAt.getTime()).toBe(T0_MS);
    expect(thread?.lastInboundWamid).toBe("wamid.1");
    expect(thread?.reopenerCount).toBe(0);
    expect(thread?.lastReopenerAt).toBeNull();
  });

  it("answers null for a sender with no thread", async () => {
    const { auth, bindingModelId } = await makeSenderWithConversation();

    await expect(
      WhatsAppChatThreadResource.fetchByBindingModelId(auth, bindingModelId)
    ).resolves.toBeNull();
  });

  it("advances the last inbound only for a NEWER message, and resets the Re-opener streak only then", async () => {
    const { auth, bindingModelId, threadModelId } =
      await makeSenderWithThread();
    // A Re-opener went out, so the sender is mid-streak.
    await WhatsAppChatThreadResource.claimReopener(auth, {
      threadModelId,
      now: new Date(T0_MS + 25 * HOUR_MS),
    });

    // A redelivered OLDER event (Meta retries webhooks): the window anchor
    // must not move back, and this is not the teammate coming back.
    const thread = await fetchThread(auth, bindingModelId);
    await thread.recordInbound({
      lastInboundAt: new Date(T0_MS - HOUR_MS),
      lastInboundWamid: "wamid.older",
    });
    const afterOld = await fetchThread(auth, bindingModelId);
    expect(afterOld.lastInboundAt.getTime()).toBe(T0_MS);
    expect(afterOld.lastInboundWamid).toBe("wamid.1");
    expect(afterOld.reopenerCount).toBe(1);

    // The same message again (duplicate): also not newer.
    await afterOld.recordInbound({
      lastInboundAt: new Date(T0_MS),
      lastInboundWamid: "wamid.1",
    });
    const afterDuplicate = await fetchThread(auth, bindingModelId);
    expect(afterDuplicate.reopenerCount).toBe(1);

    // A genuinely new message: the anchor moves and the streak resets.
    await afterDuplicate.recordInbound({
      lastInboundAt: new Date(T0_MS + 30 * HOUR_MS),
      lastInboundWamid: "wamid.2",
    });
    const afterNew = await fetchThread(auth, bindingModelId);
    expect(afterNew.lastInboundAt.getTime()).toBe(T0_MS + 30 * HOUR_MS);
    expect(afterNew.lastInboundWamid).toBe("wamid.2");
    expect(afterNew.reopenerCount).toBe(0);
    expect(afterNew.lastReopenerAt).toBeNull();
  });

  it("claims Re-openers under the caps: one per 24h, stop after 2, reset by a new inbound", async () => {
    const { auth, bindingModelId, threadModelId } =
      await makeSenderWithThread();

    // 1st: allowed (none sent yet).
    const firstAtMs = T0_MS + 25 * HOUR_MS;
    await expect(
      WhatsAppChatThreadResource.claimReopener(auth, {
        threadModelId,
        now: new Date(firstAtMs),
      })
    ).resolves.toBe(true);
    const afterFirst = await fetchThread(auth, bindingModelId);
    expect(afterFirst.reopenerCount).toBe(1);
    expect(afterFirst.lastReopenerAt?.getTime()).toBe(firstAtMs);

    // Inside 24h of the first: refused, and nothing is consumed.
    await expect(
      WhatsAppChatThreadResource.claimReopener(auth, {
        threadModelId,
        now: new Date(firstAtMs + 23 * HOUR_MS),
      })
    ).resolves.toBe(false);
    expect((await fetchThread(auth, bindingModelId)).reopenerCount).toBe(1);

    // Exactly 24h later: the 2nd (and last) is allowed.
    const secondAtMs = firstAtMs + 24 * HOUR_MS;
    await expect(
      WhatsAppChatThreadResource.claimReopener(auth, {
        threadModelId,
        now: new Date(secondAtMs),
      })
    ).resolves.toBe(true);
    expect((await fetchThread(auth, bindingModelId)).reopenerCount).toBe(2);

    // However long the silence lasts now: stopped.
    await expect(
      WhatsAppChatThreadResource.claimReopener(auth, {
        threadModelId,
        now: new Date(secondAtMs + 10 * 24 * HOUR_MS),
      })
    ).resolves.toBe(false);
    expect((await fetchThread(auth, bindingModelId)).reopenerCount).toBe(2);

    // The teammate replies: the streak resets and a Re-opener is possible again.
    const backAtMs = secondAtMs + 11 * 24 * HOUR_MS;
    await (await fetchThread(auth, bindingModelId)).recordInbound({
      lastInboundAt: new Date(backAtMs),
      lastInboundWamid: "wamid.back",
    });
    await expect(
      WhatsAppChatThreadResource.claimReopener(auth, {
        threadModelId,
        now: new Date(backAtMs + 25 * HOUR_MS),
      })
    ).resolves.toBe(true);
  });

  it("moves the thread to a new conversation with a new agent", async () => {
    const { auth, bindingModelId, thread } = await makeSenderWithThread();
    const next = await createConversation(auth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });

    await thread.startConversation({
      conversationModelId: next.id,
      agentConfigurationId: "agent_b",
    });

    const moved = await fetchThread(auth, bindingModelId);
    expect(moved.conversationId).toBe(next.id);
    expect(moved.agentConfigurationId).toBe("agent_b");
  });

  it("answers the EXISTING thread when a first-message race loses the one-thread-per-binding index", async () => {
    const { auth, bindingModelId, thread } = await makeSenderWithThread();
    // The sender's thread exists already (another inbound created it a moment
    // earlier), so this insert is refused by the index. Stood in for: a REAL
    // unique violation would poison the test transaction before the
    // recovery's read could run.
    vi.spyOn(WhatsAppChatThreadResource.model, "create").mockRejectedValueOnce(
      new UniqueConstraintError(
        new Error(
          'duplicate key value violates unique constraint "whatsapp_chat_threads_workspace_binding_idx"'
        )
      )
    );

    const raced = await WhatsAppChatThreadResource.makeNew(auth, {
      bindingModelId,
      // The thread carries its sender (the binding's user).
      userModelId: thread.userId,
      conversationModelId: thread.conversationId + 1,
      agentConfigurationId: "agent_a",
      lastInboundAt: new Date(T0_MS),
      lastInboundWamid: "wamid.2",
    });

    // The winner's thread — the caller continues that one.
    expect(raced.isOk()).toBe(true);
    if (raced.isErr()) {
      return;
    }
    expect(raced.value.id).toBe(thread.id);
    expect(raced.value.lastInboundWamid).toBe("wamid.1");
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function fetchThread(
  auth: Authenticator,
  bindingModelId: number
): Promise<WhatsAppChatThreadResource> {
  const thread = await WhatsAppChatThreadResource.fetchByBindingModelId(
    auth,
    bindingModelId
  );
  if (!thread) {
    throw new Error("thread not found");
  }
  return thread;
}

/**
 * A workspace with an admin, a teammate bound to a WhatsApp number
 * (consented by admin attestation), and `auth` = the TEAMMATE's
 * Authenticator — the identity a WhatsApp inbound is handled as.
 */
async function makeSenderWithConversation(): Promise<{
  workspace: WorkspaceType;
  auth: Authenticator;
  bindingModelId: number;
  /** The teammate's model id — the thread's `userId`. */
  memberModelId: number;
  conversationModelId: number;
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
  const auth = await Authenticator.fromUserIdAndWorkspaceId(
    member.sId,
    workspace.sId
  );

  const binding = await addWhatsAppPhoneBinding(adminAuth, {
    userId: member.sId,
    phoneNumber: "919876543210",
    consentSource: "admin_attestation",
  });
  if (binding.isErr()) {
    throw new Error(`binding setup failed: ${binding.error.message}`);
  }
  const bindingResource =
    await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
      workspace.id,
      member.id
    );
  if (!bindingResource) {
    throw new Error("binding not found after creation");
  }

  const conversation = await createConversation(auth, {
    title: null,
    visibility: "unlisted",
    spaceId: null,
  });

  return {
    workspace,
    auth,
    bindingModelId: bindingResource.id,
    memberModelId: member.id,
    conversationModelId: conversation.id,
  };
}

/** {@link makeSenderWithConversation}, plus a cached thread on one conversation. */
async function makeSenderWithThread(): Promise<{
  auth: Authenticator;
  bindingModelId: number;
  conversationModelId: number;
  thread: WhatsAppChatThreadResource;
  threadModelId: number;
}> {
  const base = await makeSenderWithConversation();
  const created = await WhatsAppChatThreadResource.makeNew(base.auth, {
    bindingModelId: base.bindingModelId,
    userModelId: base.memberModelId,
    conversationModelId: base.conversationModelId,
    agentConfigurationId: "agent_a",
    lastInboundAt: new Date(T0_MS),
    lastInboundWamid: "wamid.1",
  });
  if (created.isErr()) {
    throw new Error(`thread setup failed: ${created.error.message}`);
  }
  return {
    auth: base.auth,
    bindingModelId: base.bindingModelId,
    conversationModelId: base.conversationModelId,
    thread: created.value,
    threadModelId: created.value.id,
  };
}

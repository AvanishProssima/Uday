import apiConfig from "@app/lib/api/config";
import { Authenticator } from "@app/lib/auth";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { honoApp } from "@front-api/app";
import { describe, expect, it } from "vitest";

/**
 * The internal events ingest route (ticket #460): bearer-secret auth (the
 * connectors forwarder is the only caller) and the STOP message event
 * applied through HTTP — consent revoked, toggle synced, STOP list set.
 * The "delivered" verification leg is covered at the processor seam
 * (event_processor.db.test.ts); this suite locks the route's contract.
 */

const SECRET = apiConfig.getConnectorsAPIConfig().webhookSecret;
const CONNECTED_PHONE_NUMBER_ID = "109876543210987";

async function makeConnectedWorkspaceWithBinding(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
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

  const connection = await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_test",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    displayPhoneNumber: null,
    verifiedName: null,
    oauthConnectionId: "con_test",
    catalogState: [],
  });
  expect(connection.isOk()).toBe(true);

  const added = await addWhatsAppPhoneBinding(adminAuth, {
    userId: member.sId,
    phoneNumber: "919876543210",
    consentSource: "admin_attestation",
  });
  expect(added.isOk()).toBe(true);

  return { workspace, adminAuth };
}

function stopEvent() {
  return {
    kind: "message",
    eventId: "wamid_in_stop_1",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    wamid: "wamid_in_stop_1",
    waId: "919876543210",
    type: "text",
    timestamp: "1749416500",
    text: "STOP",
  };
}

function postEvents(body: unknown, auth?: string) {
  return honoApp.request("/api/whatsapp/events", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(auth !== undefined ? { Authorization: auth } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/whatsapp/events", () => {
  it("answers 200 on GET (the forwarder's reachability probe)", async () => {
    const response = await honoApp.request("/api/whatsapp/events");
    expect(response.status).toBe(200);
  });

  it("refuses a missing or wrong bearer secret (401)", async () => {
    const noAuth = await postEvents({ events: [stopEvent()] });
    expect(noAuth.status).toBe(401);

    const wrongAuth = await postEvents(
      { events: [stopEvent()] },
      "Bearer wrong-secret"
    );
    expect(wrongAuth.status).toBe(401);
  });

  it("rejects a malformed batch (400)", async () => {
    const response = await postEvents(
      { events: [{ nonsense: true }] },
      `Bearer ${SECRET}`
    );
    expect(response.status).toBe(400);
  });

  it("applies a STOP message event: consent revoked + toggle synced + stopped", async () => {
    const { workspace, adminAuth } = await makeConnectedWorkspaceWithBinding();

    const response = await postEvents(
      { events: [stopEvent()] },
      `Bearer ${SECRET}`
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      applied: number;
      ignored: number;
    };
    expect(body.applied).toBe(1);
    expect(body.ignored).toBe(0);

    const bindings = await (
      await import("@app/lib/whatsapp/phone_bindings")
    ).listWhatsAppPhoneBindings(adminAuth);
    const binding = bindings.find((b) => b.phone === "919876543210");
    if (!binding) {
      throw new Error("binding missing");
    }
    expect(binding.consentState).toBe("revoked");
    expect(binding.consentSource).toBe("stop_inbound");
    expect(binding.stoppedAt).not.toBeNull();
    expect(binding.whatsappEnabled).toBe(false);
    void workspace;
  });

  it("counts events that cannot bind as ignored (200, honest accounting)", async () => {
    await makeConnectedWorkspaceWithBinding();

    const response = await postEvents(
      {
        events: [
          {
            kind: "status",
            eventId: "wamid_out_x:delivered:t",
            phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
            wamid: "wamid_out_x",
            waId: "910000000000", // no binding for this number
            status: "delivered",
            timestamp: "1749416400",
          },
        ],
      },
      `Bearer ${SECRET}`
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      applied: number;
      ignored: number;
    };
    expect(body.applied).toBe(0);
    expect(body.ignored).toBe(1);
  });
});

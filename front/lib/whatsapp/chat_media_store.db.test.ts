import { createConversation } from "@app/lib/api/assistant/conversation";
import { Authenticator } from "@app/lib/auth";
import { FileResource } from "@app/lib/resources/file_resource";
import { transcribeFile } from "@app/lib/utils/transcribe_service";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { Ok } from "@app/types/shared/result";
import type { WorkspaceType } from "@app/types/user";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { storeInboundWhatsAppMedia } from "./chat_media_store";

// Inbound media, the storing half (ticket #462): a fetched voice note or
// document becomes a conversation file the agent reads like any attachment,
// and a voice note's transcript is read back for the consent boundary
// (probe finding F5). Storage is the globally-registered in-memory mock.

// A managed transcription key, so the upload pipeline transcribes.
vi.mock("@app/types/api/credentials", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@app/types/api/credentials")>();
  return {
    ...mod,
    udayManagedServiceCredentials: () => ({
      ...mod.udayManagedServiceCredentials(),
      ELEVENLABS_API_KEY: "test-elevenlabs-key",
    }),
  };
});

// The transcriber: answers a transcript, and counts its calls.
vi.mock("@app/lib/utils/transcribe_service", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@app/lib/utils/transcribe_service")>();
  return {
    ...mod,
    transcribeFile: vi.fn(async () => new Ok("Stop.")),
  };
});

async function makeConversationOwner(): Promise<{
  workspace: WorkspaceType;
  auth: Authenticator;
}> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  const member = await UserFactory.basic();
  await MembershipFactory.associate(workspace, member, { role: "user" });
  const auth = await Authenticator.fromUserIdAndWorkspaceId(
    member.sId,
    workspace.sId
  );
  return { workspace, auth };
}

describe("storeInboundWhatsAppMedia", () => {
  beforeEach(() => {
    fileStorageMock.reset();
    vi.mocked(transcribeFile).mockClear();
  });

  afterEach(() => {
    fileStorageMock.reset();
  });

  it("stores a document as a conversation file, named after Meta's filename — no transcript", async () => {
    const { auth } = await makeConversationOwner();
    const conversation = await createConversation(auth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });

    const stored = await storeInboundWhatsAppMedia({
      auth,
      conversation,
      mediaKind: "document",
      fetched: {
        kind: "fetched",
        contentType: "application/pdf",
        fileName: "GST certificate.pdf",
        bytes: Buffer.from("%PDF-1.4 test payload"),
        sha256: "abc=",
      },
    });

    expect(stored.isOk()).toBe(true);
    if (stored.isErr()) {
      return;
    }
    expect(stored.value.transcript).toBeNull();
    expect(stored.value.contentFragment.title).toBe("GST certificate.pdf");
    expect(vi.mocked(transcribeFile)).not.toHaveBeenCalled();

    const file = await FileResource.fetchById(
      auth,
      stored.value.contentFragment.fileId
    );
    expect(file?.contentType).toBe("application/pdf");
    expect(file?.fileName).toBe("GST certificate.pdf");
    expect(file?.useCase).toBe("conversation");
    expect(file?.isReady).toBe(true);
  });

  it("stores a photo as an inline-displayable image conversation file", async () => {
    const { auth } = await makeConversationOwner();
    const conversation = await createConversation(auth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });
    // A genuine image (the pipeline resizes it for display): generated with
    // the same library the pipeline uses, rather than a byte string from
    // memory that may not decode.
    const photo = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "#3366ff" },
    })
      .png()
      .toBuffer();
    // The mock discards streamed writes; the resize reads the STORED
    // original back, so stand in for it (as the processing suite does).
    fileStorageMock.setFileContent((path) =>
      path.endsWith("/original") ? photo : null
    );

    const stored = await storeInboundWhatsAppMedia({
      auth,
      conversation,
      mediaKind: "image",
      fetched: {
        kind: "fetched",
        contentType: "image/png",
        fileName: "photo.png",
        bytes: photo,
        sha256: null,
      },
    });

    expect(stored.isOk()).toBe(true);
    if (stored.isErr()) {
      return;
    }
    const file = await FileResource.fetchById(
      auth,
      stored.value.contentFragment.fileId
    );
    expect(file?.contentType).toBe("image/png");
    expect(file?.isReady).toBe(true);
    expect(stored.value.contentFragment.title).toBe("Photo");
    expect(stored.value.transcript).toBeNull();
  });

  it("stores a voice note and reads its transcript back — the audio is transcribed exactly once", async () => {
    const { auth } = await makeConversationOwner();
    const conversation = await createConversation(auth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });
    // The storage mock discards streamed writes: stand in for the transcript
    // the upload pipeline stored as the file's processed version.
    fileStorageMock.setFileContent((path) =>
      path.endsWith("/processed") ? "Stop." : null
    );

    const stored = await storeInboundWhatsAppMedia({
      auth,
      conversation,
      mediaKind: "voice_note",
      fetched: {
        kind: "fetched",
        contentType: "audio/ogg",
        fileName: "voice-note.ogg",
        bytes: Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]),
        sha256: null,
      },
    });

    expect(stored.isOk()).toBe(true);
    if (stored.isErr()) {
      return;
    }
    expect(stored.value.transcript).toBe("Stop.");
    expect(stored.value.contentFragment.title).toBe("Voice note");
    // Once, by the upload pipeline — never again for the consent check.
    expect(vi.mocked(transcribeFile)).toHaveBeenCalledTimes(1);
    const file = await FileResource.fetchById(
      auth,
      stored.value.contentFragment.fileId
    );
    expect(file?.contentType).toBe("audio/ogg");
  });

  it("answers a null transcript when none was stored (transcription unavailable), and still stores the audio", async () => {
    const { auth } = await makeConversationOwner();
    const conversation = await createConversation(auth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });

    const stored = await storeInboundWhatsAppMedia({
      auth,
      conversation,
      mediaKind: "voice_note",
      fetched: {
        kind: "fetched",
        contentType: "audio/ogg",
        fileName: "voice-note.ogg",
        bytes: Buffer.from([0x4f, 0x67, 0x67, 0x53]),
        sha256: null,
      },
    });

    expect(stored.isOk()).toBe(true);
    if (stored.isErr()) {
      return;
    }
    expect(stored.value.transcript).toBeNull();
  });
});

import { CREATE_CONTENT_MAX_BYTES } from "@app/lib/api/actions/servers/files/metadata";
import { createHandler } from "@app/lib/api/actions/servers/files/tools/create";
import {
  makeExtra,
  setupProjectConversation,
} from "@app/tests/utils/conversation_test_factories";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import assert from "assert";
import { beforeEach, describe, expect, it } from "vitest";

describe("createHandler", () => {
  beforeEach(() => {
    fileStorageMock.reset();
  });

  it("creates a new frame-typed file as a regular mount write", async () => {
    const { auth, conversation } = await setupProjectConversation();
    fileStorageMock.setFileExists(() => false);

    const result = await createHandler(
      {
        path: `conversation-${conversation.sId}/chart.tsx`,
        content: "export default function Chart() { return null; }",
        content_type: "application/vnd.dust.frame",
      },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    expect(result.value[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("Created"),
    });
    expect(fileStorageMock.saveFileCalls).toHaveLength(1);
    expect(fileStorageMock.saveFileCalls[0].contentType).toBe(
      "application/vnd.dust.frame"
    );
  });

  it("overwrites an existing frame file, preserving its content type", async () => {
    const { auth, conversation } = await setupProjectConversation();
    fileStorageMock.setFileMetadata(() => ({
      contentType: "application/vnd.dust.frame",
      size: "100",
    }));

    const result = await createHandler(
      {
        path: `conversation-${conversation.sId}/interactive.tsx`,
        content: "export default function App() { return null; }",
        content_type: "text/plain",
      },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    expect(result.value[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining(
        "interactive_content__publish_interactive_content_file"
      ),
    });

    // The mount object must keep the frame content type, not the incoming one.
    expect(fileStorageMock.saveFileCalls).toHaveLength(1);
    expect(fileStorageMock.saveFileCalls[0].contentType).toBe(
      "application/vnd.dust.frame"
    );
  });

  it("overwrites an existing frame file well over the generic 50 KB limit", async () => {
    const { auth, conversation } = await setupProjectConversation();
    fileStorageMock.setFileMetadata(() => ({
      contentType: "application/vnd.dust.frame",
      size: "100",
    }));
    const content = "x".repeat(CREATE_CONTENT_MAX_BYTES + 1);

    const result = await createHandler(
      {
        path: `conversation-${conversation.sId}/interactive.tsx`,
        content,
        content_type: "text/plain",
      },
      makeExtra(auth, conversation)
    );

    assert(result.isOk());
    expect(fileStorageMock.saveFileCalls).toHaveLength(1);
  });

  it("rejects binary content types with an actionable error and writes nothing", async () => {
    const { auth, conversation } = await setupProjectConversation();

    for (const contentType of [
      "image/png",
      "image/jpeg",
      "application/pdf",
      "application/octet-stream",
      "audio/mpeg",
      "video/mp4",
      "application/zip",
    ]) {
      fileStorageMock.reset();
      const result = await createHandler(
        {
          path: `conversation-${conversation.sId}/screenshot.png`,
          content: "a base64 or HTML payload pretending to be binary",
          content_type: contentType,
        },
        makeExtra(auth, conversation)
      );

      assert(result.isErr());
      expect(result.error.message).toContain("UTF-8 text");
      expect(result.error.message).toContain(contentType);
      expect(result.error.message).toMatch(/image|tool output|upload_from_url/);
      // Nothing may reach storage: a text write under a binary content type
      // produces an unreadable file (the broken-image bug class).
      expect(fileStorageMock.saveFileCalls).toHaveLength(0);
    }
  });

  it("accepts text-like content types: text/*, JSON, CSV, Dust internal types", async () => {
    const { auth, conversation } = await setupProjectConversation();
    fileStorageMock.setFileExists(() => false);

    for (const contentType of [
      "text/plain",
      "text/csv",
      "text/markdown",
      "text/html",
      "application/json",
      "application/xml",
      "application/vnd.dust.frame",
    ]) {
      fileStorageMock.reset();
      const result = await createHandler(
        {
          path: `conversation-${conversation.sId}/out.${contentType.includes("json") ? "json" : "txt"}`,
          content: "hello",
          content_type: contentType,
        },
        makeExtra(auth, conversation)
      );

      assert(result.isOk(), `expected ${contentType} to be accepted`);
    }
  });

  it("rejects a binary content type regardless of parameters or casing", async () => {
    const { auth, conversation } = await setupProjectConversation();

    for (const contentType of [
      "image/png; charset=binary",
      "IMAGE/PNG",
      "Application/Pdf",
    ]) {
      const result = await createHandler(
        {
          path: `conversation-${conversation.sId}/f.bin`,
          content: "x",
          content_type: contentType,
        },
        makeExtra(auth, conversation)
      );
      assert(result.isErr(), `expected ${contentType} to be rejected`);
      expect(fileStorageMock.saveFileCalls).toHaveLength(0);
    }

    // Parameters are stripped on the allow side too.
    const ok = await createHandler(
      {
        path: `conversation-${conversation.sId}/f.txt`,
        content: "x",
        content_type: "text/plain; charset=utf-8",
      },
      makeExtra(auth, conversation)
    );
    assert(ok.isOk());
  });
});

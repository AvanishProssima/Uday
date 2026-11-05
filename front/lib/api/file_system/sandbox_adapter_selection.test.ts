import { GCSSandboxMountAdapter } from "@app/lib/api/file_system/sandbox/gcs_sandbox_mount_adapter";
import { S3SandboxMountAdapter } from "@app/lib/api/file_system/sandbox/s3_sandbox_mount_adapter";
import type { FileSystemMount } from "@app/lib/api/file_system/types";
import { selectSandboxAdapter } from "@app/lib/api/file_system/uday_file_system";
import { describe, expect, it } from "vitest";

function conversationMount(): FileSystemMount {
  return {
    kind: "conversation",
    id: "conv1",
    scopedPrefix: "conversation-conv1",
    sandboxMountPoint: "/files/conversation-conv1",
    legacyPrefix: "conversation",
    legacySandboxMountPoint: "/files/conversation",
    permissions: { canRead: true, canWrite: true },
  };
}

describe("selectSandboxAdapter", () => {
  it("returns the S3 mount adapter on S3 storage deployments", () => {
    const adapter = selectSandboxAdapter({
      workspaceId: "w1",
      storageBackend: "s3",
      mounts: [conversationMount()],
    });

    expect(adapter).toBeInstanceOf(S3SandboxMountAdapter);
  });

  it("returns the GCS mount adapter on GCS storage deployments", () => {
    const adapter = selectSandboxAdapter({
      workspaceId: "w1",
      storageBackend: "gcs",
      mounts: [conversationMount()],
    });

    expect(adapter).toBeInstanceOf(GCSSandboxMountAdapter);
  });
});

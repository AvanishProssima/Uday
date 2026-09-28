import { S3FileSystemBackend } from "@app/lib/api/file_system/backends/s3_file_system_backend";
import { S3SandboxMountAdapter } from "@app/lib/api/file_system/sandbox/s3_sandbox_mount_adapter";
import type { FileSystemMount } from "@app/lib/api/file_system/types";
import { podSandboxOnlyMounts } from "@app/lib/api/sandbox/pod_mounts";
import { beforeAll, describe, expect, test } from "vitest";

function podMount(): FileSystemMount {
  return {
    kind: "pod",
    id: "spc1",
    scopedPrefix: "pod-spc1",
    sandboxMountPoint: "/files/pod-spc1",
    legacyPrefix: "project",
    legacySandboxMountPoint: "/files/pod",
    permissions: { canRead: true, canWrite: true },
  };
}

describe("S3FileSystemBackend.createSandboxAdapter wiring", () => {
  beforeAll(() => {
    process.env.DUST_PRIVATE_UPLOADS_BUCKET ??= "test-private-uploads";
  });

  test("the real pod mount set maps to per-target prefixes and session names, state replica filtered (E5)", () => {
    // Derived from the ACTUAL wiring (podSandboxOnlyMounts + the backend's
    // prefix mapping) rather than hand-built prefixes, so regressing a
    // prefix string — or un-filtering the state mount — fails here.
    const backend = new S3FileSystemBackend("ws1");
    const adapter = backend.createSandboxAdapter(
      [podMount()],
      podSandboxOnlyMounts({ sId: "spc1" })
    );

    if (!(adapter instanceof S3SandboxMountAdapter)) {
      throw new Error("expected an S3SandboxMountAdapter");
    }

    // E5 (#25) replica-mount disposition: the pod_state mount is FILTERED —
    // the state replica rides litestream's native s3 driver (db.ts), so an
    // S3-path pod carries no rw FUSE replica mount. (Until E4 the adapter
    // also mapped a pod_state_replica profile target; that profile is gone.)
    const targets = adapter.getTargets();
    expect(targets).toHaveLength(2);
    expect(targets.map((t) => t.s3Prefix)).toEqual([
      "w/ws1/pods/spc1/files",
      "w/ws1/pods/spc1/sandbox-functions",
    ]);
    expect(targets.map((t) => t.mountProfile)).toEqual([
      "workload",
      "workload",
    ]);
    // Published bundles are read-only.
    expect(targets.map((t) => t.readOnly)).toEqual([false, true]);
    // Each target names its own AssumeRole session (per-target blast radius).
    expect(targets.map((t) => t.nameTarget)).toEqual([
      { kind: "pod", id: "spc1" },
      { kind: "pod_sandbox_functions", id: "spc1" },
    ]);
    // The pod mount is the only one carrying a legacy symlink path.
    expect(targets.map((t) => t.legacySandboxMountPoint)).toEqual([
      "/files/pod",
      null,
    ]);
  });

  test("conversation mounts map to the conversation files prefix", () => {
    const backend = new S3FileSystemBackend("ws1");
    const adapter = backend.createSandboxAdapter([
      {
        kind: "conversation",
        id: "conv1",
        scopedPrefix: "conversation-conv1",
        sandboxMountPoint: "/files/conversation-conv1",
        legacyPrefix: "conversation",
        legacySandboxMountPoint: "/files/conversation",
        permissions: { canRead: true, canWrite: true },
      },
    ]);

    if (!(adapter instanceof S3SandboxMountAdapter)) {
      throw new Error("expected an S3SandboxMountAdapter");
    }

    const [target] = adapter.getTargets();
    expect(target.s3Prefix).toBe("w/ws1/conversations/conv1/files");
    expect(target.readOnly).toBe(false);
    expect(target.mountProfile).toBe("workload");
  });
});

describe("S3FileSystemBackend data plane (deferred)", () => {
  test("data-plane methods fail loudly as unwired rather than pretending", async () => {
    const backend = new S3FileSystemBackend("ws1");

    const listResult = await backend.list("conversation-conv1/");
    expect(listResult.isErr()).toBe(true);
    if (listResult.isOk()) {
      throw new Error("expected list to be unwired");
    }
    expect(listResult.error.message).toContain("not wired");

    const writeResult = await backend.write(
      "conversation-conv1/file.txt",
      "content",
      "text/plain"
    );
    expect(writeResult.isErr()).toBe(true);
    if (writeResult.isOk()) {
      throw new Error("expected write to be unwired");
    }
    expect(writeResult.error.message).toContain("not wired");
  });
});

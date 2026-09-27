import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import config from "@app/lib/api/config";
import {
  buildS3MountCommand,
  type S3MountTarget,
  S3SandboxMountAdapter,
} from "@app/lib/api/file_system/sandbox/s3_sandbox_mount_adapter";
import {
  type RootCommand,
  renderRootCommand,
} from "@app/lib/api/sandbox/root_command";
import { buildSandboxMountRoleSessionName } from "@app/lib/api/sandbox/s3/token";
import { Err, Ok } from "@app/types/shared/result";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const { mockMintSandboxMountSession, mockGetSandboxStorageMountRoleArn } =
  vi.hoisted(() => ({
    mockMintSandboxMountSession: vi.fn(),
    mockGetSandboxStorageMountRoleArn: vi.fn(),
  }));

vi.mock(import("@app/lib/api/sandbox/s3/token"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    mintSandboxMountSession: mockMintSandboxMountSession,
    getSandboxStorageMountRoleArn: mockGetSandboxStorageMountRoleArn,
  };
});

const TEST_ROLE_ARN =
  "arn:aws:iam::123456789012:role/prossima-prod-sandbox-storage-mount-role";
const TEST_KMS_KEY_ARN =
  "arn:aws:kms:ap-southeast-2:123456789012:key/test-foundation-key";

function workloadTarget(overrides: Partial<S3MountTarget> = {}): S3MountTarget {
  return {
    s3Prefix: "w/ws1/conversations/conv1/files",
    sandboxMountPoint: "/files/conversation-conv1",
    legacySandboxMountPoint: "/files/conversation",
    readOnly: false,
    mountProfile: "workload",
    nameTarget: { kind: "conversation", id: "conv1" },
    ...overrides,
  };
}

function successfulExec() {
  return new Ok({ exitCode: 0, stdout: "", stderr: "" });
}

function failedExec(exitCode: number, stderr: string) {
  return new Ok({ exitCode, stdout: "", stderr });
}

function getRootCommandCall(
  mock: { mock: { calls: unknown[][] } },
  callIndex: number
): string {
  return renderRootCommand(mock.mock.calls[callIndex][1] as RootCommand);
}

function getRootCommandOpts(
  mock: { mock: { calls: unknown[][] } },
  callIndex: number
): { stdin?: string; envVars?: Record<string, string> } {
  return mock.mock.calls[callIndex][2] as {
    stdin?: string;
    envVars?: Record<string, string>;
  };
}

function mintedSession() {
  return {
    accessKeyId: "ASIA-TEST-KEY",
    secretAccessKey: "test-secret",
    sessionToken: "test-session-token",
    expiration: new Date("2026-09-22T20:00:00.000Z"),
  };
}

describe("buildS3MountCommand", () => {
  test("workload profile mounts as root with --allow-other and permissive modes", () => {
    const command = renderRootCommand(
      buildS3MountCommand({
        bucket: "bucket-x",
        region: "ap-southeast-2",
        target: workloadTarget(),
      })
    );

    expect(command).toContain("/usr/bin/mount-s3");
    expect(command).toContain("bucket-x /files/conversation-conv1");
    expect(command).toContain("--prefix w/ws1/conversations/conv1/files/");
    expect(command).toContain("--region ap-southeast-2");
    expect(command).toContain("--allow-other");
    expect(command).toContain("--file-mode 666");
    expect(command).toContain("--dir-mode 777");
    expect(command).not.toContain("runuser");
    expect(command).not.toContain("--read-only");
  });

  test("workload profile adds --read-only for read-only targets", () => {
    const command = renderRootCommand(
      buildS3MountCommand({
        bucket: "bucket-x",
        region: "ap-southeast-2",
        target: workloadTarget({
          s3Prefix: "w/ws1/pods/spc1/sandbox-functions",
          sandboxMountPoint: "/sandbox-functions/pods/spc1",
          legacySandboxMountPoint: null,
          readOnly: true,
          nameTarget: { kind: "pod_sandbox_functions", id: "spc1" },
        }),
      })
    );

    expect(command).toContain("--read-only");
    expect(command).toContain("--prefix w/ws1/pods/spc1/sandbox-functions/");
  });

  test("pod_state_replica profile mounts as dust-state without --allow-other", () => {
    const command = renderRootCommand(
      buildS3MountCommand({
        bucket: "bucket-x",
        region: "ap-southeast-2",
        target: workloadTarget({
          s3Prefix: "w/ws1/pods/spc1/state",
          sandboxMountPoint: "/pod-state/replica",
          legacySandboxMountPoint: null,
          readOnly: false,
          mountProfile: "pod_state_replica",
          nameTarget: { kind: "pod_state", id: "spc1" },
        }),
      })
    );

    // Mounted as dust-state: FUSE denies every other uid without
    // --allow-other, which is what keeps the replica invisible to uid 1003.
    // runuser strips the environment, so the credential selection rides argv
    // (/usr/bin/env inside the runuser invocation) and points at the
    // dust-state-owned replica staging root.
    expect(command).toContain(
      "/usr/sbin/runuser -u dust-state -- /usr/bin/env " +
        "AWS_CONFIG_FILE=/run/dust-s3-sbx-state/aws-config " +
        "AWS_PROFILE=dust-sbx-mount-0 /usr/bin/mount-s3"
    );
    expect(command).not.toContain("--allow-other");
    expect(command).toContain("--file-mode 600");
    expect(command).toContain("--dir-mode 700");
    expect(command).toContain("bucket-x /pod-state/replica");
  });
});

describe("S3 sandbox mount adapter", () => {
  const auth = {
    getNonNullableWorkspace: () => ({ sId: "workspace-id" }),
  } as never;
  const image = {
    hasCapability: (capability: string) => capability === "s3fuse",
  } as never;
  const imageWithoutS3 = {
    hasCapability: (capability: string) => capability === "gcsfuse",
  } as never;

  beforeAll(() => {
    // Config reads used by the adapter (region, KMS override) and its tests.
    process.env.AWS_REGION ??= "ap-southeast-2";
    process.env.DUST_SANDBOX_STORAGE_KMS_KEY_ARN ??= TEST_KMS_KEY_ARN;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSandboxStorageMountRoleArn.mockResolvedValue(new Ok(TEST_ROLE_ARN));
    mockMintSandboxMountSession.mockResolvedValue(new Ok(mintedSession()));
  });

  function makeSandbox() {
    return {
      sId: "sandbox-id",
      execRoot: vi.fn().mockResolvedValue(successfulExec()),
      requestKill: vi.fn(),
    };
  }

  test("no s3fuse capability: setup and refreshCredential no-op with zero root execs", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const setupResult = await adapter.setup(
      auth,
      sandbox as never,
      imageWithoutS3
    );
    const refreshResult = await adapter.refreshCredential(
      auth,
      sandbox as never,
      imageWithoutS3
    );

    expect(setupResult.isOk()).toBe(true);
    expect(refreshResult.isOk()).toBe(true);
    expect(sandbox.execRoot).not.toHaveBeenCalled();
    expect(mockMintSandboxMountSession).not.toHaveBeenCalled();
  });

  test("setup happy path: staging, config, mount, verify, symlink sequence", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isOk()).toBe(true);
    expect(sandbox.requestKill).not.toHaveBeenCalled();

    // Sequence: [0] credentials dir, [1] creds stage, [2] config stage,
    // [3] mkdir, [4] mount-s3, [5] verify, [6] legacy symlink.
    expect(sandbox.execRoot).toHaveBeenCalledTimes(7);

    expect(getRootCommandCall(sandbox.execRoot, 0)).toBe(
      "/usr/bin/install -d -o root -g root -m 700 /run/dust-s3-sbx"
    );

    const credsStageCommand = getRootCommandCall(sandbox.execRoot, 1);
    expect(credsStageCommand).toContain(
      "mktemp /run/dust-s3-sbx/.stage.XXXXXX"
    );
    expect(credsStageCommand).toContain("/usr/bin/chmod 600");
    expect(credsStageCommand).toContain(
      '/usr/bin/mv -f -- "$tmp" /run/dust-s3-sbx/mount-0.json'
    );
    // The staged payload is the AWS credential_process JSON (Version 1) and
    // rides stdin, never argv.
    const credsStdin = getRootCommandOpts(sandbox.execRoot, 1).stdin;
    expect(credsStdin).toBeDefined();
    const creds = JSON.parse(credsStdin ?? "{}");
    expect(creds).toEqual({
      Version: 1,
      AccessKeyId: "ASIA-TEST-KEY",
      SecretAccessKey: "test-secret",
      SessionToken: "test-session-token",
      Expiration: "2026-09-22T20:00:00.000Z",
    });

    const configStdin = getRootCommandOpts(sandbox.execRoot, 2).stdin ?? "";
    expect(getRootCommandCall(sandbox.execRoot, 2)).toContain(
      '/usr/bin/mv -f -- "$tmp" /run/dust-s3-sbx/aws-config'
    );
    expect(configStdin).toContain("[profile dust-sbx-mount-0]");
    expect(configStdin).toContain("region = ap-southeast-2");
    expect(configStdin).toContain(
      "credential_process = /usr/bin/cat /run/dust-s3-sbx/mount-0.json"
    );

    expect(getRootCommandCall(sandbox.execRoot, 3)).toBe(
      "/usr/bin/mkdir -p /files/conversation-conv1"
    );

    const mountCommand = getRootCommandCall(sandbox.execRoot, 4);
    expect(mountCommand).toContain("/usr/bin/mount-s3");
    // The AWS_CONFIG_FILE/AWS_PROFILE pair selects the staged profile.
    expect(getRootCommandOpts(sandbox.execRoot, 4).envVars).toEqual({
      AWS_CONFIG_FILE: "/run/dust-s3-sbx/aws-config",
      AWS_PROFILE: "dust-sbx-mount-0",
    });

    const verifyCommand = getRootCommandCall(sandbox.execRoot, 5);
    expect(verifyCommand).toContain(
      "/usr/bin/grep -F ' /files/conversation-conv1 ' /proc/self/mountinfo"
    );
    expect(verifyCommand).toContain("/usr/bin/ls /files/conversation-conv1");

    expect(getRootCommandCall(sandbox.execRoot, 6)).toBe(
      "/usr/bin/ln -sfn /files/conversation-conv1 /files/conversation"
    );

    // Both staged payloads use the atomic writer. bash -n proves syntax
    // only — the E4 live catch showed the space-joined form passes bash -n
    // while being semantically dead (statements became trap arguments);
    // the EXECUTION regression below is the real gate.
    for (const index of [1, 2]) {
      expect(
        spawnSync("/bin/bash", [
          "-n",
          "-c",
          getRootCommandCall(sandbox.execRoot, index),
        ]).status
      ).toBe(0);
    }
  });

  test("atomic stage command joins with statement separators and EXECUTES (E4 live catch)", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);
    await adapter.setup(auth, sandbox as never, image);
    const credsStageCommand = getRootCommandCall(sandbox.execRoot, 1);

    // Regression pin: the pieces must be joined with "; " — a bare-space
    // join made every piece after `umask 077` ARGUMENTS to `trap` (the
    // shell died instantly under set -e, before the stdin payload arrived;
    // bash -n still passes that form, which is why this also EXECUTES below).
    expect(credsStageCommand).toContain(
      "; trap '/usr/bin/rm -f -- \"$tmp\"' EXIT"
    );
    expect(credsStageCommand).toContain(`' EXIT; /usr/bin/cat > "$tmp"`);
    expect(credsStageCommand).toContain(`"$tmp"; /usr/bin/chown`);
    // The head boundary needs its own pin: a space before `umask` degrades
    // silently — the following pieces become `set` positional args (exit 0)
    // — and the execution layer below stays green regardless (mktemp 600 +
    // the explicit chmod carry the modes), so only this pin catches it.
    expect(credsStageCommand).toContain("set -euo pipefail; umask 077; tmp=");
    expect(credsStageCommand).toContain("; trap - EXIT");

    // Execute a localized variant end-to-end: paths and ownership are
    // localized (the root/dust-state ownership is pinned by the string
    // assertions and the live battery), everything else is the real writer.
    const tmpRoot = fs.mkdtempSync(join(tmpdir(), "stage-regression-"));
    try {
      // Prefix-exact (trailing "/"): the replica root
      // /run/dust-s3-sbx-state contains the workload root as a substring —
      // a bare replaceAll would silently rewrite replica paths if this
      // test ever grows a second target. The containment assert keeps the
      // chown surgery self-verifying (a no-op replace would otherwise
      // surface as a misattributed failure inside bash).
      expect(credsStageCommand).toContain("/usr/bin/chown root:root");
      const local = credsStageCommand
        .replaceAll("/run/dust-s3-sbx/", `${tmpRoot}/`)
        .replace(
          "/usr/bin/chown root:root",
          '/usr/bin/chown "$(id -u):$(id -g)"'
        );
      const payload = JSON.stringify({ probe: true });
      const res = spawnSync("/bin/bash", ["-c", local], {
        encoding: "utf8",
        input: payload,
      });
      expect(res.status).toBe(0);
      expect(res.stderr).toBe("");
      const dest = join(tmpRoot, "mount-0.json");
      expect(fs.readFileSync(dest, "utf8")).toBe(payload);
      expect((fs.statSync(dest).mode & 0o777).toString(8)).toBe("600");
      expect(
        fs.readdirSync(tmpRoot).filter((f) => f.startsWith(".stage"))
      ).toEqual([]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("setup mints one prefix-scoped session per target with the E1 inputs", async () => {
    const sandbox = makeSandbox();
    const target = workloadTarget({
      readOnly: true,
      nameTarget: { kind: "pod_sandbox_functions", id: "spc1" },
    });
    const adapter = new S3SandboxMountAdapter("bucket-x", [target]);

    await adapter.setup(auth, sandbox as never, image);

    expect(mockMintSandboxMountSession).toHaveBeenCalledTimes(1);
    expect(mockMintSandboxMountSession).toHaveBeenCalledWith({
      roleArn: TEST_ROLE_ARN,
      bucket: "bucket-x",
      prefixes: [{ prefix: target.s3Prefix, readOnly: true }],
      kmsKeyArn: TEST_KMS_KEY_ARN,
      roleSessionName: buildSandboxMountRoleSessionName({
        workspaceId: "workspace-id",
        target: { kind: "pod_sandbox_functions", id: "spc1" },
      }),
    });
  });

  test("sessionDurationSeconds override reaches the mint (chained-battery cap, E4)", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter(
      "bucket-x",
      [workloadTarget()],
      900
    );

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isOk()).toBe(true);
    expect(mockMintSandboxMountSession).toHaveBeenCalledTimes(1);
    expect(mockMintSandboxMountSession.mock.calls[0][0].durationSeconds).toBe(
      900
    );
  });

  test("sessionDurationSeconds override reaches the wake-path mint too", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter(
      "bucket-x",
      [workloadTarget()],
      3600
    );

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isOk()).toBe(true);
    expect(mockMintSandboxMountSession.mock.calls[0][0].durationSeconds).toBe(
      3600
    );
  });

  test("unset sessionDurationSeconds defers to the token module default", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isOk()).toBe(true);
    expect(
      mockMintSandboxMountSession.mock.calls[0][0].durationSeconds
    ).toBeUndefined();
  });

  test("setup omits kmsKeyArn and still mints when the CMK is unset", async () => {
    // EnvironmentConfig caches positive env reads process-wide, so the unset
    // arm is exercised by mocking the config getter (the adapter's actual
    // dependency) rather than mutating process.env.
    const kmsSpy = vi
      .spyOn(config, "getOptionalSandboxStorageKmsKeyArn")
      .mockReturnValue(undefined);
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.setup(auth, sandbox as never, image);

    kmsSpy.mockRestore();
    expect(result.isOk()).toBe(true);
    const mintArgs = mockMintSandboxMountSession.mock.calls[0][0];
    expect(mintArgs.kmsKeyArn).toBeUndefined();
  });

  test("setup surfaces a mint failure without mounting", async () => {
    mockMintSandboxMountSession.mockResolvedValueOnce(
      new Err(new Error("role cannot be assumed"))
    );
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isErr()).toBe(true);
    // Only the credentials-dir exec ran; nothing staged or mounted.
    expect(sandbox.execRoot).toHaveBeenCalledTimes(1);
  });

  test("setup requests recreation when mount-s3 is unavailable despite the capability", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // dir
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(successfulExec()) // config stage
      .mockResolvedValueOnce(successfulExec()) // mkdir
      .mockResolvedValueOnce(failedExec(127, "mount-s3: not found"));
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      throw new Error("expected mount-s3 unavailability to fail setup");
    }
    expect(result.error.message).toContain("unavailable");
    expect(sandbox.requestKill).toHaveBeenCalledTimes(1);
  });

  test("setup fails when the mount verify probe fails", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // dir
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(successfulExec()) // config stage
      .mockResolvedValueOnce(successfulExec()) // mkdir
      .mockResolvedValueOnce(successfulExec()) // mount
      .mockResolvedValueOnce(failedExec(1, "")); // verify: grep miss
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      throw new Error("expected verify failure to fail setup");
    }
    expect(result.error.message).toContain("verification failed");
  });

  test("setup skips the legacy symlink when the target has none", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [
      workloadTarget({ legacySandboxMountPoint: null }),
    ]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isOk()).toBe(true);
    const commands = sandbox.execRoot.mock.calls.map((call) =>
      renderRootCommand(call[1] as RootCommand)
    );
    expect(commands.some((command) => command.includes("/usr/bin/ln"))).toBe(
      false
    );
  });

  test("setup stages replica targets under the dust-state root and probes as dust-state", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [
      workloadTarget({
        s3Prefix: "w/ws1/pods/spc1/state",
        sandboxMountPoint: "/pod-state/replica",
        legacySandboxMountPoint: null,
        readOnly: false,
        mountProfile: "pod_state_replica",
        nameTarget: { kind: "pod_state", id: "spc1" },
      }),
    ]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isOk()).toBe(true);
    // [0] dust-state staging dir, [1] creds stage, [2] config stage,
    // [3] mkdir, [4] mount, [5] verify — no root-dir install (no workload
    // target), no symlink.
    expect(sandbox.execRoot).toHaveBeenCalledTimes(6);
    expect(getRootCommandCall(sandbox.execRoot, 0)).toBe(
      "/usr/bin/install -d -o dust-state -g dust-state -m 700 /run/dust-s3-sbx-state"
    );

    const credsStageCommand = getRootCommandCall(sandbox.execRoot, 1);
    expect(credsStageCommand).toContain(
      "mktemp /run/dust-s3-sbx-state/.stage.XXXXXX"
    );
    expect(credsStageCommand).toContain("/usr/bin/chown dust-state:dust-state");
    expect(credsStageCommand).toContain(
      '/usr/bin/mv -f -- "$tmp" /run/dust-s3-sbx-state/mount-0.json'
    );

    const configStdin = getRootCommandOpts(sandbox.execRoot, 2).stdin ?? "";
    expect(getRootCommandCall(sandbox.execRoot, 2)).toContain(
      '/usr/bin/mv -f -- "$tmp" /run/dust-s3-sbx-state/aws-config'
    );
    expect(configStdin).toContain("[profile dust-sbx-mount-0]");
    expect(configStdin).toContain(
      "credential_process = /usr/bin/cat /run/dust-s3-sbx-state/mount-0.json"
    );

    // The replica mount carries its credential selection in argv (runuser
    // strips the environment), not in execution env.
    expect(getRootCommandOpts(sandbox.execRoot, 4).envVars).toBeUndefined();
    expect(getRootCommandCall(sandbox.execRoot, 4)).toContain(
      "AWS_CONFIG_FILE=/run/dust-s3-sbx-state/aws-config"
    );

    // The replica mount is invisible to root, so the probe listing runs as
    // dust-state (the mountinfo grep stays root — kernel state is
    // world-readable).
    const verifyCommand = getRootCommandCall(sandbox.execRoot, 5);
    expect(verifyCommand).toContain(
      "/usr/bin/grep -F ' /pod-state/replica ' /proc/self/mountinfo"
    );
    expect(verifyCommand).toContain(
      "/usr/sbin/runuser -u dust-state -- /usr/bin/ls /pod-state/replica"
    );
  });

  test("setup with a mixed target set stages disjoint configs per staging root", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [
      workloadTarget(),
      workloadTarget({
        s3Prefix: "w/ws1/pods/spc1/state",
        sandboxMountPoint: "/pod-state/replica",
        legacySandboxMountPoint: null,
        readOnly: false,
        mountProfile: "pod_state_replica",
        nameTarget: { kind: "pod_state", id: "spc1" },
      }),
    ]);

    const result = await adapter.setup(auth, sandbox as never, image);

    expect(result.isOk()).toBe(true);
    const commands = sandbox.execRoot.mock.calls.map((call) =>
      renderRootCommand(call[1] as RootCommand)
    );
    // Both staging roots are created, each owned by its mounting user.
    expect(commands).toContain(
      "/usr/bin/install -d -o root -g root -m 700 /run/dust-s3-sbx"
    );
    expect(commands).toContain(
      "/usr/bin/install -d -o dust-state -g dust-state -m 700 /run/dust-s3-sbx-state"
    );

    // Each root's config carries ONLY that root's profiles, with global
    // profile indices preserved (mount-0 stays the workload, mount-1 the
    // replica).
    const stdins = sandbox.execRoot.mock.calls.map(
      (call) => (call[2] as { stdin?: string } | undefined)?.stdin ?? ""
    );
    const rootConfig = stdins.find((s) =>
      s.includes("[profile dust-sbx-mount-0]")
    );
    expect(rootConfig).toBeDefined();
    expect(rootConfig).not.toContain("dust-sbx-mount-1");
    expect(rootConfig).toContain(
      "credential_process = /usr/bin/cat /run/dust-s3-sbx/mount-0.json"
    );

    const replicaConfig = stdins.find((s) =>
      s.includes("[profile dust-sbx-mount-1]")
    );
    expect(replicaConfig).toBeDefined();
    expect(replicaConfig).not.toContain("dust-sbx-mount-0");
    expect(replicaConfig).toContain(
      "credential_process = /usr/bin/cat /run/dust-s3-sbx-state/mount-1.json"
    );
  });

  test("refreshCredential happy ladder: stage fresh creds, then umount → mount-s3 → verify", async () => {
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isOk()).toBe(true);
    expect(mockMintSandboxMountSession).toHaveBeenCalledTimes(1);

    // Sequence: [0] creds stage, [1] umount, [2] mount-s3, [3] verify.
    // Staging strictly precedes the unmount (the E0 contract: a sandbox whose
    // staging succeeded can always be remounted).
    expect(sandbox.execRoot).toHaveBeenCalledTimes(4);
    expect(getRootCommandCall(sandbox.execRoot, 0)).toContain(
      "/run/dust-s3-sbx/mount-0.json"
    );
    expect(getRootCommandCall(sandbox.execRoot, 1)).toBe(
      "/usr/bin/umount /files/conversation-conv1"
    );
    expect(getRootCommandCall(sandbox.execRoot, 2)).toContain(
      "/usr/bin/mount-s3"
    );
    expect(getRootCommandOpts(sandbox.execRoot, 2).envVars).toEqual({
      AWS_CONFIG_FILE: "/run/dust-s3-sbx/aws-config",
      AWS_PROFILE: "dust-sbx-mount-0",
    });
    expect(getRootCommandCall(sandbox.execRoot, 3)).toContain(
      "/proc/self/mountinfo"
    );

    // No cold-start steps ride the wake path: no dir creation, no config
    // re-stage (the config file persisted across the snapshot), no mkdir, no
    // symlink.
    const commands = sandbox.execRoot.mock.calls.map((call) =>
      renderRootCommand(call[1] as RootCommand)
    );
    expect(
      commands.some((command) => command.includes("/usr/bin/install"))
    ).toBe(false);
    expect(commands.some((command) => command.includes("aws-config"))).toBe(
      false
    );
    expect(commands.some((command) => command.includes("/usr/bin/mkdir"))).toBe(
      false
    );
  });

  test("refreshCredential falls back to umount -l when plain umount is busy", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(
        failedExec(32, "umount: /files/conversation-conv1: target is busy")
      ) // plain umount EBUSY
      .mockResolvedValueOnce(successfulExec()) // umount -l
      .mockResolvedValueOnce(successfulExec()) // mount-s3
      .mockResolvedValueOnce(successfulExec()); // verify
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isOk()).toBe(true);
    expect(getRootCommandCall(sandbox.execRoot, 1)).toBe(
      "/usr/bin/umount /files/conversation-conv1"
    );
    expect(getRootCommandCall(sandbox.execRoot, 2)).toBe(
      "/usr/bin/umount -l /files/conversation-conv1"
    );
    expect(sandbox.execRoot).toHaveBeenCalledTimes(5);
  });

  test("refreshCredential continues when both umount forms fail but the mount is already gone", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(failedExec(32, "target is busy")) // plain umount
      .mockResolvedValueOnce(failedExec(1, "not mounted")) // umount -l
      .mockResolvedValueOnce(failedExec(1, "")) // mountinfo grep: absent
      .mockResolvedValueOnce(successfulExec()) // mount-s3
      .mockResolvedValueOnce(successfulExec()); // verify
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isOk()).toBe(true);
    // The mountinfo check arbitrates the double unmount failure.
    expect(getRootCommandCall(sandbox.execRoot, 3)).toContain(
      "/usr/bin/grep -F ' /files/conversation-conv1 ' /proc/self/mountinfo"
    );
    expect(getRootCommandCall(sandbox.execRoot, 4)).toContain(
      "/usr/bin/mount-s3"
    );
  });

  test("refreshCredential errors when both umount forms fail with the mount still attached", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(failedExec(32, "target is busy")) // ladder 1: plain umount
      .mockResolvedValueOnce(failedExec(1, "failed")) // ladder 1: umount -l
      .mockResolvedValueOnce(successfulExec()) // ladder 1: grep PRESENT → Err
      .mockResolvedValueOnce(failedExec(32, "target is busy")) // ladder 2 (retry): plain umount
      .mockResolvedValueOnce(failedExec(1, "failed")) // ladder 2: umount -l
      .mockResolvedValueOnce(successfulExec()); // ladder 2: grep PRESENT → Err
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      throw new Error("expected the attached-mount unmount failure to error");
    }
    expect(result.error.message).toContain("Could not unmount");
    // stage + (umount, umount -l, grep) × 2 ladders — nothing ever mounts.
    expect(sandbox.execRoot).toHaveBeenCalledTimes(7);
    const commands = sandbox.execRoot.mock.calls.map((call) =>
      renderRootCommand(call[1] as RootCommand)
    );
    expect(commands.some((command) => command.includes("mount-s3"))).toBe(
      false
    );
  });

  test("refreshCredential retries the whole ladder exactly once on failure", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(successfulExec()) // ladder 1: umount
      .mockResolvedValueOnce(successfulExec()) // ladder 1: mount-s3
      .mockResolvedValueOnce(failedExec(1, "")) // ladder 1: verify FAILS
      .mockResolvedValueOnce(successfulExec()) // ladder 2: umount
      .mockResolvedValueOnce(successfulExec()) // ladder 2: mount-s3
      .mockResolvedValueOnce(successfulExec()); // ladder 2: verify
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isOk()).toBe(true);
    expect(sandbox.execRoot).toHaveBeenCalledTimes(7);
    // The retry re-runs the FULL ladder — its first command is a umount.
    expect(getRootCommandCall(sandbox.execRoot, 4)).toBe(
      "/usr/bin/umount /files/conversation-conv1"
    );
  });

  test("refreshCredential gives up after exactly one retry", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(successfulExec()) // ladder 1: umount
      .mockResolvedValueOnce(successfulExec()) // ladder 1: mount-s3
      .mockResolvedValueOnce(failedExec(1, "")) // ladder 1: verify FAILS
      .mockResolvedValueOnce(successfulExec()) // ladder 2: umount
      .mockResolvedValueOnce(successfulExec()) // ladder 2: mount-s3
      .mockResolvedValueOnce(failedExec(1, "")); // ladder 2: verify FAILS again
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      throw new Error("expected the double-failing ladder to error");
    }
    // stage + (umount, mount, verify) × 2 — no third attempt.
    expect(sandbox.execRoot).toHaveBeenCalledTimes(7);
  });

  test("refreshCredential keeps the requestKill image class at wake without retrying it", async () => {
    const sandbox = makeSandbox();
    sandbox.execRoot = vi
      .fn()
      .mockResolvedValueOnce(successfulExec()) // creds stage
      .mockResolvedValueOnce(successfulExec()) // umount
      .mockResolvedValueOnce(failedExec(126, "permission denied")); // mount-s3
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isErr()).toBe(true);
    // The image class is deterministic: one kill request, no retry ladder.
    expect(sandbox.requestKill).toHaveBeenCalledTimes(1);
    expect(sandbox.execRoot).toHaveBeenCalledTimes(3);
  });

  test("refreshCredential surfaces a restage failure", async () => {
    mockMintSandboxMountSession.mockResolvedValueOnce(
      new Err(new Error("sts unavailable"))
    );
    const sandbox = makeSandbox();
    const adapter = new S3SandboxMountAdapter("bucket-x", [workloadTarget()]);

    const result = await adapter.refreshCredential(
      auth,
      sandbox as never,
      image
    );

    expect(result.isErr()).toBe(true);
    expect(sandbox.execRoot).not.toHaveBeenCalled();
  });

  test("adapter rejects more than four targets", () => {
    const targets = [0, 1, 2, 3, 4].map((i) =>
      workloadTarget({ s3Prefix: `w/ws1/prefix-${i}` })
    );
    expect(() => new S3SandboxMountAdapter("bucket-x", targets)).toThrow(
      /mount target limit is 4/
    );
  });
});

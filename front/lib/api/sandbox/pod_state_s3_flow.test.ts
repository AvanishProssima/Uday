import {
  ensurePodStateHealthOnSleep,
  ensurePodStateOnWake,
  setupPodStateOnColdStart,
} from "@app/lib/api/sandbox/db";
import {
  type RootCommand,
  renderRootCommand,
} from "@app/lib/api/sandbox/root_command";
import { Err, Ok } from "@app/types/shared/result";
import { beforeEach, describe, expect, test, vi } from "vitest";

const {
  mockMintSandboxMountSession,
  mockGetSandboxStorageMountRoleArn,
  TEST_KMS_KEY_ARN,
} = vi.hoisted(() => ({
  mockMintSandboxMountSession: vi.fn(),
  mockGetSandboxStorageMountRoleArn: vi.fn(),
  // Hoisted: the config mock factories below run during import hoisting.
  TEST_KMS_KEY_ARN: "arn:aws:kms:ap-southeast-2:123456789012:key/test",
}));

vi.mock(import("@app/lib/api/sandbox/s3/token"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    mintSandboxMountSession: mockMintSandboxMountSession,
    getSandboxStorageMountRoleArn: mockGetSandboxStorageMountRoleArn,
  };
});

// Hermeticity: bucket/region/KMS come from config modules that CACHE env
// reads process-wide, and the default vitest config's globalSetup pre-sets
// DUST_PRIVATE_UPLOADS_BUCKET to a different value — env ??= here would
// lose both races (globalSetup set it first; a sibling suite may have warmed
// the cache). Mock the two config modules instead of touching process.env.
vi.mock("@app/lib/file_storage/config", () => ({
  default: {
    getPrivateUploadsBucket: () => "test-private-uploads",
    getAwsRegion: () => "ap-southeast-2",
  },
}));

vi.mock("@app/lib/api/config", () => ({
  default: {
    getOptionalSandboxStorageKmsKeyArn: () => TEST_KMS_KEY_ARN,
    // Unset → the mint passes no durationSeconds (the 12h token-module
    // default; the battery arms this env to 3600 for its chained principal).
    getOptionalSandboxSessionDurationSeconds: () => undefined,
  },
}));

const { mockRecordPodStateHealth } = vi.hoisted(() => ({
  mockRecordPodStateHealth: vi.fn(),
}));

vi.mock(import("@app/lib/api/sandbox/instrumentation"), (importOriginal) =>
  importOriginal().then((actual) => ({
    ...actual,
    recordPodStateHealth: mockRecordPodStateHealth,
    traceSandboxStartupPhase: async <T>(
      _phase: string,
      fn: () => Promise<T>
    ): Promise<T> => fn(),
  }))
);

vi.mock("@app/logger/logger", () => ({
  default: Object.assign(
    () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }),
    {
      child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      flush: vi.fn(),
    }
  ),
}));

const mockBucket = { getAllFilesByPrefix: vi.fn() };

vi.mock(import("@app/lib/file_storage"), (importOriginal) =>
  importOriginal().then(
    (
      actual: typeof import("@app/lib/file_storage")
    ): typeof import("@app/lib/file_storage") => ({
      ...actual,
      // Only the listing the S3-arm enumeration uses; the mock is a
      // single-method stub, so it rides a cast (db.ts never touches another
      // StorageBackend method on this arm).
      getPrivateUploadBucket: (() =>
        mockBucket) as unknown as typeof actual.getPrivateUploadBucket,
    })
  )
);

const TEST_ROLE_ARN = "arn:aws:iam::123456789012:role/test-sandbox-mount";

function mintedSession() {
  return {
    accessKeyId: "AKID-test",
    secretAccessKey: "secret-test",
    sessionToken: "token-test",
    expiration: new Date("2026-12-01T00:00:00Z"),
  };
}

interface ExecOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function ok(stdout = "") {
  return new Ok<ExecOutcome>({ exitCode: 0, stdout, stderr: "" });
}

function exit(code: number) {
  return new Ok<ExecOutcome>({ exitCode: code, stdout: "", stderr: "" });
}

/**
 * A fake sandbox whose execRoot routes by rendered-command substrings, with
 * per-route overrides for the arm under test.
 */
function makeSandbox(routes: {
  replicaFind?: () => ReturnType<typeof ok>;
  databasesFind?: () => ReturnType<typeof ok>;
  s3Restore?: () => ReturnType<typeof ok>;
  testFile?: () => ReturnType<typeof ok>;
  systemctlActive?: () => ReturnType<typeof ok>;
  restart?: () => ReturnType<typeof ok>;
}) {
  const execRoot = vi.fn(
    async (
      _auth: unknown,
      command: RootCommand,
      _opts?: { stdin?: string }
    ) => {
      const rendered = renderRootCommand(command);
      if (rendered.includes("find /pod-state/replica")) {
        return routes.replicaFind ? routes.replicaFind() : ok("");
      }
      if (rendered.includes("find /pod-state/databases")) {
        return routes.databasesFind
          ? routes.databasesFind()
          : ok("/pod-state/databases/chat.db");
      }
      if (rendered.includes("litestream restore")) {
        return routes.s3Restore ? routes.s3Restore() : ok();
      }
      if (rendered.includes("/usr/bin/test -f")) {
        return routes.testFile ? routes.testFile() : ok();
      }
      if (rendered.includes("systemctl is-active")) {
        return routes.systemctlActive ? routes.systemctlActive() : ok();
      }
      if (rendered.includes("systemctl restart")) {
        return routes.restart ? routes.restart() : ok();
      }
      if (rendered.includes("sqlite3")) {
        return ok("ok");
      }
      if (rendered.includes("head -c 15")) {
        return ok("SQLite format 3");
      }
      return ok();
    }
  );
  return { sId: "sandbox-id", execRoot };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function renderedCalls(sandbox: any): string[] {
  return sandbox.execRoot.mock.calls.map((call: unknown[]) =>
    renderRootCommand(call[1] as RootCommand)
  );
}

const auth = {
  getNonNullableWorkspace: () => ({ sId: "ws1" }),
} as never;

const imageS3 = {
  hasCapability: (capability: string) => capability === "s3_pod_state",
} as never;

const imageGcs = {
  hasCapability: () => false,
} as never;

describe("pod-state S3 arm flow (E5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSandboxStorageMountRoleArn.mockResolvedValue(new Ok(TEST_ROLE_ARN));
    mockMintSandboxMountSession.mockResolvedValue(new Ok(mintedSession()));
    mockBucket.getAllFilesByPrefix.mockResolvedValue({
      files: [{ name: "w/ws1/pods/spc1/state/chat.db/ltx/0000/00000001.ltx" }],
      pageFetchCount: 1,
    });
  });

  test("S3 cold start: stage → enumerate → restore → start, with the E1 mint inputs", async () => {
    const sandbox = makeSandbox({});

    const result = await setupPodStateOnColdStart(auth, sandbox as never, {
      image: imageS3,
      podId: "spc1",
    });

    expect(result.isOk()).toBe(true);
    // The mint is prefix-scoped, writable, KMS-paired, litestream-named.
    expect(mockMintSandboxMountSession).toHaveBeenCalledTimes(1);
    const mintArgs = mockMintSandboxMountSession.mock.calls[0][0];
    expect(mintArgs.roleArn).toBe(TEST_ROLE_ARN);
    expect(mintArgs.bucket).toBe("test-private-uploads");
    expect(mintArgs.prefixes).toEqual([
      { prefix: "w/ws1/pods/spc1/state", readOnly: false },
    ]);
    expect(mintArgs.kmsKeyArn).toBe(TEST_KMS_KEY_ARN);
    expect(mintArgs.roleSessionName).toBe("sbxls3-pod_state-ws1-spc1");
    // No duration override in the env → the token module's 12h default
    // (production, unchained task role). The battery sets the env knob.
    expect(mintArgs.durationSeconds).toBeUndefined();

    const calls = renderedCalls(sandbox);
    // Ordering invariant: staging (dirs → aws-config → creds → /etc config)
    // strictly precedes the restore, which precedes the daemon start.
    const indexOf = (needle: string) =>
      calls.findIndex((c) => c.includes(needle));
    const install = indexOf("/usr/bin/install -d -o dust-state");
    const awsConfigStage = indexOf("dust-litestream-state/aws-config");
    const credsStage = indexOf("dust-litestream-state/creds.json");
    const etcConfig = indexOf("/etc/litestream.yml");
    const restore = indexOf("litestream restore");
    const start = indexOf("systemctl start litestream");
    expect(install).toBeGreaterThanOrEqual(0);
    expect(install).toBeLessThan(awsConfigStage);
    expect(awsConfigStage).toBeLessThan(credsStage);
    expect(credsStage).toBeLessThan(etcConfig);
    expect(etcConfig).toBeLessThan(restore);
    expect(restore).toBeLessThan(start);

    // The staged /etc config carries the native s3 replica for this pod.
    const configCall = sandbox.execRoot.mock.calls.find((call: unknown[]) =>
      renderRootCommand(call[1] as RootCommand).includes("/etc/litestream.yml")
    );
    const configStdin = (configCall?.[2] as { stdin?: string } | undefined)
      ?.stdin;
    expect(configStdin).toContain("type: s3");
    expect(configStdin).toContain("bucket: test-private-uploads");
    expect(configStdin).toContain("path: w/ws1/pods/spc1/state");
    expect(configStdin).toContain("region: ap-southeast-2");

    // The restore rides the staged shared config via PATHS in argv.
    const restoreCommand = calls.find((c) => c.includes("litestream restore"));
    expect(restoreCommand).toContain(
      "AWS_CONFIG_FILE=/run/dust-litestream-state/aws-config"
    );
    expect(restoreCommand).toContain(
      "s3://test-private-uploads/w/ws1/pods/spc1/state/chat.db?region=ap-southeast-2"
    );
  });

  test("S3 cold start falls back to the GCS replica when S3 has nothing restorable", async () => {
    let testFileCalls = 0;
    const sandbox = makeSandbox({
      replicaFind: () => ok("/pod-state/replica/chat.db"),
      // First test -f (after the S3 restore): nothing restored. Second call
      // (after the file:// fallback): the file IS there.
      testFile: () => exit(++testFileCalls === 1 ? 1 : 0),
    });

    const result = await setupPodStateOnColdStart(auth, sandbox as never, {
      image: imageS3,
      podId: "spc1",
    });

    expect(result.isOk()).toBe(true);
    const calls = renderedCalls(sandbox);
    expect(
      calls.find((c) => c.includes("s3://test-private-uploads"))
    ).toBeDefined();
    expect(
      calls.find((c) => c.includes("file:///pod-state/replica/chat.db"))
    ).toBeDefined();
    // The fallback still passes the integrity gate + finalize.
    expect(calls.some((c) => c.includes("PRAGMA quick_check"))).toBe(true);
  });

  test("S3 cold start skips a database with no restorable backup on either replica", async () => {
    const sandbox = makeSandbox({
      replicaFind: () => ok(""),
      testFile: () => exit(1),
    });

    const result = await setupPodStateOnColdStart(auth, sandbox as never, {
      image: imageS3,
      podId: "spc1",
    });

    // Skipping is the -if-replica-exists contract: exit 0, database absent.
    expect(result.isOk()).toBe(true);
    const calls = renderedCalls(sandbox);
    expect(calls.some((c) => c.includes("PRAGMA quick_check"))).toBe(false);
    expect(calls.some((c) => c.includes("systemctl start"))).toBe(true);
  });

  test("enumeration failure blocks cold start — a listing error must never read as empty", async () => {
    mockBucket.getAllFilesByPrefix.mockRejectedValue(
      new Error("S3 list failed")
    );
    const sandbox = makeSandbox({});

    const result = await setupPodStateOnColdStart(auth, sandbox as never, {
      image: imageS3,
      podId: "spc1",
    });

    expect(result.isErr()).toBe(true);
    const calls = renderedCalls(sandbox);
    // No restore, no daemon start: a broken listing must not masquerade as
    // an empty replica.
    expect(calls.some((c) => c.includes("litestream restore"))).toBe(false);
    expect(calls.some((c) => c.includes("systemctl start"))).toBe(false);
  });

  test("GCS arm (capability absent): zero mint, zero staging — the pre-E5 sequence", async () => {
    const sandbox = makeSandbox({
      replicaFind: () => ok("/pod-state/replica/chat.db"),
    });

    const result = await setupPodStateOnColdStart(auth, sandbox as never, {
      image: imageGcs,
      podId: "spc1",
    });

    expect(result.isOk()).toBe(true);
    expect(mockMintSandboxMountSession).not.toHaveBeenCalled();
    const calls = renderedCalls(sandbox);
    expect(calls.some((c) => c.includes("/run/dust-litestream-state"))).toBe(
      false
    );
    expect(calls.some((c) => c.includes("/etc/litestream.yml"))).toBe(false);
    // The pre-E5 sequence, unchanged: find → file:// restore → start.
    expect(
      calls.some((c) => c.includes("file:///pod-state/replica/chat.db"))
    ).toBe(true);
    expect(calls.some((c) => c.includes("systemctl start"))).toBe(true);
  });

  test("pre-sleep S3 arm: mint+stage+restart replaces the FUSE liveness check", async () => {
    const sandbox = makeSandbox({});

    const result = await ensurePodStateHealthOnSleep(auth, sandbox as never, {
      s3PodState: { podId: "spc1" },
    });

    expect(result.isOk()).toBe(true);
    const calls = renderedCalls(sandbox);
    // Refresh sequence ran: staging present, daemon restarted, liveness
    // verified — and the FUSE statfs probe is GONE on this arm.
    expect(
      calls.some((c) => c.includes("/run/dust-litestream-state/creds.json"))
    ).toBe(true);
    expect(calls.some((c) => c.includes("systemctl restart"))).toBe(true);
    expect(calls.some((c) => c.includes("systemctl is-active"))).toBe(true);
    expect(calls.some((c) => c.includes("stat -f"))).toBe(false);
    // The flush itself: one sync -wait per live database, through the socket.
    expect(calls.filter((c) => c.includes("sync -wait")).length).toBe(1);
    expect(mockMintSandboxMountSession).toHaveBeenCalledTimes(1);
  });

  test("pre-sleep S3 arm: refresh failure blocks pausing and records the health failure", async () => {
    mockMintSandboxMountSession.mockResolvedValue(
      new Err(new Error("STS down"))
    );
    const sandbox = makeSandbox({});

    const result = await ensurePodStateHealthOnSleep(auth, sandbox as never, {
      s3PodState: { podId: "spc1" },
    });

    expect(result.isErr()).toBe(true);
    expect(mockRecordPodStateHealth).toHaveBeenCalledWith(
      "failure",
      expect.objectContaining({ workspaceId: "ws1" })
    );
    const calls = renderedCalls(sandbox);
    // No sync ran against an un-refreshed daemon.
    expect(calls.some((c) => c.includes("sync -wait"))).toBe(false);
  });

  test("wake hook: capability gate — GCS arm zero execs, S3 arm refreshes and surfaces failure", async () => {
    const gcsSandbox = makeSandbox({});
    const gcsResult = await ensurePodStateOnWake(auth, gcsSandbox as never, {
      image: imageGcs,
      podId: "spc1",
    });
    expect(gcsResult.isOk()).toBe(true);
    expect(gcsSandbox.execRoot).not.toHaveBeenCalled();

    const s3Sandbox = makeSandbox({ restart: () => exit(1) });
    const s3Result = await ensurePodStateOnWake(auth, s3Sandbox as never, {
      image: imageS3,
      podId: "spc1",
    });
    // Non-fatal ERR (lifecycle warns + continues; the pre-sleep flush is the
    // durability gate) — but the failure must SURFACE, never read as success.
    expect(s3Result.isErr()).toBe(true);
    expect(s3Sandbox.execRoot).toHaveBeenCalled();
  });
});

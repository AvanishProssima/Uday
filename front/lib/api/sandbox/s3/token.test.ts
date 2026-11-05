import { EnvironmentConfig } from "@app/types/shared/utils/config";
import type {
  AssumeRoleCommandInput,
  GetCallerIdentityCommandInput,
} from "@aws-sdk/client-sts";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The STS client mock asserts OUR request shape (PolicyDocument content,
// DurationSeconds, RoleSessionName, RoleArn) — never the API's behavior. The
// E0 lesson (a 200 from STS proved nothing about scoping) is exactly why the
// live battery exists; unit tests here only pin what we SEND. The mocked
// AssumeRoleCommand constructor records every input in a typed array, so
// assertions read the captured inputs without any cast.
const { stsSendMock, assumeRoleInputs } = vi.hoisted(() => ({
  stsSendMock: vi.fn(),
  assumeRoleInputs: [] as AssumeRoleCommandInput[],
}));

vi.mock("@aws-sdk/client-sts", () => {
  return {
    AssumeRoleCommand: class {
      constructor(readonly input: AssumeRoleCommandInput) {
        assumeRoleInputs.push(input);
      }
    },
    GetCallerIdentityCommand: class {
      constructor(readonly input: GetCallerIdentityCommandInput) {}
    },
    STSClient: class {
      send = stsSendMock;
      constructor(_config: unknown) {}
    },
  };
});

import {
  buildSandboxMountRoleSessionName,
  buildSandboxMountSessionPolicy,
  DEFAULT_SANDBOX_MOUNT_SESSION_DURATION_SECONDS,
  mintSandboxMountSession,
} from "./token";

// EnvironmentConfig caches values for the lifetime of the process; reset it
// between env mutations so each test observes the freshly-set value (the
// temporal.test.ts pattern).
function resetCache(): void {
  const cache = (
    EnvironmentConfig as unknown as { cache: Record<string, string> }
  ).cache;
  for (const k of Object.keys(cache)) {
    delete cache[k];
  }
}

async function withEnvAsync(
  vars: Record<string, string | undefined>,
  fn: () => Promise<void>
): Promise<void> {
  const snapshot: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    snapshot[k] = process.env[k];
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
  resetCache();
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    resetCache();
  }
}

const BUCKET = "prossima-prod-private-uploads-372303522230";
const MOUNT_PREFIX = "w/a1b2c3/conversations/7d8e9f/files";
const ROLE_ARN =
  "arn:aws:iam::372303522230:role/prossima-prod-sandbox-storage-mount-role";

function assumeRoleCredentials() {
  return {
    Credentials: {
      AccessKeyId: "ASIA-TEST",
      SecretAccessKey: "secret-test",
      SessionToken: "token-test",
      Expiration: new Date("2026-09-21T12:00:00Z"),
    },
  };
}

function resetMockState(): void {
  stsSendMock.mockReset();
  assumeRoleInputs.length = 0;
}

function sentAssumeRoleInput(): AssumeRoleCommandInput {
  expect(assumeRoleInputs).toHaveLength(1);
  return assumeRoleInputs[0];
}

describe("buildSandboxMountSessionPolicy", () => {
  it("produces the E0-live-tested statement shape for one prefix", () => {
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
    });
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(JSON.parse(result.value.policyJson)).toEqual({
      Version: "2012-10-17",
      Statement: [
        {
          Sid: "ListOnlyPrefix0",
          Effect: "Allow",
          Action: ["s3:ListBucket"],
          Resource: [`arn:aws:s3:::${BUCKET}`],
          Condition: {
            StringLike: {
              "s3:prefix": [
                MOUNT_PREFIX,
                `${MOUNT_PREFIX}/`,
                `${MOUNT_PREFIX}/*`,
              ],
            },
          },
        },
        {
          Sid: "ObjectsOnlyPrefix0",
          Effect: "Allow",
          // E5 (#25): the multipart pair rides every writable session —
          // litestream uploads LTX via the s3manager uploader (multipart
          // over the 5 MB part size).
          Action: [
            "s3:GetObject",
            "s3:PutObject",
            "s3:DeleteObject",
            "s3:AbortMultipartUpload",
            "s3:ListMultipartUploadParts",
          ],
          Resource: [`arn:aws:s3:::${BUCKET}/${MOUNT_PREFIX}/*`],
        },
      ],
    });
  });

  it("readOnly drops Put/Delete in the object statement", () => {
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [{ prefix: MOUNT_PREFIX, readOnly: true }],
    });
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const policy = JSON.parse(result.value.policyJson) as {
      Statement: { Sid: string; Action: string[] }[];
    };
    expect(policy.Statement).toHaveLength(2);
    expect(policy.Statement[1].Action).toEqual(["s3:GetObject"]);
  });

  it("emits one statement pair per prefix with index-suffixed Sids", () => {
    const second = "w/a1b2c3/pods/1a2b3c/state";
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [
        { prefix: MOUNT_PREFIX, readOnly: false },
        { prefix: second, readOnly: true },
      ],
    });
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const policy = JSON.parse(result.value.policyJson) as {
      Statement: { Sid: string }[];
    };
    expect(policy.Statement.map((s) => s.Sid)).toEqual([
      "ListOnlyPrefix0",
      "ObjectsOnlyPrefix0",
      "ListOnlyPrefix1",
      "ObjectsOnlyPrefix1",
    ]);
  });

  it("adds the bucket-scoped kms pair when kmsKeyArn is set (SSE-KMS)", () => {
    const kmsKeyArn =
      "arn:aws:kms:ap-southeast-2:372303522230:key/b29427d1-cbed-4d5c-8613-0aac204065db";
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
      kmsKeyArn,
    });
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const policy = JSON.parse(result.value.policyJson) as {
      Statement: {
        Sid: string;
        Action: string[];
        Resource: string[];
        Condition?: unknown;
      }[];
    };
    expect(policy.Statement).toHaveLength(3);
    // Unconditional ON PURPOSE: live-probed 2026-09-21 (E1 ladder A/B/C) —
    // kms:s3:arn carries no matchable value here, so any condition on it
    // denies every write. Containment = the named key ∩ the identity policy.
    expect(policy.Statement[2]).toEqual({
      Sid: "KmsForMountedBucket",
      Effect: "Allow",
      Action: ["kms:Decrypt", "kms:GenerateDataKey"],
      Resource: [kmsKeyArn],
    });
  });

  it("omits the kms statement when kmsKeyArn is unset (SSE-S256/LocalStack)", () => {
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
    });
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    const policy = JSON.parse(result.value.policyJson) as {
      Statement: unknown[];
    };
    expect(policy.Statement).toHaveLength(2);
  });

  it("rejects an empty prefixes array", () => {
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [],
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain(">= 1 prefix");
    }
  });

  it("rejects whitespace-only and empty prefixes", () => {
    for (const prefix of ["", "   "]) {
      const result = buildSandboxMountSessionPolicy({
        bucket: BUCKET,
        prefixes: [{ prefix, readOnly: false }],
      });
      expect(result.isErr()).toBe(true);
    }
  });

  it("rejects trailing-slash and leading-slash prefixes (never normalizes)", () => {
    for (const prefix of [`${MOUNT_PREFIX}/`, `/${MOUNT_PREFIX}`]) {
      const result = buildSandboxMountSessionPolicy({
        bucket: BUCKET,
        prefixes: [{ prefix, readOnly: false }],
      });
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error.message).toContain("no leading or trailing slash");
      }
    }
  });

  it("fails loudly when the serialized policy exceeds the 2048-char cap", () => {
    const longPrefix = `w/${"a".repeat(700)}/files`;
    const result = buildSandboxMountSessionPolicy({
      bucket: BUCKET,
      prefixes: [{ prefix: longPrefix, readOnly: false }],
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("2048");
      // Real pinning: the reported serialized length must exceed the cap.
      const reportedLength = result.error.message.match(/is (\d+) characters/);
      expect(reportedLength).not.toBeNull();
      expect(Number(reportedLength?.[1])).toBeGreaterThan(2048);
    }
  });
});

describe("buildSandboxMountRoleSessionName", () => {
  it("composes kind, workspace, and target id when under the limit", () => {
    const name = buildSandboxMountRoleSessionName({
      workspaceId: "a1b2c3",
      target: { kind: "conversation", id: "7d8e9f" },
    });
    expect(name).toBe("sbxmnt-conversation-a1b2c3-7d8e9f");
    expect(name.length).toBeLessThanOrEqual(64);
  });

  it("purpose marker prefixes the name (E5 litestream sessions are distinguishable in CloudTrail)", () => {
    const name = buildSandboxMountRoleSessionName({
      workspaceId: "a1b2c3",
      target: { kind: "pod_state", id: "1a2b3c" },
      purpose: "sbxls3",
    });
    expect(name).toBe("sbxls3-pod_state-a1b2c3-1a2b3c");
    // The default keeps every existing mount session's name byte-identical.
    expect(
      buildSandboxMountRoleSessionName({
        workspaceId: "a1b2c3",
        target: { kind: "pod_state", id: "1a2b3c" },
      })
    ).toBe("sbxmnt-pod_state-a1b2c3-1a2b3c");
  });

  it("replaces characters outside the AssumeRole charset", () => {
    const name = buildSandboxMountRoleSessionName({
      workspaceId: "w/evil:prefix*",
      target: { kind: "pod_state", id: "id/with spaces!" },
    });
    expect(name).toMatch(/^[a-zA-Z0-9_=,.@-]{1,64}$/);
    expect(name).not.toContain(" ");
    expect(name).not.toContain("/");
  });

  it("truncates past 64 chars and appends a deterministic hash suffix", () => {
    const workspaceId = "w".repeat(30);
    const idA = `${"a".repeat(40)}A`;
    const idB = `${"a".repeat(40)}B`;
    const nameA = buildSandboxMountRoleSessionName({
      workspaceId,
      target: { kind: "pod", id: idA },
    });
    const nameB = buildSandboxMountRoleSessionName({
      workspaceId,
      target: { kind: "pod", id: idB },
    });
    // Both exactly at the cap, deterministic, and distinguishable despite
    // truncating to the same prefix (the differing tail lives in the hash).
    expect(nameA).toHaveLength(64);
    expect(nameB).toHaveLength(64);
    expect(nameA).toBe(
      buildSandboxMountRoleSessionName({
        workspaceId,
        target: { kind: "pod", id: idA },
      })
    );
    expect(nameA).not.toBe(nameB);
  });
});

describe("mintSandboxMountSession", () => {
  it.each([
    true,
    false,
  ])("sends the exact AssumeRole request (readOnly=%s)", async (readOnly) => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      stsSendMock.mockResolvedValue(assumeRoleCredentials());
      const policyResult = buildSandboxMountSessionPolicy({
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly }],
      });
      expect(policyResult.isOk()).toBe(true);
      if (policyResult.isErr()) {
        return;
      }

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly }],
        roleSessionName: "sbxmnt-conversation-a1b2c3-7d8e9f",
      });

      expect(result.isOk()).toBe(true);
      const input = sentAssumeRoleInput();
      expect(input.RoleArn).toBe(ROLE_ARN);
      expect(input.RoleSessionName).toBe("sbxmnt-conversation-a1b2c3-7d8e9f");
      expect(input.DurationSeconds).toBe(
        DEFAULT_SANDBOX_MOUNT_SESSION_DURATION_SECONDS
      );
      expect(input.Policy).toBe(policyResult.value.policyJson);
    });
  });

  it("includes the kms pair in the AssumeRole Policy when kmsKeyArn is set", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      stsSendMock.mockResolvedValue(assumeRoleCredentials());

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        kmsKeyArn:
          "arn:aws:kms:ap-southeast-2:372303522230:key/b29427d1-cbed-4d5c-8613-0aac204065db",
        roleSessionName: "sbxmnt-pod-x-y",
      });

      expect(result.isOk()).toBe(true);
      const policy = JSON.parse(sentAssumeRoleInput().Policy ?? "{}") as {
        Statement: { Sid: string }[];
      };
      expect(policy.Statement.map((s) => s.Sid)).toContain(
        "KmsForMountedBucket"
      );
    });
  });

  it("passes an explicit DurationSeconds through", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      stsSendMock.mockResolvedValue(assumeRoleCredentials());

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        durationSeconds: 900,
        roleSessionName: "sbxmnt-pod-x-y",
      });

      expect(result.isOk()).toBe(true);
      expect(sentAssumeRoleInput().DurationSeconds).toBe(900);
    });
  });

  it("maps the AssumeRole credentials onto the session", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      const credentials = assumeRoleCredentials();
      stsSendMock.mockResolvedValue(credentials);

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        roleSessionName: "sbxmnt-pod-x-y",
      });

      expect(result.isOk()).toBe(true);
      if (result.isErr()) {
        return;
      }
      expect(result.value.accessKeyId).toBe("ASIA-TEST");
      expect(result.value.secretAccessKey).toBe("secret-test");
      expect(result.value.sessionToken).toBe("token-test");
      expect(result.value.expiration).toBe(credentials.Credentials?.Expiration);
    });
  });

  // Live-proven 2026-11-05: the ECS task credentials ARE a role-chained
  // session for STS purposes, so any DurationSeconds above 3600 is rejected
  // with exactly this AWS message (the E1 battery hit it from the bastion;
  // production was wrongly assumed unchained). The minter must downgrade to
  // 3600 and retry rather than fail the sandbox mount.
  it("downgrades to 3600s and retries when the caller's credentials are role-chained", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      // The constructor already recorded the input by the time send runs, so
      // the last element is the CURRENT call's request.
      stsSendMock.mockImplementation(async () => {
        const current = assumeRoleInputs[assumeRoleInputs.length - 1];
        if ((current.DurationSeconds ?? 0) > 3_600) {
          throw new Error(
            "The requested DurationSeconds exceeds the 1 hour session limit for roles assumed by role chaining."
          );
        }
        return assumeRoleCredentials();
      });

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        roleSessionName: "sbxmnt-conversation-a1b2c3-7d8e9f",
      });

      expect(result.isOk()).toBe(true);
      expect(assumeRoleInputs).toHaveLength(2);
      expect(assumeRoleInputs[0]?.DurationSeconds).toBe(
        DEFAULT_SANDBOX_MOUNT_SESSION_DURATION_SECONDS
      );
      expect(assumeRoleInputs[1]?.DurationSeconds).toBe(3_600);
      // The retry keeps the same scoping policy and identity.
      expect(assumeRoleInputs[1]?.Policy).toBe(assumeRoleInputs[0]?.Policy);
      expect(assumeRoleInputs[1]?.RoleArn).toBe(ROLE_ARN);
      expect(assumeRoleInputs[1]?.RoleSessionName).toBe(
        "sbxmnt-conversation-a1b2c3-7d8e9f"
      );
    });
  });

  it("does not retry non-chaining AssumeRole failures", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      stsSendMock.mockRejectedValue(
        new Error("User: arn:aws:sts::123:assumed-role/other is not authorized")
      );

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        roleSessionName: "sbxmnt-conversation-a1b2c3-7d8e9f",
      });

      expect(result.isErr()).toBe(true);
      expect(assumeRoleInputs).toHaveLength(1);
    });
  });

  it("rejects out-of-range durations before any network call", async () => {
    resetMockState();
    for (const durationSeconds of [899, 43201]) {
      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        durationSeconds,
        roleSessionName: "sbxmnt-pod-x-y",
      });
      expect(result.isErr()).toBe(true);
    }
    expect(stsSendMock).not.toHaveBeenCalled();
  });

  it("rejects charset/length-invalid session names before any network call", async () => {
    resetMockState();
    for (const roleSessionName of [
      "",
      "has space",
      "x".repeat(65),
      "bad/slash",
    ]) {
      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        roleSessionName,
      });
      expect(result.isErr()).toBe(true);
    }
    expect(stsSendMock).not.toHaveBeenCalled();
  });

  it("rejects a second invalid session name after a first rejection (stateful-regex trap)", async () => {
    resetMockState();
    // A /g-flagged regex shared across .test() calls advances lastIndex on a
    // match; the NEXT validation of a differently-shaped invalid name must not
    // start its search mid-string and slip through to AssumeRole.
    const first = await mintSandboxMountSession({
      roleArn: ROLE_ARN,
      bucket: BUCKET,
      prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
      roleSessionName: "has space",
    });
    expect(first.isErr()).toBe(true);
    const second = await mintSandboxMountSession({
      roleArn: ROLE_ARN,
      bucket: BUCKET,
      prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
      roleSessionName: "bad/slash",
    });
    expect(second.isErr()).toBe(true);
    if (second.isErr()) {
      expect(second.error.message).toContain(
        "violates the AssumeRole constraints"
      );
    }
    expect(stsSendMock).not.toHaveBeenCalled();
  });

  it("propagates builder rejections without a network call", async () => {
    resetMockState();
    const result = await mintSandboxMountSession({
      roleArn: ROLE_ARN,
      bucket: BUCKET,
      prefixes: [{ prefix: `${MOUNT_PREFIX}/`, readOnly: false }],
      roleSessionName: "sbxmnt-pod-x-y",
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.message).toContain("no leading or trailing slash");
    }
    expect(stsSendMock).not.toHaveBeenCalled();
  });

  it("returns Err on incomplete credentials (a 200 proves nothing — E0 trap)", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      stsSendMock.mockResolvedValue({
        Credentials: { AccessKeyId: "ASIA-TEST" },
      });

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        roleSessionName: "sbxmnt-pod-x-y",
      });

      expect(result.isErr()).toBe(true);
    });
  });

  it("normalizes SDK failures into Err", async () => {
    await withEnvAsync({ AWS_REGION: "ap-southeast-2" }, async () => {
      resetMockState();
      stsSendMock.mockRejectedValue(new Error("Regionally disabled"));

      const result = await mintSandboxMountSession({
        roleArn: ROLE_ARN,
        bucket: BUCKET,
        prefixes: [{ prefix: MOUNT_PREFIX, readOnly: false }],
        roleSessionName: "sbxmnt-pod-x-y",
      });

      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error).toBeInstanceOf(Error);
        expect(result.error.message).toContain("Regionally disabled");
      }
    });
  });
});

describe("getSandboxStorageMountRoleArn", () => {
  // The module caches the caller-identity singleton; re-import fresh per test
  // so each observes its own mocked STS responses.
  beforeEach(() => {
    vi.resetModules();
    resetMockState();
  });

  it("returns the env override without any STS call", async () => {
    await withEnvAsync(
      {
        AWS_REGION: "ap-southeast-2",
        UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN:
          "arn:aws:iam::111122223333:role/custom",
      },
      async () => {
        const { getSandboxStorageMountRoleArn } = await import("./token");
        const result = await getSandboxStorageMountRoleArn();
        expect(result.isOk()).toBe(true);
        if (result.isOk()) {
          expect(result.value).toBe("arn:aws:iam::111122223333:role/custom");
        }
        expect(stsSendMock).not.toHaveBeenCalled();
      }
    );
  });

  it("constructs the ARN from a lazily-fetched caller identity", async () => {
    await withEnvAsync(
      {
        AWS_REGION: "ap-southeast-2",
        UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN: undefined,
      },
      async () => {
        stsSendMock.mockResolvedValue({
          Account: "372303522230",
          Arn: "arn:aws:sts::372303522230:assumed-role/ProssimaWorkspacesAdminRole/session",
        });
        const { getSandboxStorageMountRoleArn } = await import("./token");
        const result = await getSandboxStorageMountRoleArn();
        expect(result.isOk()).toBe(true);
        if (result.isOk()) {
          expect(result.value).toBe(ROLE_ARN);
        }
      }
    );
  });

  it("caches the identity lookup (one STS call across resolutions)", async () => {
    await withEnvAsync(
      {
        AWS_REGION: "ap-southeast-2",
        UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN: undefined,
      },
      async () => {
        stsSendMock.mockResolvedValue({
          Account: "372303522230",
          Arn: "arn:aws:sts::372303522230:assumed-role/x/y",
        });
        const { getSandboxStorageMountRoleArn } = await import("./token");
        await getSandboxStorageMountRoleArn();
        await getSandboxStorageMountRoleArn();
        expect(stsSendMock).toHaveBeenCalledTimes(1);
      }
    );
  });

  it("returns Err when GetCallerIdentity fails", async () => {
    await withEnvAsync(
      {
        AWS_REGION: "ap-southeast-2",
        UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN: undefined,
      },
      async () => {
        stsSendMock.mockRejectedValue(new Error("sts down"));
        const { getSandboxStorageMountRoleArn } = await import("./token");
        const result = await getSandboxStorageMountRoleArn();
        expect(result.isErr()).toBe(true);
      }
    );
  });
});

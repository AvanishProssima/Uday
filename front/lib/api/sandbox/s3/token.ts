import config from "@app/lib/api/config";
import fileStorageConfig from "@app/lib/file_storage/config";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import {
  AssumeRoleCommand,
  GetCallerIdentityCommand,
  STSClient,
} from "@aws-sdk/client-sts";
import { createHash } from "crypto";

/**
 * Mint prefix-scoped, short-lived AWS STS sessions for sandbox S3 mounts.
 *
 * AWS analog of the GCS downscoping machinery (sandbox/gcs/token.ts): one call
 * mints ONE mount target's session (the per-target blast-radius model — callers
 * pass a single prefix per mount, mirroring how the GCS adapter keeps one token
 * per target). Sessions are consumed by the remount-on-wake flow (E2); nothing
 * in this module is wired into the sandbox lifecycle yet.
 *
 * INTERSECTION SEMANTICS (the trap that shapes everything here): AWS evaluates
 * the inline session policy in INTERSECTION with the assumed role's
 * identity-based policy — the OPPOSITE of GCP CAB's standalone downscoping.
 * The role (aws_iam_role.sandbox_storage_mount, infra/aws/ecs_app.tf) already
 * grants s3 on the private-uploads bucket; the session policy here NARROWS that
 * to the mount prefix. A future "tightening" of the role's identity policy
 * below the session policy therefore silently breaks every sandbox mount.
 * Diagnostic rule: a probe showing MORE access than expected means the identity
 * policy is too fat; LESS and the session policy typo'd the prefix.
 *
 * Scoping must ride AssumeRole: E0 verified live (2026-09-21, #20) that STS
 * GetSessionToken accepts a Policy parameter with HTTP 200 and then IGNORES it
 * — the session comes back unscoped. A 200 from STS proves nothing about
 * scoping; only a negative battery does (scripts/e1_verify_session_scoping.ts).
 */

export interface SandboxMountSessionPrefix {
  /**
   * Object key prefix within the bucket, no leading or trailing slash, e.g.
   * `w/{workspaceId}/conversations/{conversationId}/files`. Conditions below
   * append their own separators, so a trailing slash would produce a
   * `//`-shape condition and silently break listing (the GCS contract at
   * sandbox/gcs/token.ts, preserved here). Malformed prefixes are REJECTED,
   * never silently normalized — a caller bug must surface, not hide.
   */
  prefix: string;
  readOnly: boolean;
}

export interface SandboxMountSession {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration: Date;
}

/** The mount a session name identifies (the FileSystemMount / SandboxOnlyMount kinds). */
export interface SandboxMountSessionNameTarget {
  kind: "conversation" | "pod" | "pod_sandbox_functions" | "pod_state";
  id: string;
}

/**
 * 12h — the STS AssumeRole hard ceiling (900..43200s). Must not exceed the
 * role's Terraform max_session_duration. E2B sandboxes live up to 24h with
 * idle auto-pause; every wake remounts with a FRESH session (the E0-locked
 * remount-on-wake contract), so expiry only threatens a sandbox that stays
 * ACTIVE past 12h without a single pause — E2 may schedule a proactive
 * remount near expiry for that residual case.
 *
 * When the CALLER's credentials are themselves a role-chained session (live-
 * proven 2026-11-05: the ECS task credentials are), STS caps any AssumeRole
 * at CHAINED_ROLE_SESSION_LIMIT_SECONDS regardless of this default; the
 * minter downgrades and retries in that case (see mintSandboxMountSession).
 */
export const DEFAULT_SANDBOX_MOUNT_SESSION_DURATION_SECONDS = 43_200;

const ASSUME_ROLE_MIN_DURATION_SECONDS = 900;
const ASSUME_ROLE_MAX_DURATION_SECONDS = 43_200;

/** AWS caps chained-role AssumeRole sessions at 1h, ignoring max_session_duration. */
export const CHAINED_ROLE_SESSION_LIMIT_SECONDS = 3_600;

function isRoleChainingDurationError(err: unknown): boolean {
  return (
    err instanceof Error &&
    err.message.includes(
      "exceeds the 1 hour session limit for roles assumed by role chaining"
    )
  );
}

/** Inline session policies are capped at 2048 characters of serialized JSON. */
const INLINE_SESSION_POLICY_MAX_JSON_LENGTH = 2_048;

const ROLE_SESSION_NAME_MAX_LENGTH = 64;
const ROLE_SESSION_NAME_HASH_LENGTH = 8;
// AssumeRole RoleSessionName charset: [a-zA-Z0-9_=,.@-] only. Two literals on
// purpose: a /g regex is STATEFUL under .test() — lastIndex advances on a
// match, so the NEXT .test() on a different string starts mid-string and can
// judge an invalid name valid. Validation uses the flagless form; only
// replace() takes the /g one (replace itself always starts at 0).
const ROLE_SESSION_NAME_INVALID_CHARS = /[^a-zA-Z0-9_=,.@-]/;
const ROLE_SESSION_NAME_INVALID_CHARS_GLOBAL = /[^a-zA-Z0-9_=,.@-]/g;

/**
 * Must match aws_iam_role.sandbox_storage_mount in infra/aws/ecs_app.tf
 * (`${local.name_prefix}-sandbox-storage-mount-role`, prod name below). The
 * UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN env (optional) overrides this for
 * non-prod accounts or a renamed role; keep the two literals in lockstep.
 */
const SANDBOX_STORAGE_MOUNT_ROLE_NAME =
  "prossima-prod-sandbox-storage-mount-role";

// Commercial AWS partition. The TF bucket policies use the same arn:aws:s3
// shape; a partition migration would be a coordinated change anyway.
const S3_ARN_PREFIX = "arn:aws:s3:::";

interface SessionPolicyStatement {
  Sid: string;
  Effect: "Allow";
  Action: string[];
  Resource: string[];
  Condition?: { StringLike: { "s3:prefix": string[] } };
}

function validateMountPrefix(prefix: string): Result<void, Error> {
  if (prefix.trim().length === 0) {
    return new Err(
      new Error(
        `Sandbox mount prefix is empty or whitespace-only: "${prefix}".`
      )
    );
  }
  if (prefix.startsWith("/") || prefix.endsWith("/")) {
    return new Err(
      new Error(
        `Sandbox mount prefix must carry no leading or trailing slash: "${prefix}".`
      )
    );
  }
  return new Ok(undefined);
}

/**
 * Build the inline session policy restricting a session to the given prefixes
 * within one bucket. Per prefix (the exact shape E0 live-tested in
 * .scratch/e0-mountpoint/session-policy.json):
 *
 *  - s3:ListBucket on the bucket, StringLike s3:prefix ∈
 *    ["{p}", "{p}/", "{p}/*"] — the three forms cover the bare directory, its
 *    children, and recursive delimiters.
 *  - s3:GetObject/PutObject/DeleteObject on arn:aws:s3:::{bucket}/{p}/*
 *    (readOnly drops Put/Delete — an extracted token cannot write there).
 *
 * When `kmsKeyArn` is set (REQUIRED for SSE-KMS buckets — the C6 app buckets
 * encrypt with the foundation CMK), one additional statement grants
 * kms:Decrypt/kms:GenerateDataKey on that key (Resource-scoped, deliberately
 * unconditional — see the statement's comment). Intersection semantics make
 * this mandatory in the session policy TOO, not just the role's identity
 * policy: with a session policy present, the kms:GenerateDataKey embedded in
 * every PutObject must be allowed in BOTH layers or the write dies
 * AccessDenied (live-learned 2026-09-21, E1 battery — E0 never hit this
 * because its throwaway bucket was SSE-S256). Omit it only for non-KMS
 * buckets (LocalStack, SSE-S256).
 *
 * Fails (Err, never truncates) if the serialized policy exceeds the 2048-char
 * inline-policy cap: production prefixes are short, so a breach means a caller
 * is feeding garbage, which must surface here rather than at AssumeRole time.
 */
export function buildSandboxMountSessionPolicy({
  bucket,
  prefixes,
  kmsKeyArn,
}: {
  bucket: string;
  prefixes: SandboxMountSessionPrefix[];
  kmsKeyArn?: string;
}): Result<{ policyJson: string }, Error> {
  if (prefixes.length === 0) {
    return new Err(
      new Error("buildSandboxMountSessionPolicy requires >= 1 prefix.")
    );
  }
  if (bucket.trim().length === 0) {
    return new Err(new Error(`S3 bucket name is empty or whitespace-only.`));
  }

  const statements: SessionPolicyStatement[] = [];
  for (let i = 0; i < prefixes.length; i++) {
    const { prefix, readOnly } = prefixes[i];
    const prefixResult = validateMountPrefix(prefix);
    if (prefixResult.isErr()) {
      return prefixResult;
    }
    statements.push({
      Sid: `ListOnlyPrefix${i}`,
      Effect: "Allow",
      Action: ["s3:ListBucket"],
      Resource: [`${S3_ARN_PREFIX}${bucket}`],
      Condition: {
        StringLike: { "s3:prefix": [prefix, `${prefix}/`, `${prefix}/*`] },
      },
    });
    statements.push({
      Sid: `ObjectsOnlyPrefix${i}`,
      Effect: "Allow",
      // Non-readOnly adds the multipart pair: litestream's s3 driver uploads
      // via the aws-sdk-go-v2 s3manager uploader (multipart for LTX files
      // over the 5 MB part size — snapshot LTX files exceed it), whose
      // failure path aborts the upload (AbortMultipartUpload) and recovery
      // lists its parts (ListMultipartUploadParts). E5, #25. Additive for
      // mount sessions too — the shared builder (they never exercised it;
      // E4's live battery proved writes without it).
      Action: readOnly
        ? ["s3:GetObject"]
        : [
            "s3:GetObject",
            "s3:PutObject",
            "s3:DeleteObject",
            "s3:AbortMultipartUpload",
            "s3:ListMultipartUploadParts",
          ],
      Resource: [`${S3_ARN_PREFIX}${bucket}/${prefix}/*`],
    });
  }

  if (kmsKeyArn !== undefined) {
    // See the JSDoc: without this statement in the SESSION policy, the
    // kms:GenerateDataKey embedded in every PutObject to an SSE-KMS bucket
    // dies in the intersection even when the role's identity policy grants
    // it. NO kms:s3:arn condition here — live-probed 2026-09-21 (E1 ladder
    // A/B/C): S3-initiated crypto calls carry no matchable kms:s3:arn value
    // in this evaluation path, so BOTH StringEquals(bucket) and
    // StringLike(bucket + bucket/*) DENY every write while the unconditional
    // Resource-scoped statement works. Containment = the named key only,
    // intersected with the identity policy's same-key grant, alongside S3
    // statements that bound every object path to the mount prefix.
    statements.push({
      Sid: "KmsForMountedBucket",
      Effect: "Allow",
      Action: ["kms:Decrypt", "kms:GenerateDataKey"],
      Resource: [kmsKeyArn],
    });
  }

  const policyJson = JSON.stringify({
    Version: "2012-10-17",
    Statement: statements,
  });
  if (policyJson.length > INLINE_SESSION_POLICY_MAX_JSON_LENGTH) {
    return new Err(
      new Error(
        `Session policy JSON is ${policyJson.length} characters, over the ` +
          `${INLINE_SESSION_POLICY_MAX_JSON_LENGTH}-character inline session policy cap.`
      )
    );
  }
  return new Ok({ policyJson });
}

/**
 * Build an AssumeRole RoleSessionName for one mount target: sanitized to the
 * STS charset, capped at 64 chars, with a short hash suffix of the pre-
 * truncation string so long ids that truncate to the same prefix stay
 * distinguishable in CloudTrail. `purpose` separates consumers in CloudTrail
 * (`sbxmnt` = sandbox mounts, `sbxls3` = the pod-state litestream session —
 * E5); the default keeps every existing caller's names byte-identical. A
 * closed union on purpose — a typo must fail compilation, not mint under a
 * name nobody greps CloudTrail for.
 */
export type SandboxMountSessionPurpose = "sbxmnt" | "sbxls3";

export function buildSandboxMountRoleSessionName({
  workspaceId,
  target,
  purpose = "sbxmnt",
}: {
  workspaceId: string;
  target: SandboxMountSessionNameTarget;
  purpose?: SandboxMountSessionPurpose;
}): string {
  const raw = `${purpose}-${target.kind}-${workspaceId}-${target.id}`;
  const sanitized = raw.replace(ROLE_SESSION_NAME_INVALID_CHARS_GLOBAL, "-");
  if (sanitized.length <= ROLE_SESSION_NAME_MAX_LENGTH) {
    return sanitized;
  }
  const hash = createHash("sha256")
    .update(raw)
    .digest("hex")
    .slice(0, ROLE_SESSION_NAME_HASH_LENGTH);
  const truncated = sanitized.slice(
    0,
    ROLE_SESSION_NAME_MAX_LENGTH - ROLE_SESSION_NAME_HASH_LENGTH - 1
  );
  return `${truncated}-${hash}`;
}

function isValidRoleSessionName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= ROLE_SESSION_NAME_MAX_LENGTH &&
    !ROLE_SESSION_NAME_INVALID_CHARS.test(name)
  );
}

/**
 * Mint one mount target's STS session: AssumeRole on the sandbox storage mount
 * role with the inline session policy narrowing the role's bucket-wide grant
 * to the mount prefix(es). Credentials resolve through the AMBIENT chain (the
 * front task role on ECS — the same default-chain pattern as the file_storage
 * S3 client); no static keys anywhere.
 *
 * ROLE-CHAINING CAP (live-learned 2026-09-21 E1 battery; live-proven IN
 * PRODUCTION 2026-11-05): when the caller's ambient credentials are
 * themselves an assumed-role session, AWS caps DurationSeconds at 3600
 * regardless of the role's max_session_duration. The ECS task credentials
 * ARE such a session (every sandbox mount minted from Fargate hit the cap
 * until 2026-11-05), so the minter now detects the chaining rejection and
 * retries once at CHAINED_ROLE_SESSION_LIMIT_SECONDS — callers need not know
 * which kind of principal they run under.
 */
export async function mintSandboxMountSession({
  roleArn,
  bucket,
  prefixes,
  kmsKeyArn,
  durationSeconds = DEFAULT_SANDBOX_MOUNT_SESSION_DURATION_SECONDS,
  roleSessionName,
}: {
  roleArn: string;
  bucket: string;
  prefixes: SandboxMountSessionPrefix[];
  /** Required for SSE-KMS buckets (see buildSandboxMountSessionPolicy). */
  kmsKeyArn?: string;
  durationSeconds?: number;
  roleSessionName: string;
}): Promise<Result<SandboxMountSession, Error>> {
  if (prefixes.length === 0) {
    return new Err(new Error("mintSandboxMountSession requires >= 1 prefix."));
  }
  if (
    durationSeconds < ASSUME_ROLE_MIN_DURATION_SECONDS ||
    durationSeconds > ASSUME_ROLE_MAX_DURATION_SECONDS
  ) {
    return new Err(
      new Error(
        `DurationSeconds ${durationSeconds} is outside the AssumeRole range ` +
          `${ASSUME_ROLE_MIN_DURATION_SECONDS}..${ASSUME_ROLE_MAX_DURATION_SECONDS}.`
      )
    );
  }
  if (!isValidRoleSessionName(roleSessionName)) {
    return new Err(
      new Error(
        `RoleSessionName "${roleSessionName}" violates the AssumeRole constraints ` +
          `(1..${ROLE_SESSION_NAME_MAX_LENGTH} chars of [a-zA-Z0-9_=,.@-]).`
      )
    );
  }

  const policyResult = buildSandboxMountSessionPolicy({
    bucket,
    prefixes,
    kmsKeyArn,
  });
  if (policyResult.isErr()) {
    return policyResult;
  }

  try {
    // Client per call: minting happens once per mount (sandbox create + wake),
    // so caching buys nothing. AWS_REGION is injected on the front task defs.
    const client = new STSClient({ region: fileStorageConfig.getAwsRegion() });
    const sendAssumeRole = (duration: number) =>
      client.send(
        new AssumeRoleCommand({
          RoleArn: roleArn,
          RoleSessionName: roleSessionName,
          DurationSeconds: duration,
          Policy: policyResult.value.policyJson,
        })
      );
    // Live-proven 2026-11-05: the ECS task credentials are a role-chained
    // session, so STS rejects any DurationSeconds above 1h with exactly this
    // error. Downgrade once and retry — the mount then carries a 1h session
    // and the E0-locked remount-on-wake contract re-stages fresh credentials.
    const sendAssumeRoleWithChainingFallback = async () => {
      try {
        return await sendAssumeRole(durationSeconds);
      } catch (err) {
        if (
          durationSeconds > CHAINED_ROLE_SESSION_LIMIT_SECONDS &&
          isRoleChainingDurationError(err)
        ) {
          return await sendAssumeRole(CHAINED_ROLE_SESSION_LIMIT_SECONDS);
        }
        throw err;
      }
    };
    const response = await sendAssumeRoleWithChainingFallback();

    const credentials = response.Credentials;
    if (
      !credentials?.AccessKeyId ||
      !credentials.SecretAccessKey ||
      !credentials.SessionToken ||
      !credentials.Expiration
    ) {
      return new Err(
        new Error(
          "STS AssumeRole returned incomplete credentials (E0 trap: a 200 from STS proves nothing about scoping — verify with the negative battery)."
        )
      );
    }

    return new Ok({
      accessKeyId: credentials.AccessKeyId,
      secretAccessKey: credentials.SecretAccessKey,
      sessionToken: credentials.SessionToken,
      expiration: credentials.Expiration,
    });
  } catch (err) {
    return new Err(normalizeError(err));
  }
}

// Lazily-cached caller identity (account + partition) for role-ARN
// construction — the authClientPromise singleton pattern from sandbox/gcs/token.ts.
// Failures cache too (mirrors the GCS singleton); a poisoned entry self-heals
// on the next process restart.
let callerIdentityPromise: Promise<
  Result<{ account: string; partition: string }, Error>
> | null = null;

function getCallerIdentity(): Promise<
  Result<{ account: string; partition: string }, Error>
> {
  if (!callerIdentityPromise) {
    callerIdentityPromise = (async () => {
      try {
        const client = new STSClient({
          region: fileStorageConfig.getAwsRegion(),
        });
        const response = await client.send(new GetCallerIdentityCommand());
        const account = response.Account;
        const arn = response.Arn;
        // The caller ARN's second colon-separated element is the partition
        // (e.g. "aws"); the role ARN we build must use the same one.
        const partition = arn?.split(":")[1];
        if (!account || !partition) {
          return new Err(
            new Error(
              `STS GetCallerIdentity returned an unusable response (account=${account}, arn=${arn}).`
            )
          );
        }
        return new Ok({ account, partition });
      } catch (err) {
        return new Err(normalizeError(err));
      }
    })();
  }
  return callerIdentityPromise;
}

/**
 * Resolve the sandbox storage mount role ARN for minting: the optional
 * UDAY_SANDBOX_STORAGE_MOUNT_ROLE_ARN env override when set, else the ARN
 * constructed from one lazily-cached GetCallerIdentity and the TF-managed role
 * name. Lazy on purpose — until E2 wires remount-on-wake, this module is
 * dormant and must add zero boot-time network calls.
 */
export async function getSandboxStorageMountRoleArn(): Promise<
  Result<string, Error>
> {
  const override = config.getOptionalSandboxStorageMountRoleArn();
  if (override !== undefined) {
    return new Ok(override);
  }
  const identity = await getCallerIdentity();
  if (identity.isErr()) {
    return identity;
  }
  return new Ok(
    `arn:${identity.value.partition}:iam::${identity.value.account}:role/${SANDBOX_STORAGE_MOUNT_ROLE_NAME}`
  );
}

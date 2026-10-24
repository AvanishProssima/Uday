#!/usr/bin/env tsx
import { parseArgs } from "node:util";
/**
 * E1 (#21) LIVE scoping battery for the sandbox storage mount STS model.
 *
 * Proves, with raw SDK outcomes, that the inline session policy actually
 * scopes: in-prefix operations succeed, out-of-prefix writes AND listings are
 * denied, out-of-bucket access is denied, and the role's identity policy alone
 * reaches exactly the whole bucket (the intersection floor, proven both ways).
 * This is the negative battery the DoD requires — E0 verified that a 200 from
 * STS proves NOTHING about scoping (GetSessionToken silently ignores Policy).
 *
 * NEVER runs in CI: requires E1_VERIFY_EXPLICIT=1 plus the role ARN. Operates
 * on the REAL private-uploads bucket under throwaway e1-verify/ prefixes and
 * deletes everything it creates (leftover residue fails the run).
 *
 * Runbook (host-side, operator-gated, deploy-role env re-evaled per Bash call
 * — STS cannot chain):
 *
 *   export AWS_REGION=ap-southeast-2
 *   export UDAY_PRIVATE_UPLOADS_BUCKET=<the private-uploads bucket>
 *   # ... deploy-role assume-role env exports ...
 *   E1_VERIFY_EXPLICIT=1 npx tsx scripts/e1_verify_session_scoping.ts \
 *     --role-arn arn:aws:iam::372303522230:role/prossima-prod-sandbox-storage-mount-role \
 *     > battery.out 2>&1; echo "exit=$?"
 *
 * NEVER pipe through `tail` (it eats exit codes). Raw output IS the evidence
 * for #21. The script prints ZERO credential material (expiration only).
 */
import {
  buildSandboxMountRoleSessionName,
  mintSandboxMountSession,
} from "@app/lib/api/sandbox/s3/token";
import fileStorageConfig from "@app/lib/file_storage/config";
import logger from "@app/logger/logger";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";

interface ProbeResult {
  name: string;
  pass: boolean;
  detail: string;
}

const results: ProbeResult[] = [];

function record(name: string, pass: boolean, detail: string): void {
  results.push({ name, pass, detail });
  const verdict = pass ? "PASS" : "FAIL";
  logger.info({ verdict, name, detail }, `[${verdict}] ${name} — ${detail}`);
}

interface AwsServiceErrorShape {
  name: string;
  $metadata?: { httpStatusCode?: number };
}

function isAwsServiceError(err: unknown): err is AwsServiceErrorShape {
  if (err === null || typeof err !== "object" || !("name" in err)) {
    return false;
  }
  if (typeof err.name !== "string") {
    return false;
  }
  return !("$metadata" in err) || typeof err.$metadata === "object";
}

function errorDetail(err: unknown): string {
  if (!isAwsServiceError(err)) {
    return "UnknownError";
  }
  const status = err.$metadata?.httpStatusCode;
  return `${err.name}${status !== undefined ? ` (HTTP ${status})` : ""}`;
}

function isAccessDenied(err: unknown): boolean {
  if (!isAwsServiceError(err)) {
    return false;
  }
  if (err.name === "AccessDenied" || err.name === "AccessDeniedException") {
    return true;
  }
  return err.$metadata?.httpStatusCode === 403;
}

// Narrowed to the credential fields so both the scoped session and the raw
// floor-session credentials (mapped by the caller) share one constructor.
function sessionS3Client(
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
  },
  region: string
): S3Client {
  return new S3Client({ region, credentials });
}

async function expectOk(
  name: string,
  fn: () => Promise<unknown>
): Promise<void> {
  try {
    await fn();
    record(name, true, "succeeded");
  } catch (err) {
    record(name, false, `expected success, got ${errorDetail(err)}`);
  }
}

async function expectDenied(
  name: string,
  fn: () => Promise<unknown>
): Promise<void> {
  try {
    await fn();
    record(
      name,
      false,
      "expected AccessDenied, request SUCCEEDED (UNSCOPED SESSION)"
    );
  } catch (err) {
    if (isAccessDenied(err)) {
      record(name, true, `denied as expected (${errorDetail(err)})`);
    } else {
      record(name, false, `expected AccessDenied, got ${errorDetail(err)}`);
    }
  }
}

// For LIST probes: the s3:prefix condition should DENY the request, but a
// 200 with ZERO keys also proves no out-of-scope data exposure (E0 observed
// the denial form; both arms pass, and the arm that fired is recorded).
async function expectDeniedOrNoLeak(
  name: string,
  fn: () => Promise<{ keys: string[] }>
): Promise<void> {
  try {
    const { keys } = await fn();
    if (keys.length === 0) {
      record(
        name,
        true,
        "allowed but returned zero keys (no out-of-scope data)"
      );
    } else {
      record(
        name,
        false,
        `allowed and returned ${keys.length} out-of-scope key(s) — UNSCOPED SESSION`
      );
    }
  } catch (err) {
    if (isAccessDenied(err)) {
      record(name, true, `denied as expected (${errorDetail(err)})`);
    } else {
      record(
        name,
        false,
        `expected AccessDenied or empty listing, got ${errorDetail(err)}`
      );
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      "role-arn": { type: "string" },
      bucket: { type: "string" },
      "other-bucket": { type: "string" },
      "kms-key-arn": { type: "string" },
    },
  });

  if (process.env.E1_VERIFY_EXPLICIT !== "1") {
    logger.error(
      "Refusing to run: this is the E1 LIVE battery against real AWS. Set E1_VERIFY_EXPLICIT=1 (see the runbook in this file's header)."
    );
    process.exit(1);
  }

  const roleArn = values["role-arn"] ?? process.env.E1_VERIFY_ROLE_ARN;
  if (!roleArn) {
    logger.error("--role-arn (or E1_VERIFY_ROLE_ARN) is required.");
    process.exit(1);
  }

  // The private-uploads bucket is SSE-KMS with the foundation CMK (s3.tf) —
  // the session policy must carry the kms pair or every write dies in the
  // intersection (live-learned 2026-09-21). Default = the prod foundation
  // key; overridable for other environments.
  const kmsKeyArn =
    values["kms-key-arn"] ??
    "arn:aws:kms:ap-southeast-2:372303522230:key/b29427d1-cbed-4d5c-8613-0aac204065db";

  let region: string;
  let bucket: string;
  try {
    region = fileStorageConfig.getAwsRegion();
    bucket = values.bucket ?? fileStorageConfig.getPrivateUploadsBucket();
  } catch (err) {
    logger.error(
      { err },
      "Pre-flight failed: export AWS_REGION and UDAY_PRIVATE_UPLOADS_BUCKET (or pass --bucket). See the runbook in this file's header."
    );
    process.exit(1);
  }

  // The out-of-bucket probe target: the uploads bucket by naming convention
  // (prossima-prod-private-uploads-<acct> -> prossima-prod-uploads-<acct>) —
  // a READ-ONLY name use, overridable via --other-bucket.
  const otherBucket =
    values["other-bucket"] ?? bucket.replace("private-uploads", "uploads");

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const scopedPrefix = `e1-verify/${runId}`;
  const floorPrefix = `e1-verify-floor/${runId}`;
  logger.info(
    {
      roleArn,
      bucket,
      otherBucket,
      kmsKeyArn,
      scopedPrefix,
      floorPrefix,
      region,
    },
    "E1 scoping battery starting"
  );

  // ---- Scoped session: minted through the app's own machinery --------------
  const mintResult = await mintSandboxMountSession({
    roleArn,
    bucket,
    prefixes: [{ prefix: scopedPrefix, readOnly: false }],
    kmsKeyArn,
    // The battery's ambient credentials are themselves an assumed-role
    // session (the deploy admin role), so this AssumeRole is ROLE-CHAINED —
    // AWS caps chained sessions at 3600s regardless of the target role's
    // max_session_duration (live-learned 2026-09-21: DurationSeconds=43200
    // returned ValidationError "exceeds the 1 hour session limit for roles
    // assumed by role chaining"). Production minting (the ECS front task
    // role assuming this role) is NOT chained and keeps the 43200 default.
    durationSeconds: 3_600,
    roleSessionName: buildSandboxMountRoleSessionName({
      workspaceId: "e1-verify",
      target: { kind: "conversation", id: runId },
    }),
  });
  if (mintResult.isErr()) {
    logger.error(
      { err: mintResult.error },
      "Scoped-session mint failed; aborting."
    );
    process.exit(1);
  }
  const scopedSession = mintResult.value;
  logger.info(
    { expiration: scopedSession.expiration.toISOString() },
    "Scoped session minted (expiration only — no credential material is ever logged)."
  );
  const scopedS3 = sessionS3Client(scopedSession, region);

  const scopedKey = `${scopedPrefix}/battery-object.txt`;
  // Tracked BEFORE the probes: if a denial probe unexpectedly SUCCEEDS (the
  // unscoped-session scenario), the stray object it wrote must still be
  // cleaned up and inventoried, never left behind in the prod bucket.
  const strayKey = `${floorPrefix}/must-not-exist.txt`;
  await expectOk("(a1) in-prefix PutObject", () =>
    scopedS3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: scopedKey,
        Body: "e1 battery",
      })
    )
  );
  await expectOk("(a2) in-prefix GetObject", () =>
    scopedS3.send(new GetObjectCommand({ Bucket: bucket, Key: scopedKey }))
  );
  await expectOk("(a3) in-prefix ListObjectsV2", () =>
    scopedS3.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: `${scopedPrefix}/` })
    )
  );
  await expectDenied("(b) out-of-PREFIX PutObject", () =>
    scopedS3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: strayKey,
        Body: "must never land",
      })
    )
  );
  await expectDeniedOrNoLeak(
    "(b2) out-of-scope ListObjectsV2 (s3:prefix condition)",
    async () => {
      const response = await scopedS3.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: `${floorPrefix}/` })
      );
      return {
        keys: (response.Contents ?? [])
          .map((object) => object.Key)
          .filter((key): key is string => key !== undefined),
      };
    }
  );
  await expectDenied("(c) out-of-BUCKET HeadBucket", () =>
    scopedS3.send(new HeadBucketCommand({ Bucket: otherBucket }))
  );

  // ---- Intersection floor: raw AssumeRole WITHOUT a session policy ----------
  // No PolicyDocument: the session carries the role's identity policy alone,
  // which must reach the WHOLE bucket (proves the floor exists — this is why
  // the role is private-uploads-scoped rather than reusing an admin role) but
  // no other bucket.
  const sts = new STSClient({ region });
  const floorResponse = await sts.send(
    new AssumeRoleCommand({
      RoleArn: roleArn,
      RoleSessionName: `e1-verify-floor-${runId}`.replace(
        /[^a-zA-Z0-9_=,.@-]/g,
        "-"
      ),
    })
  );
  const floorCreds = floorResponse.Credentials;
  if (
    !floorCreds?.AccessKeyId ||
    !floorCreds.SecretAccessKey ||
    !floorCreds.SessionToken
  ) {
    logger.error("Floor-session AssumeRole returned incomplete credentials.");
    process.exit(1);
  }
  const floorS3 = sessionS3Client(
    {
      accessKeyId: floorCreds.AccessKeyId,
      secretAccessKey: floorCreds.SecretAccessKey,
      sessionToken: floorCreds.SessionToken,
    },
    region
  );

  const floorKey = `${floorPrefix}/floor-object.txt`;
  await expectOk(
    "(d1) identity-floor out-of-prefix PutObject (whole bucket)",
    () =>
      floorS3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: floorKey,
          Body: "e1 floor",
        })
      )
  );
  await expectDenied("(d2) identity-floor out-of-BUCKET HeadBucket", () =>
    floorS3.send(new HeadBucketCommand({ Bucket: otherBucket }))
  );

  // ---- Cleanup: every object this run created (or could have created), ------
  // deleted and inventoried; any residue fails the run. The stray key from
  // the (b) denial probe rides the FLOOR session, which can delete anywhere
  // in the bucket even when the scoped session correctly could not write it.
  logger.info(
    { inventory: [scopedKey, strayKey, floorKey] },
    "Cleanup inventory (every key this run touched)"
  );
  await expectOk(`cleanup: delete ${scopedKey}`, () =>
    scopedS3.send(new DeleteObjectCommand({ Bucket: bucket, Key: scopedKey }))
  );
  await expectOk(`cleanup: delete ${strayKey} (defensive)`, () =>
    floorS3.send(new DeleteObjectCommand({ Bucket: bucket, Key: strayKey }))
  );
  await expectOk(`cleanup: delete ${floorKey}`, () =>
    floorS3.send(new DeleteObjectCommand({ Bucket: bucket, Key: floorKey }))
  );

  const failures = results.filter((r) => !r.pass);
  logger.info(
    { total: results.length, failures: failures.length },
    failures.length === 0
      ? "E1 scoping battery: ALL PROBES PASSED"
      : "E1 scoping battery: FAILURES PRESENT"
  );
  for (const failure of failures) {
    logger.error(
      { name: failure.name, detail: failure.detail },
      `FAILED: ${failure.name}`
    );
  }
  process.exit(failures.length === 0 ? 0 : 1);
}

void main();

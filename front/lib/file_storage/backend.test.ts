import { GCSStorageBackend, getBucketInstance } from "@app/lib/file_storage";
import type { StorageBackend } from "@app/lib/file_storage/backend";
import storageConfig from "@app/lib/file_storage/config";
import { S3StorageBackend } from "@app/lib/file_storage/s3";
import { isStorageNotFound } from "@app/lib/file_storage/types";
import { EnvironmentConfig } from "@app/types/shared/utils/config";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

/**
 * Contract suite for {@link StorageBackend}. Parametrized over both backends
 * (GCS and S3) so a behavior drift between them fails here.
 *
 * Running against a real bucket is OPT-IN: set UDAY_TEST_STORAGE_BACKEND=gcs|s3
 * plus the backend's bucket + creds env. Without it, the suite skips except for
 * the always-on structural / type-conformance checks.
 *
 * IMPORTANT — every live command below MUST pass
 * `--config vitest.storage.config.mjs`. The default vite.config.mjs runs
 * vite.globalSetup.ts, which requires a test database, runs migrations, and
 * REPLACES process.env — dropping the UDAY_TEST_* / AWS_* inputs and stubbing
 * UDAY_UPLOAD_BUCKET / UDAY_PRIVATE_UPLOADS_BUCKET to fake names — so a live
 * run under the default config either fails to boot or validates nothing.
 *
 * Single bucket, GCS:
 *   UDAY_TEST_STORAGE_BACKEND=gcs UDAY_TEST_STORAGE_BUCKET=<bucket> \
 *   SERVICE_ACCOUNT=<path-or-json> \
 *   npx vitest --config vitest.storage.config.mjs --run lib/file_storage/backend.test.ts
 *
 * Single bucket, S3:
 *   UDAY_TEST_STORAGE_BACKEND=s3 UDAY_TEST_STORAGE_BUCKET=<bucket> \
 *   AWS_REGION=<region> AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
 *   npx vitest --config vitest.storage.config.mjs --run lib/file_storage/backend.test.ts
 *
 * C6 multi-bucket reachability smoke (S3-only — see the block below):
 *   STORAGE_BACKEND=s3 \
 *   UDAY_TEST_STORAGE_BUCKETS=<the 8 configured front buckets, comma-separated> \
 *   AWS_REGION=<region> AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
 *   npx vitest --config vitest.storage.config.mjs --run lib/file_storage/backend.test.ts
 */

// Centralized test-configuration resolver. Routes the optional test env vars
// through EnvironmentConfig (the project's config layer, [GEN11]) rather than
// reading process.env directly, so test config goes through the same validated
// path as application config. Returns undefined when a var is unset; the live
// suites skip on undefined rather than constructing a backend with no bucket.
function getStorageContractTestConfig(): {
  backend: string | undefined;
  bucket: string | undefined;
} {
  return {
    backend: EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_TEST_STORAGE_BACKEND"
    ),
    bucket: EnvironmentConfig.getOptionalEnvVariable(
      "UDAY_TEST_STORAGE_BUCKET"
    ),
  };
}

const { backend: BACKEND, bucket: BUCKET } = getStorageContractTestConfig();
// Single-bucket live gate: requires BOTH the backend AND the singular bucket.
// The explicit BUCKET check matters when only the multi-bucket smoke is opted
// in: the backend var alone must not activate this suite with an undefined
// bucket. This suite intentionally keeps GCS support — its purpose (with the
// cross-protocol block below) is GCS↔S3 parity; the S3-only rule applies to
// the multi-bucket smoke alone.
const CAN_RUN_SINGLE =
  (BACKEND === "gcs" || BACKEND === "s3") && BUCKET !== undefined;
const itLive = CAN_RUN_SINGLE ? it : it.skip;

function makeBackend(): StorageBackend {
  if (BUCKET === undefined) {
    throw new Error(
      "UDAY_TEST_STORAGE_BUCKET is required for the single-bucket live suite"
    );
  }
  if (BACKEND === "gcs") {
    return new GCSStorageBackend(BUCKET);
  }
  if (BACKEND === "s3") {
    return new S3StorageBackend(BUCKET);
  }
  throw new Error(
    `UDAY_TEST_STORAGE_BACKEND=${BACKEND ?? "<unset>"} (expected gcs|s3)`
  );
}

// Always-on checks: do not require a live bucket.
describe("StorageBackend conformance (static)", () => {
  // The conformance checks construct each backend (the value of the test is the
  // `: StorageBackend` type annotation). Construction reads its required env
  // once through EnvironmentConfig: GCS needs SERVICE_ACCOUNT (or GCP_USE_ADC),
  // S3 needs AWS_REGION. Provide stubs so the suite is runnable in a clean CI
  // without live credentials; the live round-trip block below is what exercises
  // real creds. The env is restored after the suite.
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const [k, v] of Object.entries({
      // GCS: ADC mode avoids needing a SERVICE_ACCOUNT JSON key for the
      // structural check (no GCS call is made here).
      GCP_USE_ADC: "true",
      // S3: the client constructor requires an explicit region.
      AWS_REGION: "us-east-1",
    })) {
      savedEnv[k] = process.env[k];
      process.env[k] = v;
    }
    // Reset the EnvironmentConfig cache so the stubs are picked up.
    const cache = (
      EnvironmentConfig as unknown as { cache: Record<string, string> }
    ).cache;
    for (const k of Object.keys(cache)) {
      delete cache[k];
    }
  });

  afterAll(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    const cache = (
      EnvironmentConfig as unknown as { cache: Record<string, string> }
    ).cache;
    for (const k of Object.keys(cache)) {
      delete cache[k];
    }
  });

  it("GCSStorageBackend satisfies the StorageBackend interface at compile time", () => {
    const _check: StorageBackend = new GCSStorageBackend("unused");
    expect(_check).toBeDefined();
  });

  it("S3StorageBackend satisfies the StorageBackend interface at compile time", () => {
    const _check: StorageBackend = new S3StorageBackend("unused");
    expect(_check).toBeDefined();
  });

  it("isStorageNotFound normalizes both 404 and S3 NoSuchKey shapes", () => {
    expect(isStorageNotFound({ code: 404 })).toBe(true);
    expect(isStorageNotFound({ name: "NoSuchKey" })).toBe(true);
    expect(isStorageNotFound({ name: "NotFound" })).toBe(true);
    expect(isStorageNotFound({ code: 412 })).toBe(false);
    expect(isStorageNotFound({ name: "InternalError" })).toBe(false);
    expect(isStorageNotFound({ code: 500 })).toBe(false);
  });

  it("each backend declares a distinct copyProtocol", () => {
    // The copy-protocol check drives native vs portable copy without instanceof.
    // A drift here (two backends sharing a protocol) would silently misroute.
    expect(new GCSStorageBackend("unused").copyProtocol).toBe("gcs");
    expect(new S3StorageBackend("unused").copyProtocol).toBe("s3");
    expect(new GCSStorageBackend("unused").copyProtocol).not.toBe(
      new S3StorageBackend("unused").copyProtocol
    );
  });

  // Regression: S3 publicUrl() must derive the URL from the configured
  // S3_PUBLIC_BASE_URL, NOT from `this.client.config.region` (which in AWS SDK
  // v3 is an async provider, not the region string — embedding it yields a
  // malformed `https://...s3.[object Function]...` URL). It must also
  // percent-encode each path segment and report the unconfigured case as a
  // typed `null` outcome (C7 signed-URL fallback, issue #50) rather than
  // throwing.
  describe("S3FileHandle.publicUrl (regression — malformed public URLs)", () => {
    const savedS3PublicBaseUrl = process.env.S3_PUBLIC_BASE_URL;

    afterEach(() => {
      // Restore env + clear the EnvironmentConfig cache so other suites see
      // the original (unset) state.
      if (savedS3PublicBaseUrl === undefined) {
        delete process.env.S3_PUBLIC_BASE_URL;
      } else {
        process.env.S3_PUBLIC_BASE_URL = savedS3PublicBaseUrl;
      }
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
    });

    it("builds the URL from S3_PUBLIC_BASE_URL + percent-encoded key", () => {
      process.env.S3_PUBLIC_BASE_URL = "https://files.example.com";
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
      const backend = new S3StorageBackend("any-bucket");
      expect(backend.file("avatars/u1.png").publicUrl()).toBe(
        "https://files.example.com/avatars/u1.png"
      );
    });

    it("strips a trailing slash from the base URL", () => {
      process.env.S3_PUBLIC_BASE_URL = "https://files.example.com/";
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
      const backend = new S3StorageBackend("any-bucket");
      expect(backend.file("k.txt").publicUrl()).toBe(
        "https://files.example.com/k.txt"
      );
    });

    it("percent-encodes special characters in each path segment but preserves '/'", () => {
      process.env.S3_PUBLIC_BASE_URL = "https://cdn.example.net";
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
      const backend = new S3StorageBackend("any-bucket");
      // A space and a '?' in a segment are encoded; the '/' separators survive.
      expect(backend.file("a b/c?d/x").publicUrl()).toBe(
        "https://cdn.example.net/a%20b/c%3Fd/x"
      );
    });

    it("does not embed a function/region object in the URL", () => {
      process.env.S3_PUBLIC_BASE_URL = "https://files.example.com";
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
      const url = new S3StorageBackend("any-bucket").file("k.txt").publicUrl();
      // The historical bug: client.config.region is a function, so the bad URL
      // contained literal "function" / "[object" / "amazonaws.com" fragments.
      expect(url).not.toMatch(/function|\[object|amazonaws\.com/);
    });

    it("returns null when S3_PUBLIC_BASE_URL is not configured", () => {
      delete process.env.S3_PUBLIC_BASE_URL;
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
      const backend = new S3StorageBackend("any-bucket");
      // Typed non-throwing outcome: callers (the C7 avatar fallback) branch
      // on the null instead of catching an application error.
      expect(backend.file("k.txt").publicUrl()).toBeNull();
    });
  });
});

// Live round-trip: skipped unless a real bucket is configured.
describe.skipIf(!CAN_RUN_SINGLE)(
  `StorageBackend live round-trip (${BACKEND ?? "none"})`,
  () => {
    let backend: StorageBackend;
    let prefix: string;

    beforeEach(() => {
      backend = makeBackend();
      // Unique prefix per run so parallel runs don't collide.
      prefix = `backend-contract/${randomUUID()}`;
    });

    afterEach(async () => {
      if (!backend) {
        return;
      }
      try {
        await backend.deleteByPrefix(`${prefix}/`);
      } catch {
        // best-effort cleanup
      }
    });

    itLive("upload + fetch raw content round-trips", async () => {
      const path = `${prefix}/raw.txt`;
      const body = "hello storage";
      await backend.uploadRawContentToBucket({
        content: body,
        contentType: "text/plain",
        filePath: path,
      });
      const fetched = await backend.fetchFileContent(path);
      expect(fetched).toBe(body);
    });

    itLive("uploadBuffer + fetchFileBuffer round-trips bytes", async () => {
      const path = `${prefix}/buf.bin`;
      const body = Buffer.from([0, 1, 2, 3, 250, 251]);
      await backend.uploadBufferToBucket({
        buffer: body,
        contentType: "application/octet-stream",
        filePath: path,
      });
      const fetched = await backend.fetchFileBuffer(path);
      expect(Buffer.from(fetched)).toEqual(body);
    });

    itLive("exists / stat reflect uploads", async () => {
      const path = `${prefix}/stat.txt`;
      expect(await backend.exists(path)).toBe(false);
      await backend.uploadRawContentToBucket({
        content: "stat me",
        contentType: "text/plain",
        filePath: path,
      });
      expect(await backend.exists(path)).toBe(true);
      const meta = await backend.stat(path);
      expect(meta.contentType).toBe("text/plain");
      expect(meta.size).toBeGreaterThan(0);
    });

    itLive("save writes and readStream reads back", async () => {
      const path = `${prefix}/stream.txt`;
      await backend.save(path, Buffer.from("streamed"), {
        contentType: "text/plain",
      });
      const stream = await backend.readStream(path);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(chunks).toString()).toBe("streamed");
    });

    itLive("getFiles / getAllFilesByPrefix list the prefix", async () => {
      await backend.uploadRawContentToBucket({
        content: "a",
        contentType: "text/plain",
        filePath: `${prefix}/list/a.txt`,
      });
      await backend.uploadRawContentToBucket({
        content: "b",
        contentType: "text/plain",
        filePath: `${prefix}/list/b.txt`,
      });
      const direct = await backend.getFiles({
        prefix: `${prefix}/list/`,
        maxResults: 10,
      });
      expect(direct.length).toBeGreaterThanOrEqual(2);
      const paged = await backend.getAllFilesByPrefix({
        prefix: `${prefix}/list/`,
      });
      expect(paged.files.length).toBeGreaterThanOrEqual(2);
      expect(paged.pageFetchCount).toBeGreaterThanOrEqual(1);
    });

    itLive("copyFile duplicates an object", async () => {
      const src = `${prefix}/copy/src.txt`;
      const dest = `${prefix}/copy/dest.txt`;
      await backend.uploadRawContentToBucket({
        content: "copy me",
        contentType: "text/plain",
        filePath: src,
      });
      await backend.copyFile(src, dest);
      expect(await backend.exists(dest)).toBe(true);
      expect(await backend.fetchFileContent(dest)).toBe("copy me");
    });

    itLive(
      "delete removes the object; delete(ignoreNotFound) is idempotent",
      async () => {
        const path = `${prefix}/del.txt`;
        await backend.uploadRawContentToBucket({
          content: "bye",
          contentType: "text/plain",
          filePath: path,
        });
        await backend.delete(path);
        expect(await backend.exists(path)).toBe(false);
        // Deleting a missing object with ignoreNotFound must not throw.
        await backend.delete(path, { ignoreNotFound: true });
      }
    );

    // Regression: revert-then-prune must not delete the restored current
    // version. deleteVersion targets a specific generation/VersionId, so
    // pruning the two old versions leaves the just-restored current version
    // readable. A path-only delete on a versioned bucket would instead remove
    // the current object (GCS) or insert a delete marker hiding it (S3).
    itLive(
      "deleteVersion prunes specific versions but keeps the restored current object",
      async () => {
        const path = `${prefix}/revert.txt`;

        // v1 (oldest) — the content we will restore.
        await backend.uploadRawContentToBucket({
          content: "v1-original",
          contentType: "text/plain",
          filePath: path,
        });
        // v2 — the version current before the revert.
        await backend.uploadRawContentToBucket({
          content: "v2-latest",
          contentType: "text/plain",
          filePath: path,
        });

        // Versions newest-first; index 0 = v2, index 1 = v1.
        const versionsResult = await backend.getSortedFileVersions({
          filePath: path,
        });
        expect(versionsResult.isOk()).toBe(true);
        if (versionsResult.isErr()) {
          return;
        }
        const versions = versionsResult.value;
        expect(versions.length).toBeGreaterThanOrEqual(2);
        const currentVersion = versions[0];
        const previousVersion = versions[1];
        // A versioned object always carries a version identifier; the revert
        // flow relies on it to target a specific version.
        expect(currentVersion.generation).toBeDefined();
        expect(previousVersion.generation).toBeDefined();

        // Restore: copy the older version (v1) back to the current path. This
        // creates a new current version whose content is v1's.
        await backend.copyFile(path, path, backend, {
          sourceGeneration: previousVersion.generation,
        });

        // Prune the two pre-restore versions by ID — NOT by path.
        await backend.deleteVersion(
          currentVersion.name,
          currentVersion.generation as string
        );
        await backend.deleteVersion(
          previousVersion.name,
          previousVersion.generation as string
        );

        // The restored current object must still be readable and carry v1's
        // content. A path-only delete here would have made this fail (gone on
        // GCS, delete marker on S3).
        expect(await backend.exists(path)).toBe(true);
        expect(await backend.fetchFileContent(path)).toBe("v1-original");

        // The two pruned version IDs must no longer appear in the version list.
        const remainingResult = await backend.getSortedFileVersions({
          filePath: path,
        });
        expect(remainingResult.isOk()).toBe(true);
        if (remainingResult.isErr()) {
          return;
        }
        const remainingGens = new Set(
          remainingResult.value
            .map((v) => v.generation)
            .filter((g): g is string => g !== undefined)
        );
        expect(remainingGens.has(currentVersion.generation as string)).toBe(
          false
        );
        expect(remainingGens.has(previousVersion.generation as string)).toBe(
          false
        );
      }
    );

    itLive("getSignedUrl yields a usable URL string", async () => {
      const path = `${prefix}/signed.txt`;
      await backend.uploadRawContentToBucket({
        content: "sign me",
        contentType: "text/plain",
        filePath: path,
      });
      const url = await backend.getSignedUrl(path);
      expect(typeof url).toBe("string");
      expect(url.length).toBeGreaterThan(0);
    });
  }
);

// C6 multi-bucket REACHABILITY-ONLY smoke.
//
// Scope boundary — C6 (issue #12) provisions NINE buckets. This block covers
// ONLY the eight front `StorageBackend` buckets; the ninth (egress-policy) is
// validated separately by E6/Rust egress evidence. It proves each front bucket
// accepts a write, serves the read back, and can be fully cleaned up. It does
// NOT validate versioning, SSE-KMS, TLS-only policies, public-access blocking,
// or IAM — those are infrastructure controls verified elsewhere in C6.
//
// Fail-closed design:
// - S3-only: asserts `config.getStorageBackend() === "s3"` explicitly, because
//   getBucketInstance silently returns a GCS backend when STORAGE_BACKEND is
//   unset — without this check the "real factory path" could smoke-test GCS
//   while everyone believes C6 (S3) was proven.
// - The buckets under test are DERIVED from the eight canonical front bucket
//   getters (source of truth) and built through getBucketInstance (the real
//   factory), so a green run covers exactly the application's configured
//   buckets — never arbitrary or unrelated ones.
// - UDAY_TEST_STORAGE_BUCKETS is purely an explicit opt-in plus a
//   set-equality cross-check (exactly eight, non-blank, no duplicates, diff on
//   mismatch). Keeping it as an opt-in matters: the bucket getters alone would
//   fire live AWS calls on any machine that happens to have the UDAY_*_BUCKET
//   vars set. Any opted-in misconfiguration FAILS the suite — never skips —
//   so a run cannot silently under-cover C6.
const FRONT_BUCKET_SOURCES: readonly {
  envVar: string;
  get: () => string;
}[] = [
  { envVar: "UDAY_UPLOAD_BUCKET", get: storageConfig.getPublicUploadBucket },
  {
    envVar: "UDAY_PRIVATE_UPLOADS_BUCKET",
    get: storageConfig.getPrivateUploadsBucket,
  },
  {
    envVar: "UDAY_UPSERT_QUEUE_BUCKET",
    get: storageConfig.getUpsertQueueBucket,
  },
  {
    envVar: "UDAY_DATA_SOURCES_BUCKET",
    get: storageConfig.getUdayDataSourcesBucket,
  },
  {
    envVar: "UDAY_WEBHOOK_REQUESTS_BUCKET",
    get: storageConfig.getWebhookRequestsBucket,
  },
  { envVar: "UDAY_LLM_TRACES_BUCKET", get: storageConfig.getLLMTracesBucket },
  {
    envVar: "UDAY_POKE_USER_CONFIG_BUCKET",
    get: storageConfig.getPokeUserConfigBucket,
  },
  { envVar: "UDAY_TABLES_BUCKET", get: storageConfig.getUdayTablesBucket },
];

type MultiBucketSmokeConfig =
  | { kind: "off" }
  | { kind: "error"; reason: string }
  | { kind: "ok"; buckets: string[] };

// Pure validator for the opted-in smoke configuration. Takes its inputs as
// arguments (not env reads) so the credential-free tests below can cover every
// branch — blank input, wrong count, duplicates, wrong backend, valid
// exact-eight — proving a static CI run cannot silently under-cover C6.
function parseMultiBucketSmokeConfig(args: {
  rawRequested: string | undefined;
  appBackend: "gcs" | "s3";
  frontBuckets: readonly string[];
}): MultiBucketSmokeConfig {
  const { rawRequested, appBackend, frontBuckets } = args;
  if (rawRequested === undefined) {
    return { kind: "off" };
  }

  const requested = rawRequested.split(",").map((s) => s.trim());
  if (requested.some((s) => s.length === 0)) {
    return {
      kind: "error",
      reason: `UDAY_TEST_STORAGE_BUCKETS has blank entries: "${rawRequested}"`,
    };
  }
  const requestedDups = findDuplicates(requested);
  if (requestedDups.length > 0) {
    return {
      kind: "error",
      reason: `UDAY_TEST_STORAGE_BUCKETS has duplicate entries: ${requestedDups.join(", ")}`,
    };
  }
  if (appBackend !== "s3") {
    return {
      kind: "error",
      reason: `STORAGE_BACKEND=${appBackend} — the C6 multi-bucket smoke is S3-only (set STORAGE_BACKEND=s3)`,
    };
  }
  const frontDups = findDuplicates(frontBuckets);
  if (frontBuckets.length !== 8 || frontDups.length > 0) {
    return {
      kind: "error",
      reason: `the front bucket getters resolved to ${frontBuckets.length} bucket(s)${frontDups.length > 0 ? ` with duplicates (${frontDups.join(", ")})` : ""} — exactly 8 distinct buckets are required`,
    };
  }
  const requestedSet = new Set(requested);
  const frontSet = new Set(frontBuckets);
  const missing = frontBuckets.filter((b) => !requestedSet.has(b));
  const unexpected = requested.filter((b) => !frontSet.has(b));
  if (missing.length > 0 || unexpected.length > 0) {
    return {
      kind: "error",
      reason: `UDAY_TEST_STORAGE_BUCKETS does not match the 8 configured front buckets — missing: [${missing.join(", ")}] unexpected: [${unexpected.join(", ")}]`,
    };
  }
  // Sets are equal (8 unique on both sides): return the getter order so the
  // smoke iterates the canonical front order, not the env list's order.
  return { kind: "ok", buckets: [...frontBuckets] };
}

function findDuplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) {
      dups.add(v);
    }
    seen.add(v);
  }
  return [...dups];
}

// Resolves the smoke configuration at module scope. The front-bucket getters
// are only touched when the smoke is opted in: they throw when a bucket env
// var is unset, and a machine that never opted in must not crash this file.
function resolveMultiBucketSmokeConfig(): MultiBucketSmokeConfig {
  const rawRequested = EnvironmentConfig.getOptionalEnvVariable(
    "UDAY_TEST_STORAGE_BUCKETS"
  );
  if (rawRequested === undefined) {
    return { kind: "off" };
  }
  const frontBuckets: string[] = [];
  for (const source of FRONT_BUCKET_SOURCES) {
    try {
      frontBuckets.push(source.get());
    } catch (err) {
      return {
        kind: "error",
        reason: `UDAY_TEST_STORAGE_BUCKETS is set (opted in) but ${source.envVar} is not configured: ${normalizeError(err).message}`,
      };
    }
  }
  return parseMultiBucketSmokeConfig({
    rawRequested,
    appBackend: storageConfig.getStorageBackend(),
    frontBuckets,
  });
}

const MULTI_SMOKE = resolveMultiBucketSmokeConfig();

// Credential-free coverage of the smoke gate itself (see the P2 review
// finding): with no live configuration these prove the validator is fail-closed
// for every malformed shape, so the gate cannot silently skip its away around
// C6 coverage.
describe("multi-bucket smoke config validator (credential-free)", () => {
  const FRONT8 = [
    "front-uploads",
    "front-private-uploads",
    "front-upsert-queue",
    "front-data-sources",
    "front-webhook-requests",
    "front-llm-traces",
    "front-poke-user-config",
    "front-tables",
  ];

  const parse = (
    rawRequested: string | undefined,
    appBackend: "gcs" | "s3" = "s3",
    frontBuckets: readonly string[] = FRONT8
  ): MultiBucketSmokeConfig =>
    parseMultiBucketSmokeConfig({ rawRequested, appBackend, frontBuckets });

  // Asserts an error result whose reason matches; collapses the narrowing
  // dance every rejection test would otherwise repeat.
  const expectError = (res: MultiBucketSmokeConfig, pattern: RegExp): void => {
    expect(res.kind).toBe("error");
    if (res.kind === "error") {
      expect(res.reason).toMatch(pattern);
    }
  };

  it("is off when UDAY_TEST_STORAGE_BUCKETS is unset", () => {
    expect(parse(undefined)).toEqual({ kind: "off" });
  });

  it("rejects a blank list", () => {
    expectError(parse("  "), /blank entries/);
  });

  it("rejects blank entries among valid ones", () => {
    expectError(parse(`${FRONT8[0]},,${FRONT8[2]}`), /blank entries/);
  });

  it("rejects a single bucket (count mismatch surfaces as set diff)", () => {
    expectError(parse(FRONT8[0]), /missing:/);
  });

  it("rejects seven buckets", () => {
    expectError(parse(FRONT8.slice(0, 7).join(",")), /missing:/);
  });

  it("rejects nine buckets", () => {
    expectError(
      parse([...FRONT8, "ninth-bucket"].join(",")),
      /unexpected: \[ninth-bucket\]/
    );
  });

  it("rejects duplicates", () => {
    expectError(
      parse([...FRONT8.slice(0, 7), FRONT8[0]].join(",")),
      /duplicate/
    );
  });

  it("rejects the gcs backend", () => {
    expectError(parse(FRONT8.join(","), "gcs"), /S3-only/);
  });

  it("rejects eight unrelated bucket names (cross-check, not passthrough)", () => {
    const others = Array.from({ length: 8 }, (_, i) => `other-${i}`);
    expectError(parse(others.join(",")), /missing:/);
    expectError(parse(others.join(",")), /unexpected:/);
  });

  it("rejects a mis-derived front set (fewer than 8 getters resolved)", () => {
    expectError(
      parse(FRONT8.slice(0, 7).join(","), "s3", FRONT8.slice(0, 7)),
      /exactly 8 distinct buckets/
    );
  });

  it("accepts the valid exact-eight list, in canonical getter order", () => {
    const res = parse(FRONT8.join(","));
    expect(res).toEqual({ kind: "ok", buckets: FRONT8 });
  });

  it("accepts a reordered list but normalizes to getter order", () => {
    const res = parse([...FRONT8].reverse().join(","));
    expect(res).toEqual({ kind: "ok", buckets: FRONT8 });
  });
});

// Version-aware teardown. getSortedFileVersions maps only res.Versions, so S3
// delete markers are invisible through the StorageBackend interface — a
// leading path-delete() would insert a marker this loop cannot even see. Hence
// the ordering: enumerate versions → deleteVersion each by id → only if the
// key still exists (a marker hides it) a conditional path delete() clears it.
async function deleteAllVersionsAndMarkers(
  backend: StorageBackend,
  filePath: string
): Promise<void> {
  const versionsResult = await backend.getSortedFileVersions({ filePath });
  if (versionsResult.isErr()) {
    throw new Error(
      `cleanup cannot list versions of ${filePath}: ${versionsResult.error.message}`
    );
  }
  for (const version of versionsResult.value) {
    if (version.generation !== undefined) {
      await backend.deleteVersion(version.name, version.generation);
    }
  }
  if (await backend.exists(filePath)) {
    await backend.delete(filePath, { ignoreNotFound: true });
  }
}

describe.skipIf(MULTI_SMOKE.kind === "off")(
  `C6 multi-bucket reachability smoke (S3, ${MULTI_SMOKE.kind === "ok" ? MULTI_SMOKE.buckets.length : "configuration error"})`,
  () => {
    if (MULTI_SMOKE.kind !== "ok") {
      // Fail-closed gate: an opted-in but misconfigured run fails loudly
      // instead of skipping, so C6 coverage can never silently shrink. (The
      // statically-unreachable "off" case is excluded at runtime by skipIf.)
      it("fail-closed: the opted-in smoke configuration is valid", () => {
        throw new Error(
          MULTI_SMOKE.kind === "error"
            ? MULTI_SMOKE.reason
            : "smoke not opted in"
        );
      });
      return;
    }
    for (const bucket of MULTI_SMOKE.buckets) {
      it(`front bucket "${bucket}" is reachable (write/read/cleanup)`, async () => {
        // The real application factory — honors STORAGE_BACKEND (asserted to
        // be "s3" by the validator) and the canonical S3 client wiring.
        const backend = getBucketInstance(bucket);
        const filePath = `multi-bucket-smoke/${randomUUID()}/ping.txt`;
        let testError: unknown;
        let cleanupError: Error | undefined;
        try {
          try {
            await backend.uploadRawContentToBucket({
              content: "ok",
              contentType: "text/plain",
              filePath,
            });
            expect(await backend.fetchFileContent(filePath)).toBe("ok");
            expect(await backend.exists(filePath)).toBe(true);
          } catch (err) {
            testError = err;
          }
        } finally {
          // Teardown runs even when the upload/assertions above failed. On a
          // versioned S3 bucket a bare delete() would only add a delete
          // marker and retain the uploaded version, so every version is
          // removed by id instead. Cleanup failures are collected and
          // surfaced below, never swallowed.
          try {
            await deleteAllVersionsAndMarkers(backend, filePath);
          } catch (err) {
            cleanupError = normalizeError(err);
          }
        }
        if (cleanupError) {
          throw new Error(
            `cleanup failed for s3://${bucket}/${filePath}: ${cleanupError.message}`
          );
        }
        if (testError) {
          throw testError;
        }
        // Cleanup proof: nothing may remain — neither a version nor a delete
        // marker. This is the assertion a bare path-delete() used to pass
        // while leaking the uploaded version behind a marker.
        expect(await backend.exists(filePath)).toBe(false);
      });
    }
  }
);

// Cross-backend copy: the portable fetch+save fallback is what makes the storage
// layer work across the GCS→S3 migration. These run only when BOTH a GCS and an
// S3 bucket are configured (UDAY_TEST_GCS_BUCKET + UDAY_TEST_S3_BUCKET plus the
// S3 creds); they exercise the copyProtocol-mismatch branch of copyFile that
// the single-backend live suite above does not reach.
//
//   UDAY_TEST_GCS_BUCKET=<gcs-bucket> SERVICE_ACCOUNT=<gcs-key> \
//   UDAY_TEST_S3_BUCKET=<s3-bucket> AWS_REGION=<region> \
//   AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
//   npx vitest --config vitest.storage.config.mjs --run lib/file_storage/backend.test.ts
const GCS_LIVE_BUCKET = EnvironmentConfig.getOptionalEnvVariable(
  "UDAY_TEST_GCS_BUCKET"
);
const S3_LIVE_BUCKET = EnvironmentConfig.getOptionalEnvVariable(
  "UDAY_TEST_S3_BUCKET"
);
const CAN_RUN_CROSS_COPY =
  GCS_LIVE_BUCKET !== undefined && S3_LIVE_BUCKET !== undefined;

describe.skipIf(!CAN_RUN_CROSS_COPY)(
  "StorageBackend cross-protocol copy (portable fallback)",
  () => {
    let gcs: StorageBackend;
    let s3: StorageBackend;
    let prefix: string;

    beforeEach(() => {
      gcs = new GCSStorageBackend(GCS_LIVE_BUCKET as string);
      s3 = new S3StorageBackend(S3_LIVE_BUCKET as string);
      prefix = `cross-copy/${randomUUID()}`;
    });

    afterEach(async () => {
      await Promise.all([
        gcs.deleteByPrefix(`${prefix}/`).catch(() => {}),
        s3.deleteByPrefix(`${prefix}/`).catch(() => {}),
      ]);
    });

    it("GCS→S3 copies bytes across backends (portable fallback)", async () => {
      const src = `${prefix}/gcs-to-s3.txt`;
      const dest = `${prefix}/s3-dest.txt`;
      const body = "cross the cloud boundary";
      await gcs.uploadRawContentToBucket({
        content: body,
        contentType: "text/plain",
        filePath: src,
      });
      // gcs.copyFile → s3: protocols differ → portable read+write.
      await gcs.copyFile(src, dest, s3);
      expect(await s3.exists(dest)).toBe(true);
      expect(await s3.fetchFileContent(dest)).toBe(body);
    });

    it("S3→GCS copies bytes across backends (portable fallback)", async () => {
      const src = `${prefix}/s3-to-gcs.txt`;
      const dest = `${prefix}/gcs-dest.txt`;
      const body = "cross back the other way";
      await s3.uploadRawContentToBucket({
        content: body,
        contentType: "text/plain",
        filePath: src,
      });
      // s3.copyFile → gcs: protocols differ → portable read+write.
      await s3.copyFile(src, dest, gcs);
      expect(await gcs.exists(dest)).toBe(true);
      expect(await gcs.fetchFileContent(dest)).toBe(body);
    });

    it("same-protocol copy stays native (GCS→GCS via source client)", async () => {
      // Sanity check that the protocol-match branch still copies within GCS.
      const src = `${prefix}/gcs-same-src.txt`;
      const dest = `${prefix}/gcs-same-dest.txt`;
      const body = "native gcs copy";
      await gcs.uploadRawContentToBucket({
        content: body,
        contentType: "text/plain",
        filePath: src,
      });
      await gcs.copyFile(src, dest, gcs);
      expect(await gcs.exists(dest)).toBe(true);
      expect(await gcs.fetchFileContent(dest)).toBe(body);
    });
  }
);

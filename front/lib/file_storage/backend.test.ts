import { GCSStorageBackend } from "@app/lib/file_storage";
import type { StorageBackend } from "@app/lib/file_storage/backend";
import { S3StorageBackend } from "@app/lib/file_storage/s3";
import { isStorageNotFound } from "@app/lib/file_storage/types";
import { EnvironmentConfig } from "@app/types/shared/utils/config";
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
 * Running against a real bucket is OPT-IN: set DUST_TEST_STORAGE_BACKEND=gcs|s3
 * plus the backend's bucket + creds env. Without it, the suite skips except for
 * the always-on structural / type-conformance checks.
 *
 * GCS:
 *   DUST_TEST_STORAGE_BACKEND=gcs DUST_TEST_STORAGE_BUCKET=<bucket> \
 *   SERVICE_ACCOUNT=<path-or-json> npx vitest --run lib/file_storage/backend.test.ts
 *
 * S3:
 *   DUST_TEST_STORAGE_BACKEND=s3 DUST_TEST_STORAGE_BUCKET=<bucket> \
 *   AWS_REGION=<region> AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
 *   npx vitest --run lib/file_storage/backend.test.ts
 *
 * TODO(smoke): S3 has not been exercised against a real bucket in this phase.
 * Run the S3 path above before flipping STORAGE_BACKEND=s3 in any env.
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
      "DUST_TEST_STORAGE_BACKEND"
    ),
    bucket: EnvironmentConfig.getOptionalEnvVariable(
      "DUST_TEST_STORAGE_BUCKET"
    ),
  };
}

const { backend: BACKEND, bucket: BUCKET } = getStorageContractTestConfig();
const CAN_RUN_LIVE = BACKEND === "gcs" || BACKEND === "s3";
const itLive = CAN_RUN_LIVE ? it : it.skip;

function makeBackend(): StorageBackend {
  if (BACKEND === "gcs") {
    return new GCSStorageBackend(BUCKET as string);
  }
  if (BACKEND === "s3") {
    return new S3StorageBackend(BUCKET as string);
  }
  throw new Error(
    `DUST_TEST_STORAGE_BACKEND=${BACKEND ?? "<unset>"} (expected gcs|s3)`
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
  // percent-encode each path segment and reject (throw) when the base URL is
  // unset so the misconfiguration surfaces at the call site.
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

    it("throws when S3_PUBLIC_BASE_URL is not configured", () => {
      delete process.env.S3_PUBLIC_BASE_URL;
      const cache = (
        EnvironmentConfig as unknown as { cache: Record<string, string> }
      ).cache;
      for (const k of Object.keys(cache)) {
        delete cache[k];
      }
      const backend = new S3StorageBackend("any-bucket");
      expect(() => backend.file("k.txt").publicUrl()).toThrow(
        /S3_PUBLIC_BASE_URL is not configured/
      );
    });
  });
});

// Live round-trip: skipped unless a real bucket is configured.
describe.skipIf(!CAN_RUN_LIVE)(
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

// Cross-backend copy: the portable fetch+save fallback is what makes the storage
// layer work across the GCS→S3 migration. These run only when BOTH a GCS and an
// S3 bucket are configured (DUST_TEST_GCS_BUCKET + DUST_TEST_S3_BUCKET plus the
// S3 creds); they exercise the copyProtocol-mismatch branch of copyFile that
// the single-backend live suite above does not reach.
//
//   DUST_TEST_GCS_BUCKET=<gcs-bucket> SERVICE_ACCOUNT=<gcs-key> \
//   DUST_TEST_S3_BUCKET=<s3-bucket> AWS_REGION=<region> \
//   AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... \
//   npx vitest --run lib/file_storage/backend.test.ts
const GCS_LIVE_BUCKET = EnvironmentConfig.getOptionalEnvVariable(
  "DUST_TEST_GCS_BUCKET"
);
const S3_LIVE_BUCKET = EnvironmentConfig.getOptionalEnvVariable(
  "DUST_TEST_S3_BUCKET"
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

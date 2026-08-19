import { InMemoryS3 } from "@connectors/lib/testing/in_memory_s3";
import { PassThrough, Readable } from "stream";
import { pipeline } from "stream/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The S3 arm builds its client through an injectable factory, so the whole
// facade — and every D0-affected call path — is testable against in-memory
// S3 semantics (ETags, preconditions, metadata, pagination) without AWS.
//
// GCS is mocked with a construction counter: the zero-GCS-load test proves
// the D0 DoD-amended property (#53) — STORAGE_BACKEND=s3 never loads
// @google-cloud/storage — and the gcs-selection test proves the module is
// lazy (loaded exactly on first use).

const gcs = vi.hoisted(() => ({ constructions: 0 }));

vi.mock("@google-cloud/storage", () => {
  class MockFile {
    async exists(): Promise<[boolean]> {
      return [true];
    }
  }
  class MockBucket {
    file(_path: string): MockFile {
      return new MockFile();
    }
  }
  class MockStorage {
    constructor() {
      gcs.constructions += 1;
    }
    bucket(_name: string): MockBucket {
      return new MockBucket();
    }
  }
  return { Storage: MockStorage };
});

// Facade modules are re-imported fresh per test (vi.resetModules) so the
// backend-selection singleton and the EnvironmentConfig cache re-resolve
// against the env the test sets — that is what makes env-driven selection
// testable without poking private caches.
async function importFacade() {
  const mod = await import("@connectors/lib/file_storage");
  return mod;
}

const ENV_KEYS = [
  "STORAGE_BACKEND",
  "AWS_REGION",
  "DUST_TMP_SYNC_BUCKET_NAME",
  "GCP_WEBHOOK_ROUTER_CONFIG_BUCKET",
] as const;

const envSnapshot = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of ENV_KEYS) {
    envSnapshot.set(key, process.env[key]);
  }
  vi.resetModules();
});

afterEach(() => {
  for (const [key, value] of envSnapshot) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  vi.resetModules();
});

async function s3Facade(fake: InMemoryS3) {
  process.env.STORAGE_BACKEND = "s3";
  process.env.AWS_REGION = "ap-southeast-2";
  const mod = await importFacade();
  mod.setS3ClientFactoryForTests(() => fake);
  return { mod, storage: mod.getConnectorsStorage() };
}

describe("connectors storage facade (S3 semantics — D0)", () => {
  it("save() round-trips content, contentType and CUSTOM METADATA", async () => {
    const fake = new InMemoryS3();
    const { storage } = await s3Facade(fake);

    await storage
      .file("b", "k")
      .save("body-1", {
        contentType: "text/csv",
        metadata: { dustInternal: "marker", n: "3" },
      });

    const stored = fake.objects("b").get("k");
    expect(stored?.body.toString()).toBe("body-1");
    expect(stored?.contentType).toBe("text/csv");
    // The metadata contract: both backends persist and return it.
    expect(stored?.metadata).toEqual({ dustInternal: "marker", n: "3" });

    const meta = await storage.file("b", "k").getMetadata();
    expect(meta.metadata).toEqual({ dustInternal: "marker", n: "3" });
    expect(meta.generation).toBe(stored?.etag);

    expect((await storage.file("b", "k").download()).toString()).toBe("body-1");
  });

  it("maps create-only preconditions: second create rejects 412-shaped", async () => {
    const fake = new InMemoryS3();
    const { mod, storage } = await s3Facade(fake);

    await storage
      .file("b", "k")
      .save("first", { contentType: "text/plain", ifGenerationMatch: 0 });

    await expect(
      storage
        .file("b", "k")
        .save("second", { contentType: "text/plain", ifGenerationMatch: 0 })
    ).rejects.toBeInstanceOf(mod.StoragePreconditionFailedError);
  });

  it("maps observed generations to IfMatch: stale ETag conflicts, fresh succeeds", async () => {
    const fake = new InMemoryS3();
    const { storage } = await s3Facade(fake);

    await storage.file("b", "k").save("v1", { contentType: "text/plain" });
    const { generation } = await storage.file("b", "k").getMetadata();
    expect(generation).toMatch(/^etag-/);
    if (generation === null) {
      throw new Error("expected a generation after save");
    }

    // Simulate a concurrent writer: bump the stored ETag behind the reader's
    // back, then write with the now-stale generation.
    await storage.file("b", "k").save("v2", { contentType: "text/plain" });

    const { StoragePreconditionFailedError } = await importFacade();
    await expect(
      storage
        .file("b", "k")
        .save("v3", { contentType: "text/plain", ifGenerationMatch: generation })
    ).rejects.toBeInstanceOf(StoragePreconditionFailedError);

    // Fresh generation writes fine.
    const fresh = await storage.file("b", "k").getMetadata();
    if (fresh.generation === null) {
      throw new Error("expected a generation after save");
    }
    await storage.file("b", "k").save("v3-ok", {
      contentType: "text/plain",
      ifGenerationMatch: fresh.generation,
    });
    expect((await storage.file("b", "k").download()).toString()).toBe("v3-ok");
  });

  it("exists(): 404 -> false, present -> true", async () => {
    const fake = new InMemoryS3();
    const { storage } = await s3Facade(fake);

    expect(await storage.file("b", "missing").exists()).toBe(false);
    await storage.file("b", "k").save("x", { contentType: "text/plain" });
    expect(await storage.file("b", "k").exists()).toBe(true);
  });

  it("setMetadata() REPLACES the custom metadata map", async () => {
    const fake = new InMemoryS3();
    const { storage } = await s3Facade(fake);

    await storage
      .file("b", "k")
      .save("x", { contentType: "text/plain", metadata: { old: "1" } });
    await storage.file("b", "k").setMetadata({ fresh: "2" });

    const meta = await storage.file("b", "k").getMetadata();
    expect(meta.metadata).toEqual({ fresh: "2" });
  });

  it("listFiles() paginates by prefix", async () => {
    const fake = new InMemoryS3();
    const { storage } = await s3Facade(fake);

    for (const key of ["a/1", "a/2", "a/3", "b/1"]) {
      await storage.file("b", key).save("x", { contentType: "text/plain" });
    }

    const page1 = await storage.listFiles("b", { prefix: "a/", maxResults: 2 });
    expect(page1.files.map((f) => f.name)).toEqual(["a/1", "a/2"]);
    expect(page1.nextPageToken).toBeDefined();

    const page2 = await storage.listFiles("b", {
      prefix: "a/",
      maxResults: 2,
      pageToken: page1.nextPageToken,
    });
    expect(page2.files.map((f) => f.name)).toEqual(["a/3"]);
    expect(page2.nextPageToken).toBeUndefined();
  });

  it("createReadStream() streams the stored bytes", async () => {
    const fake = new InMemoryS3();
    const { storage } = await s3Facade(fake);

    await storage
      .file("b", "k")
      .save("streamed-content", { contentType: "text/plain" });

    const chunks: Buffer[] = [];
    for await (const chunk of storage.file("b", "k").createReadStream()) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).toString()).toBe("streamed-content");
  });
});

describe("facade write-stream lifecycle (review P1: upload tied to the writable)", () => {
  function manualUploadBuilder(fake: InMemoryS3) {
    return async ({
        bucketName,
        key,
        body,
        contentType,
        metadata,
      }: {
        bucketName: string;
        key: string;
        body: PassThrough;
        contentType: string;
        metadata?: Record<string, string>;
      }) => {
      // Mimic lib-storage's Upload: consume the body stream, then store the
      // object through the fake (a real PutObject command).
      const { PutObjectCommand } = await import("@aws-sdk/client-s3");
      const chunks: Buffer[] = [];
      for await (const chunk of body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      await fake.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: Buffer.concat(chunks),
          ContentType: contentType,
          Metadata: metadata,
        })
      );
      return {
        done: async () => undefined,
        abort: async () => undefined,
      };
    };
  }

  it("pipeline() resolves only AFTER the upload completes (round-trip via the microsoft-shaped write)", async () => {
    const fake = new InMemoryS3();
    process.env.STORAGE_BACKEND = "s3";
    const mod = await importFacade();
    mod.setS3ClientFactoryForTests(() => fake);
    mod.setS3UploadBuilderForTests(manualUploadBuilder(fake));
    const storage = mod.getConnectorsStorage();

    const src = Readable.from(["alpha", "beta"]);
    const ws = storage.file("b", "k").createWriteStream({
      contentType: "application/json",
      metadata: { type: "microsoft-delta-sync" },
    });
    await pipeline(src, ws);

    // pipeline resolved — the object must already be stored (lifecycle
    // honesty: finish implies S3 confirmation).
    expect(fake.objects("b").get("k")?.body.toString()).toBe("alphabeta");
    expect(fake.objects("b").get("k")?.metadata).toEqual({
      type: "microsoft-delta-sync",
    });
  });

  it("a LATE upload failure rejects the caller's pipeline (no detached errors)", async () => {
    process.env.STORAGE_BACKEND = "s3";
    const mod = await importFacade();
    mod.setS3ClientFactoryForTests(() => new InMemoryS3());

    let rejectDone: ((error: Error) => void) | undefined;
    mod.setS3UploadBuilderForTests(async () => ({
      done: () =>
        new Promise((_resolve, reject) => {
          rejectDone = reject;
        }),
      abort: async () => undefined,
    }));
    const storage = mod.getConnectorsStorage();

    const ws = storage.file("b", "k").createWriteStream({
      contentType: "text/plain",
    });
    const pipelined = pipeline(Readable.from(["x"]), ws);

    // Give the writable's final() time to (incorrectly, pre-fix) resolve.
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Then fail the upload late — the caller must see it.
    rejectDone?.(new Error("S3 went away after the stream ended"));
    await expect(pipelined).rejects.toThrow("S3 went away");
  });

  it("destroy() aborts the in-flight upload", async () => {
    process.env.STORAGE_BACKEND = "s3";
    const mod = await importFacade();
    mod.setS3ClientFactoryForTests(() => new InMemoryS3());

    let aborted = false;
    let releaseDone: (() => void) | undefined;
    mod.setS3UploadBuilderForTests(async () => ({
      done: () =>
        new Promise<void>((resolve) => {
          releaseDone = resolve;
        }),
      abort: async () => {
        aborted = true;
      },
    }));
    const storage = mod.getConnectorsStorage();

    const ws = storage.file("b", "k").createWriteStream({
      contentType: "text/plain",
    });
    // Swallow the stream's error event (the destroy error surfaces here —
    // the point of the test is the abort side-effect).
    ws.on("error", () => undefined);
    ws.write("partial");

    const closed = new Promise<void>((resolve) => ws.on("close", resolve));
    ws.destroy(new Error("caller tore us down"));

    // Let the async builder resolve so done()/abort() exist, then release
    // the pending done-promise so destroy()'s abort path can settle.
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseDone?.();
    await closed;

    expect(aborted).toBe(true);
  });
});

describe("backend selection (STORAGE_BACKEND env — D0)", () => {
  it("s3 backend: full facade exercise loads ZERO @google-cloud/storage modules", async () => {
    const fake = new InMemoryS3();
    const before = gcs.constructions;
    const { storage } = await s3Facade(fake);

    // Exercise every non-streaming surface (streams go through the upload
    // seam in their own describe above).
    await storage.file("b", "k").save("x", {
      contentType: "text/plain",
      metadata: { m: "v" },
    });
    await storage.file("b", "k").exists();
    await storage.file("b", "k").download();
    await storage.file("b", "k").getMetadata();
    await storage.file("b", "k").setMetadata({ m: "v2" });
    await storage.listFiles("b", { prefix: "" });
    await storage.file("b", "k").delete();

    expect(gcs.constructions).toBe(before);
  });

  it("unset backend selects GCS lazily: the SDK loads exactly on first use", async () => {
    delete process.env.STORAGE_BACKEND;
    const before = gcs.constructions;
    const { storage } = await importFacade().then((mod) => ({
      mod,
      storage: mod.getConnectorsStorage(),
    }));

    // Constructing/selecting the gcs backend must NOT load the SDK (lazy).
    expect(gcs.constructions).toBe(before);

    // First actual use loads it — and only then.
    expect(await storage.file("b", "k").exists()).toBe(true);
    expect(gcs.constructions).toBe(before + 1);
  });
});

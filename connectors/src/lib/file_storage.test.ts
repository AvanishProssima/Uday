import {
  getConnectorsStorage,
  StoragePreconditionFailedError,
  setS3ClientFactoryForTests,
} from "@connectors/lib/file_storage";
import { EnvironmentConfig } from "@connectors/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The S3 branch builds its client through an injectable factory, so the
// precondition/ETag mapping is unit-testable without AWS.

function resetCache(): void {
  const cache = (
    EnvironmentConfig as unknown as { cache: Record<string, string> }
  ).cache;
  for (const k of Object.keys(cache)) {
    delete cache[k];
  }
}

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const snapshot: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    snapshot[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetCache();
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetCache();
  }
}

describe("connectors storage facade (S3 backend mapping — D0)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.mock("@connectors/lib/api/config", () => ({
      apiConfig: { getStorageBackend: () => "s3" },
    }));
  });

  it("maps save(ifGenerationMatch:0) to create-only (IfNoneMatch *)", async () => {
    const sent: unknown[] = [];
    setS3ClientFactoryForTests(() => ({
      send: async (cmd: unknown) => {
        sent.push(cmd);
        return {};
      },
    }));
    const storage = getConnectorsStorage();
    await storage.file("b", "k").save("x", {
      contentType: "text/plain",
      ifGenerationMatch: 0,
    });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain('"IfNoneMatch":"*"');
  });

  it("maps a generation to IfMatch (quoted ETag) and strips quotes on read", async () => {
    const sent: unknown[] = [];
    setS3ClientFactoryForTests(() => ({
      send: async (cmd: unknown) => {
        sent.push(cmd);
        if (JSON.stringify(cmd).includes("HeadObject")) {
          return { ETag: '"etag123"', Metadata: { m: "v" } };
        }
        return {};
      },
    }));
    const storage = getConnectorsStorage();
    const handle = storage.file("b", "k");
    const meta = await handle.getMetadata();
    expect(meta.generation).toBe("etag123"); // unquoted
    expect(meta.metadata).toEqual({ m: "v" });
    await handle.save("x", {
      contentType: "text/plain",
      ifGenerationMatch: "etag123",
    });
    expect(JSON.stringify(sent.at(-1))).toContain('"IfMatch":"\\"etag123\\""');
  });

  it("normalizes S3 PreconditionFailed to the GCS code=412 shape", async () => {
    setS3ClientFactoryForTests(() => ({
      send: async () => {
        const e = new Error("precondition") as Error & { name: string };
        e.name = "PreconditionFailed";
        throw e;
      },
    }));
    const storage = getConnectorsStorage();
    await expect(
      storage
        .file("b", "k")
        .save("x", { contentType: "text/plain", ifGenerationMatch: "g" })
    ).rejects.toBeInstanceOf(StoragePreconditionFailedError);
  });

  it("exists() maps 404 to false and 200 to true", async () => {
    let status = 404;
    setS3ClientFactoryForTests(() => ({
      send: async () => {
        if (status === 404) {
          const e = new Error("nf") as Error & {
            $metadata: { httpStatusCode: number };
          };
          e.$metadata = { httpStatusCode: 404 };
          throw e;
        }
        return {};
      },
    }));
    const storage = getConnectorsStorage();
    expect(await storage.file("b", "k").exists()).toBe(false);
    status = 200;
    expect(await storage.file("b", "k").exists()).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// D0 (issue #53): relocation is explicitly gated off for AWS v1. The gate
// lives in the StorageTransferService CONSTRUCTOR — the service boundary —
// so every relocation entry point (startTransferFrontPublicFiles,
// startTransferFrontPrivateFiles, startTransferCoreTableFiles, and
// isFileStorageTransferComplete; each constructs this service) fails loudly
// and uniformly BEFORE any GCP storage-transfer module is loaded. This test
// pins the gate itself; the entry points funnel through it by construction
// (single `new StorageTransferService()` choke point per entry point).

// The GCP SDK is stubbed so the gcs-backend case never loads real GCP code
// or credential machinery.
vi.mock("@google-cloud/storage-transfer", () => ({
  StorageTransferServiceClient: class {
    constructor(_options: unknown) {
      // stub — no credential resolution
    }
  },
}));

// The transfer module is re-imported fresh per test: front's
// EnvironmentConfig caches env reads, so the backend getter must re-resolve
// against the env each test sets.
async function importTransferService(): Promise<
  new () => { transferClientPromise: Promise<unknown> }
> {
  const mod = await import("@app/temporal/relocation/lib/file_storage/transfer");
  return mod.StorageTransferService;
}

describe("relocation gate on STORAGE_BACKEND=s3 (D0)", () => {
  const ENV_KEY = "STORAGE_BACKEND";
  let previous: string | undefined;

  beforeEach(() => {
    previous = process.env[ENV_KEY];
    vi.resetModules();
  });

  afterEach(() => {
    if (previous === undefined) {
      delete process.env[ENV_KEY];
    } else {
      process.env[ENV_KEY] = previous;
    }
    vi.resetModules();
  });

  it("constructing the transfer service on s3 throws the loud gate error", async () => {
    process.env[ENV_KEY] = "s3";
    const Service = await importTransferService();
    expect(() => new Service()).toThrow(
      /Relocation is unsupported on STORAGE_BACKEND=s3[\s\S]*issue #53/
    );
  });

  it("gcs backend constructs (gate stays open — GCP relocation keeps working)", async () => {
    process.env[ENV_KEY] = "gcs";
    const Service = await importTransferService();
    expect(() => new Service()).not.toThrow();
  });
});

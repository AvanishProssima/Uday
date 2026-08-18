import { EnvironmentConfig } from "@app/types/shared/utils/config";
import { describe, expect, it, vi } from "vitest";

// vite.setup.ts globally mocks @app/lib/temporal (workers must never connect
// from unit tests). This suite tests the REAL getConnectionOptions contract;
// unmock restores the actual module for this file only.
vi.unmock("@app/lib/temporal");

import { getConnectionOptions } from "./temporal";

// The C5 mTLS contract (round-2 decision, 2026-08-14): TEMPORAL_MTLS=off is
// the EXPLICIT opt-out for self-hosted Temporal plaintext in the VPC. Without
// the exact flag, prod still REQUIRES the cert paths and fails loudly — a
// forgotten secret must never quietly yield plaintext.

// EnvironmentConfig caches values for the lifetime of the process; reset it
// between env mutations so each test observes the freshly-set value.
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
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
  resetCache();
  try {
    fn();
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

describe("getConnectionOptions (TEMPORAL_MTLS opt-out — C5)", () => {
  it("non-deployed environments return {} regardless of mTLS config", async () => {
    await withEnvAsync(
      { NODE_ENV: "development", TEMPORAL_MTLS: "off" },
      async () => {
        const options = await getConnectionOptions("TEMPORAL_NAMESPACE");
        expect(options).toEqual({});
      }
    );
  });

  it("prod WITHOUT the opt-out and without cert paths fails loudly", async () => {
    await withEnvAsync(
      {
        NODE_ENV: "production",
        TEMPORAL_NAMESPACE: "test-namespace",
        TEMPORAL_MTLS: undefined,
        TEMPORAL_CERT_PATH: undefined,
        TEMPORAL_CERT_KEY_PATH: undefined,
      },
      async () => {
        await expect(
          getConnectionOptions("TEMPORAL_NAMESPACE")
        ).rejects.toThrow(/TEMPORAL_CERT_PATH/);
      }
    );
  });

  it("a typo in TEMPORAL_MTLS does NOT opt out (fail-safe: only exact 'off')", async () => {
    await withEnvAsync(
      {
        NODE_ENV: "production",
        TEMPORAL_NAMESPACE: "test-namespace",
        TEMPORAL_MTLS: "of",
        TEMPORAL_CERT_PATH: undefined,
        TEMPORAL_CERT_KEY_PATH: undefined,
      },
      async () => {
        await expect(
          getConnectionOptions("TEMPORAL_NAMESPACE")
        ).rejects.toThrow(/TEMPORAL_CERT_PATH/);
      }
    );
  });

  it("prod with TEMPORAL_MTLS=off returns plaintext options without needing certs", async () => {
    await withEnvAsync(
      {
        NODE_ENV: "production",
        TEMPORAL_NAMESPACE: "test-namespace",
        TEMPORAL_MTLS: "off",
        TEMPORAL_CERT_PATH: undefined,
        TEMPORAL_CERT_KEY_PATH: undefined,
      },
      async () => {
        const options = await getConnectionOptions("TEMPORAL_NAMESPACE");
        expect(options).toEqual({
          // Derived from the namespace (no TEMPORAL_ADDRESS override set).
          address: "test-namespace.tmprl.cloud:7233",
          // Explicit false — the Node SDK treats an absent tls as TLS-ON.
          tls: false,
        });
      }
    );
  });

  it("TEMPORAL_ADDRESS overrides the derived address under the opt-out", async () => {
    await withEnvAsync(
      {
        NODE_ENV: "production",
        TEMPORAL_NAMESPACE: "test-namespace",
        TEMPORAL_MTLS: "off",
        TEMPORAL_ADDRESS: "10.42.32.10:7233",
      },
      async () => {
        const options = await getConnectionOptions("TEMPORAL_NAMESPACE");
        expect(options).toEqual({
          address: "10.42.32.10:7233",
          tls: false,
        });
      }
    );
  });
});

// withEnv for async bodies (the sync withEnv above cannot await).
function withEnvAsync(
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
  return fn().finally(() => {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    resetCache();
  });
}

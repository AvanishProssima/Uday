import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { resolveRedisTlsSocketOptions } from "@app/lib/api/redis_tls";
import { describe, expect, it } from "vitest";

// Pure, DB-free test of the rediss:// TLS-trust option resolver. Run with
// the scoped config (no DB globalSetup):
//   npx vitest --config vitest.redis.config.mjs --run lib/api/redis_tls.test.ts
const PEM = "-----BEGIN CERTIFICATE-----\nMIIB...\n-----END CERTIFICATE-----";

describe("resolveRedisTlsSocketOptions", () => {
  it("returns undefined when nothing is configured (local redis:// dev)", () => {
    expect(resolveRedisTlsSocketOptions({})).toBeUndefined();
    expect(
      resolveRedisTlsSocketOptions({
        ca: undefined,
        rejectUnauthorized: undefined,
      })
    ).toBeUndefined();
  });

  it("passes an inline PEM through unchanged", () => {
    expect(resolveRedisTlsSocketOptions({ ca: PEM })).toEqual({ ca: PEM });
  });

  it("reads a CA bundle from a file path", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "redis-tls-ca-"));
    try {
      const caPath = path.join(dir, "elasticache-ca.pem");
      writeFileSync(caPath, PEM);
      expect(resolveRedisTlsSocketOptions({ ca: caPath })).toEqual({ ca: PEM });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maps rejectUnauthorized="false" to the disable-verification option', () => {
    expect(
      resolveRedisTlsSocketOptions({ rejectUnauthorized: "false" })
    ).toEqual({ rejectUnauthorized: false });
  });

  it('ignores any rejectUnauthorized value other than "false" (fail-closed default)', () => {
    expect(
      resolveRedisTlsSocketOptions({ rejectUnauthorized: "no" })
    ).toBeUndefined();
    expect(
      resolveRedisTlsSocketOptions({ rejectUnauthorized: "true" })
    ).toBeUndefined();
  });

  it("combines both options when both are set", () => {
    expect(
      resolveRedisTlsSocketOptions({ ca: PEM, rejectUnauthorized: "false" })
    ).toEqual({ ca: PEM, rejectUnauthorized: false });
  });
});

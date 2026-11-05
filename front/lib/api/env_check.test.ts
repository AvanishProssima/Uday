import { describe, expect, it } from "vitest";

// Pure-logic tests for the boot-time env validator (TICKET-21 + TICKET-23).
//
// We test the two concerns in isolation to avoid coupling to the global
// @app/lib/api/config mock (vite.setup.ts) and to the host's .env:
//   1. classifyValue — the placeholder-shape guard (TICKET-23).
//   2. runEnvChecks aggregation — by flipping process.env for the checks whose
//      probes read EnvironmentConfig / unmocked config modules directly.

import { EnvironmentConfig } from "@app/types/shared/utils/config";
import {
  type Check,
  classifyValue,
  runEnvChecks,
  warnIfTemporalPlaintext,
} from "./env_check";

// EnvironmentConfig caches values for the lifetime of the process; reset it
// between env mutations so each test observes the freshly-set value.
function resetCache(): void {
  // The cache is a private static record; clear it via the public surface by
  // re-reading. The simplest portable reset is to delete known keys we set.
  // Access is intentionally via the same module instance the app uses.
  const cache = (
    EnvironmentConfig as unknown as { cache: Record<string, string> }
  ).cache;
  for (const k of Object.keys(cache)) {
    delete cache[k];
  }
}

const baseCheck: Check = {
  envVar: "TEST_VAR",
  probe: () => {},
  critical: true,
  rejectPlaceholderValue: true,
};

describe("classifyValue (placeholder guard — TICKET-23)", () => {
  it("flags an empty value as missing", () => {
    expect(classifyValue("", baseCheck)).toBe("missing");
    expect(classifyValue(undefined, baseCheck)).toBe("missing");
  });

  it("flags explicit placeholder vocabulary", () => {
    for (const v of [
      "local-placeholder",
      "placeholder",
      "stub",
      "changeme",
      "your-api-key",
      "your_key",
      "xxxx",
      "todo",
      "replace-me",
      "dummy",
      "example",
      "test-key",
    ]) {
      expect(classifyValue(v, baseCheck)).toBe("placeholder");
    }
  });

  it("flags Razorpay test-mode keys — they must never ship to prod (spec #333)", () => {
    // Real live keys are rzp_live_…; the anchored shape cannot false-positive.
    for (const v of ["rzp_test_ABC123", "rzp_test_front_api_setup"]) {
      expect(classifyValue(v, baseCheck)).toBe("placeholder");
    }
    expect(classifyValue("rzp_live_ABC123DEF456", baseCheck)).toBe("ok");
  });

  it("flags a secret shorter than the length floor as placeholder", () => {
    // 11 chars -> below the 12-char floor -> placeholder.
    expect(classifyValue("abcdefghijk", baseCheck)).toBe("placeholder");
  });

  it("accepts a real-looking secret at or above the length floor", () => {
    expect(classifyValue("sk-real-looking-secret-1234567890", baseCheck)).toBe(
      "ok"
    );
  });

  it("allows short values when isPath is set (paths can be short)", () => {
    const pathCheck: Check = { ...baseCheck, isPath: true };
    // A real key-file path that happens to be short is not flagged on length.
    expect(classifyValue("/opt/uday/gcp.json", pathCheck)).toBe("ok");
    // ...but placeholder vocabulary still flags a path.
    expect(classifyValue("local-placeholder", pathCheck)).toBe("placeholder");
  });

  it("classifyValue applies the length floor regardless of rejectPlaceholderValue", () => {
    // classifyValue itself is a pure helper; the rejectPlaceholderValue flag
    // only controls whether runCheck *calls* it. The length floor still applies
    // whenever the helper is invoked, so a too-short value is never "ok".
    const noGuard: Check = { ...baseCheck, rejectPlaceholderValue: undefined };
    expect(classifyValue("short", noGuard)).toBe("placeholder");
    expect(classifyValue("a-real-enough-value", noGuard)).toBe("ok");
  });
});

describe("runEnvChecks (aggregation — TICKET-21)", () => {
  // These probes go through EnvironmentConfig directly (not the mocked config
  // module), so toggling process.env changes their outcome deterministically.
  const DEEPSEEK_KEY = "UDAY_MANAGED_DEEPSEEK_API_KEY";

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

  it("reports a missing optional var as optionalFailed (non-fatal)", () => {
    withEnv({ [DEEPSEEK_KEY]: undefined }, () => {
      const report = runEnvChecks();
      const hit = report.optionalFailed.find((r) => r.envVar === DEEPSEEK_KEY);
      expect(hit).toBeDefined();
      expect(hit?.outcome).toBe("missing");
    });
  });

  it("reports a placeholder-shaped optional var as placeholder", () => {
    withEnv({ [DEEPSEEK_KEY]: "local-placeholder" }, () => {
      const report = runEnvChecks();
      const hit = report.optionalFailed.find((r) => r.envVar === DEEPSEEK_KEY);
      expect(hit).toBeDefined();
      expect(hit?.outcome).toBe("placeholder");
    });
  });

  it("reports a real optional var as ok (not in any failed list)", () => {
    withEnv({ [DEEPSEEK_KEY]: "sk-real-deepseek-key-1234567890" }, () => {
      const report = runEnvChecks();
      expect(
        report.optionalFailed.find((r) => r.envVar === DEEPSEEK_KEY)
      ).toBeUndefined();
      expect(
        report.criticalFailed.find((r) => r.envVar === DEEPSEEK_KEY)
      ).toBeUndefined();
    });
  });

  it("keeps critical and optional failures in separate buckets", () => {
    // UDAY_PRIVATE_UPLOADS_BUCKET is a critical, unmocked storage getter.
    withEnv(
      {
        [DEEPSEEK_KEY]: undefined,
        UDAY_PRIVATE_UPLOADS_BUCKET: undefined,
      },
      () => {
        const report = runEnvChecks();
        expect(
          report.criticalFailed.find(
            (r) => r.envVar === "UDAY_PRIVATE_UPLOADS_BUCKET"
          )
        ).toBeDefined();
        expect(
          report.optionalFailed.find((r) => r.envVar === DEEPSEEK_KEY)
        ).toBeDefined();
        // Totals are internally consistent.
        expect(report.failed.length).toBe(
          report.criticalFailed.length + report.optionalFailed.length
        );
        expect(report.checked).toBe(report.ok + report.failed.length);
      }
    );
  });
});

describe("runEnvChecks (S3-aware storage — gap-closure GAP 2)", () => {
  // The object-storage backend decides which credential/project vars are
  // critical. GCS needs SERVICE_ACCOUNT + GOOGLE_CLOUD_PROJECT_ID; S3 needs
  // AWS_REGION instead. These probes go through EnvironmentConfig directly so
  // toggling process.env drives the outcome deterministically.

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

  it("makes AWS_REGION critical (boot-blocking) when STORAGE_BACKEND=s3", () => {
    withEnv({ STORAGE_BACKEND: "s3", AWS_REGION: undefined }, () => {
      const report = runEnvChecks();
      const hit = report.criticalFailed.find((r) => r.envVar === "AWS_REGION");
      expect(hit).toBeDefined();
      expect(hit?.outcome).toBe("missing");
    });
  });

  it("demotes SERVICE_ACCOUNT to non-critical when STORAGE_BACKEND=s3", () => {
    // Under S3 the GCS JSON key is unused, so a missing SERVICE_ACCOUNT must
    // not appear in the critical-failure bucket (would otherwise process.exit(1)
    // at boot).
    withEnv({ STORAGE_BACKEND: "s3", SERVICE_ACCOUNT: undefined }, () => {
      const report = runEnvChecks();
      expect(
        report.criticalFailed.find((r) => r.envVar === "SERVICE_ACCOUNT")
      ).toBeUndefined();
    });
  });

  it("demotes GOOGLE_CLOUD_PROJECT_ID to non-critical when STORAGE_BACKEND=s3", () => {
    withEnv(
      { STORAGE_BACKEND: "s3", GOOGLE_CLOUD_PROJECT_ID: undefined },
      () => {
        const report = runEnvChecks();
        expect(
          report.criticalFailed.find(
            (r) => r.envVar === "GOOGLE_CLOUD_PROJECT_ID"
          )
        ).toBeUndefined();
      }
    );
  });

  it("keeps bucket-name vars critical under S3 (backend-neutral)", () => {
    withEnv(
      { STORAGE_BACKEND: "s3", UDAY_PRIVATE_UPLOADS_BUCKET: undefined },
      () => {
        const report = runEnvChecks();
        expect(
          report.criticalFailed.find(
            (r) => r.envVar === "UDAY_PRIVATE_UPLOADS_BUCKET"
          )
        ).toBeDefined();
      }
    );
  });

  it("passes AWS_REGION when set under S3", () => {
    withEnv({ STORAGE_BACKEND: "s3", AWS_REGION: "ap-southeast-2" }, () => {
      const report = runEnvChecks();
      expect(
        report.criticalFailed.find((r) => r.envVar === "AWS_REGION")
      ).toBeUndefined();
    });
  });

  it("reports a missing S3_PUBLIC_BASE_URL as optional (non-fatal) so publicUrl() misconfig is surfaced at boot", () => {
    // S3_PUBLIC_BASE_URL is only needed by callers of publicUrl(); a missing
    // value must not be boot-blocking (the app still runs; publicUrl() throws
    // at its call site instead). It is listed so the operator sees the gap in
    // the boot report rather than discovering it from a runtime error.
    withEnv(
      {
        STORAGE_BACKEND: "s3",
        AWS_REGION: "ap-southeast-2",
        S3_PUBLIC_BASE_URL: undefined,
      },
      () => {
        const report = runEnvChecks();
        expect(
          report.optionalFailed.find((r) => r.envVar === "S3_PUBLIC_BASE_URL")
        ).toBeDefined();
        expect(
          report.criticalFailed.find((r) => r.envVar === "S3_PUBLIC_BASE_URL")
        ).toBeUndefined();
      }
    );
  });

  // D6: the REGION probe asserts the value is a legal region-union member —
  // a typo'd region fails the boot check instead of surfacing later as a bad
  // cast on the login-callback + LLM paths.
  it("fails the boot check on a REGION value outside the union (D6)", () => {
    withEnv({ REGION: "ap-southeast-1" }, () => {
      const report = runEnvChecks();
      const hit = report.criticalFailed.find((r) => r.envVar === "REGION");
      expect(hit).toBeDefined();
      // "placeholder" is the not-missing failure bucket: the value is set
      // but rejected — distinguishable from the old set-ness-only probe.
      expect(hit?.outcome).toBe("placeholder");
    });
  });

  it("passes the REGION check for the AWS deployment value (D6)", () => {
    withEnv({ REGION: "ap-southeast-2" }, () => {
      const report = runEnvChecks();
      expect(
        report.criticalFailed.find((r) => r.envVar === "REGION")
      ).toBeUndefined();
    });
  });
});

describe("warnIfTemporalPlaintext (C5 mTLS opt-out visibility)", () => {
  // withEnv, file-local idiom: snapshot -> set -> resetCache -> restore.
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

  it("warns when prod runs with TEMPORAL_MTLS=off", () => {
    withEnv({ NODE_ENV: "production", TEMPORAL_MTLS: "off" }, () => {
      expect(warnIfTemporalPlaintext()).toBe(true);
    });
  });

  it("does not warn when mTLS stays on (flag unset)", () => {
    withEnv({ NODE_ENV: "production", TEMPORAL_MTLS: undefined }, () => {
      expect(warnIfTemporalPlaintext()).toBe(false);
    });
  });

  it("does not warn on a typo value (only exact 'off' opts out)", () => {
    withEnv({ NODE_ENV: "production", TEMPORAL_MTLS: "of" }, () => {
      expect(warnIfTemporalPlaintext()).toBe(false);
    });
  });

  it("does not warn in dev even with the opt-out set (plaintext is normal there)", () => {
    withEnv({ NODE_ENV: "development", TEMPORAL_MTLS: "off" }, () => {
      expect(warnIfTemporalPlaintext()).toBe(false);
    });
  });
});

describe("runEnvChecks (D2 close-out probes — audit O7/W2-2)", () => {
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

  it("fails critical on missing REGION, TEMPORAL_ADDRESS, WORKOS_SESSION_COOKIE_DOMAIN", () => {
    withEnv(
      {
        REGION: undefined,
        TEMPORAL_ADDRESS: undefined,
        WORKOS_SESSION_COOKIE_DOMAIN: undefined,
      },
      () => {
        const report = runEnvChecks();
        const failed = report.criticalFailed.map((r) => r.envVar);
        expect(failed).toContain("REGION");
        expect(failed).toContain("TEMPORAL_ADDRESS");
        expect(failed).toContain("WORKOS_SESSION_COOKIE_DOMAIN");
      }
    );
  });

  it("passes those criticals when set", () => {
    withEnv(
      {
        REGION: "us-central1",
        TEMPORAL_ADDRESS: "10.42.51.6:7233",
        WORKOS_SESSION_COOKIE_DOMAIN: ".prossimatech.com",
      },
      () => {
        const report = runEnvChecks();
        const failed = report.criticalFailed.map((r) => r.envVar);
        expect(failed).not.toContain("REGION");
        expect(failed).not.toContain("TEMPORAL_ADDRESS");
        expect(failed).not.toContain("WORKOS_SESSION_COOKIE_DOMAIN");
      }
    );
  });

  it("warns (optionalFailed, non-fatal) on missing TEXT_EXTRACTION_URL and LITELLM_BASE_URL when the D5 preference is off", () => {
    withEnv(
      {
        TEXT_EXTRACTION_URL: undefined,
        LITELLM_BASE_URL: undefined,
        // Pin the preference OFF so this case stays about the optional
        // bucket regardless of the host's .env (the pairing cases below
        // cover the on-flip).
        PREFERRED_LLM_HOST: undefined,
      },
      () => {
        const report = runEnvChecks();
        const optional = report.optionalFailed.map((r) => r.envVar);
        expect(optional).toContain("TEXT_EXTRACTION_URL");
        expect(optional).toContain("LITELLM_BASE_URL");
        const critical = report.criticalFailed.map((r) => r.envVar);
        expect(critical).not.toContain("TEXT_EXTRACTION_URL");
        expect(critical).not.toContain("LITELLM_BASE_URL");
        // Unset preference is the native-first default — must not warn.
        expect(optional).not.toContain("PREFERRED_LLM_HOST");
      }
    );
  });

  it("fails CRITICAL on missing LITELLM_BASE_URL when PREFERRED_LLM_HOST=litellm (the L4 drift guard)", () => {
    withEnv(
      { PREFERRED_LLM_HOST: "litellm", LITELLM_BASE_URL: undefined },
      () => {
        const report = runEnvChecks();
        const critical = report.criticalFailed.map((r) => r.envVar);
        expect(critical).toContain("LITELLM_BASE_URL");
        // The preference itself reads as ok (recognized host, no typo).
        const all = [...report.criticalFailed, ...report.optionalFailed].map(
          (r) => r.envVar
        );
        expect(all).not.toContain("PREFERRED_LLM_HOST");
      }
    );
  });

  it("passes the pairing when both PREFERRED_LLM_HOST=litellm and LITELLM_BASE_URL are set", () => {
    withEnv(
      {
        PREFERRED_LLM_HOST: "litellm",
        LITELLM_BASE_URL: "http://litellm.prossima.internal:4000/v1",
      },
      () => {
        const report = runEnvChecks();
        const failed = [...report.criticalFailed, ...report.optionalFailed].map(
          (r) => r.envVar
        );
        expect(failed).not.toContain("LITELLM_BASE_URL");
        expect(failed).not.toContain("PREFERRED_LLM_HOST");
      }
    );
  });

  it("warns on a typo'd PREFERRED_LLM_HOST (set but ignored by the getter)", () => {
    withEnv({ PREFERRED_LLM_HOST: "litellm-proxy" }, () => {
      const report = runEnvChecks();
      const optional = report.optionalFailed.map((r) => r.envVar);
      expect(optional).toContain("PREFERRED_LLM_HOST");
      const critical = report.criticalFailed.map((r) => r.envVar);
      expect(critical).not.toContain("PREFERRED_LLM_HOST");
    });
  });
});

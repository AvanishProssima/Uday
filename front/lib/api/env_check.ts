// Boot-time environment-variable validator.
//
// The env layer (`EnvironmentConfig`) is lazy: getters throw only on first
// access, so a missing/placeholder required var passes boot and fails
// mid-request with a cryptic error. This module eagerly probes the relevant
// config getters once at startup and logs a single, aggregated report before
// the server binds its socket — surfacing the whole "hidden setup issue" class
// up front instead of one request at a time.
//
// Compliance:
// - [GEN8] uses the app `logger`, never `console.*`.
// - [GEN11] goes through the `config` modules and `EnvironmentConfig`, never
//   `process.env` directly.
//
// Failure policy:
// - `MISSING`/`PLACEHOLDER` on an always-required ("critical") var is fatal in
//   production (`process.exit(1)` at boot) and warn-only in dev (so local dev
//   can boot with a partial `.env`).
// - The same defects on an *optional / feature-gated* var only warn in dev and
//   are non-fatal in prod (a rarely-used key must not take prod down).
//
// See SETUP_VERIFICATION.md (TICKET-21 + TICKET-23).

import config from "@app/lib/api/config";
import fileStorageConfig from "@app/lib/file_storage/config";
import productionChecksConfig from "@app/lib/production_checks/config";
import logger from "@app/logger/logger";
import { isRegionType, SUPPORTED_REGIONS } from "@app/types/region";
import { isDevelopment } from "@app/types/shared/env";
import { EnvironmentConfig } from "@app/types/shared/utils/config";

type Outcome = "ok" | "missing" | "placeholder";

interface CheckResult {
  envVar: string;
  outcome: Outcome;
  detail?: string;
}

export interface Check {
  envVar: string;
  // Probes the config getter. Must go through a config module
  // (EnvironmentConfig / config.*), never `process.env` directly.
  // Throws if the var is missing.
  probe: () => void;
  // `true` = always required by the running app (DB, Redis, auth, storage).
  // `false` = optional or only needed when a feature is exercised.
  critical: boolean;
  // When true, a placeholder-shaped *value* is also a failure (TICKET-23).
  // Secrets/keys/paths pass the presence check but may still be stubs.
  rejectPlaceholderValue?: boolean;
  // SERVICE_ACCOUNT is a path-or-JSON; treat length leniently.
  isPath?: boolean;
  // Skip the check entirely when this env var is "true". Used for SERVICE_ACCOUNT
  // when GCP_USE_ADC=true (the GCS client uses Application Default Credentials
  // and never reads SERVICE_ACCOUNT, so it must not be flagged).
  skipIfEnvVar?: string;
}

// Words/shapes that indicate a value is a stub rather than a real secret.
// Intentionally narrow: a false positive (flagging a real value) is worse than
// a false negative here, so we match explicit placeholder vocabulary and the
// documented `local-placeholder` stub.
const PLACEHOLDER_PATTERN =
  /placeholder|local-placeholder|^stub$|^changeme$|^your[-_]|^xxx+$|^todo$|^replace[-_]?me$|^dummy$|^example$|^test[-_]?key$|^rzp_test/i;

// Real secrets, tokens, JWT signing keys, and connection URIs are all well
// over this length. A "secret" shorter than this is almost certainly a stub.
const MIN_SECRET_LENGTH = 12;

// Exported for unit testing.
export function classifyValue(
  value: string | undefined,
  check: Check
): Outcome {
  if (value === undefined || value.length === 0) {
    return "missing";
  }
  if (PLACEHOLDER_PATTERN.test(value)) {
    return "placeholder";
  }
  // Length floor applies to secrets; paths can legitimately be short.
  if (!check.isPath && value.length < MIN_SECRET_LENGTH) {
    return "placeholder";
  }
  return "ok";
}

// Runs a single check, classifying the failure. Never throws: it reports every
// problem so the operator sees them all at once rather than fixing them
// one-at-a-time across reboots.
function runCheck(check: Check): CheckResult {
  // Optional escape hatch: some vars are only required in certain modes. When
  // the env var named by skipIfEnvVar is "true", the check is reported as
  // skipped (ok-with-note). Goes through EnvironmentConfig per [GEN11].
  if (
    check.skipIfEnvVar &&
    EnvironmentConfig.getOptionalEnvVariable(check.skipIfEnvVar) === "true"
  ) {
    return {
      envVar: check.envVar,
      outcome: "ok",
      detail: `skipped (${check.skipIfEnvVar}=true; not required in this mode)`,
    };
  }

  // 1) Does the getter consider it present? (Throws via EnvironmentConfig if not.)
  let rawValue: string | undefined;
  try {
    check.probe();
    // Re-read through the (now-cached) value for the placeholder-shape test,
    // without touching process.env. EnvironmentConfig caches after first read.
    rawValue = EnvironmentConfig.getOptionalEnvVariable(check.envVar);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : `non-error thrown: ${String(err)}`;
    const isMissing = /required but not set|is not set|is required/i.test(msg);
    return {
      envVar: check.envVar,
      outcome: isMissing ? "missing" : "placeholder",
      detail: msg,
    };
  }

  // 2) TICKET-23: a non-empty value may still be a placeholder shape.
  if (check.rejectPlaceholderValue) {
    const outcome = classifyValue(rawValue, check);
    if (outcome !== "ok") {
      return {
        envVar: check.envVar,
        outcome,
        detail:
          outcome === "missing"
            ? `${check.envVar} is set but empty`
            : `${check.envVar} has a placeholder-shaped value`,
      };
    }
  }

  return { envVar: check.envVar, outcome: "ok" };
}

function buildChecks(): Check[] {
  // A few getters are shared by multiple vars (e.g. getElasticsearchConfig reads
  // 3 vars); we still list each env var individually so the report names the
  // exact offender. The probe for a shared getter is identical across its vars,
  // which is fine — the placeholder check then disambiguates by re-reading.

  // The object-storage backend decides which credential/project vars are
  // critical: GCS needs SERVICE_ACCOUNT + GOOGLE_CLOUD_PROJECT_ID; S3 needs
  // AWS_REGION instead. Bucket-name vars are backend-neutral (stay critical
  // either way). Read once so a single env flip is reflected consistently.
  const backend = fileStorageConfig.getStorageBackend();
  const isS3 = backend === "s3";

  // D5 host-preference flip: when on, the LiteLLM (Bedrock) endpoints win
  // the region sort and the proxy becomes load-bearing. An unset
  // LITELLM_BASE_URL then falls back to the getter's docker-compose default
  // (litellm-proxy), unresolvable on ECS — registered + preferred +
  // unreachable is the L4 incident shape, fatal at request time with no
  // boot signal. getPreferredLlmHost() returns non-null exactly when the
  // preference is set to a recognized host, so this needs no string
  // literal. Read once so the pairing is consistent within one report.
  const litellmPreferred = config.getPreferredLlmHost() !== null;

  return [
    // --- Databases ---
    {
      envVar: "FRONT_DATABASE_URI",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => EnvironmentConfig.getEnvVariable("FRONT_DATABASE_URI"),
    },
    {
      envVar: "CONNECTORS_DATABASE_URI",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () =>
        void productionChecksConfig.getConnectorsDatabasePrimaryUri(),
    },
    {
      envVar: "CORE_DATABASE_URI",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void productionChecksConfig.getCoreDatabasePrimaryUri(),
    },

    // --- Cache / queue (Redis) ---
    {
      envVar: "REDIS_URI",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getRedisUri(),
    },
    {
      envVar: "REDIS_CACHE_URI",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getRedisCacheUri(),
    },
    {
      // TLS trust for rediss:// endpoints (ElastiCache). Only needed once
      // the URIs flip to rediss:// (Phase D2): node-redis defaults to
      // rejectUnauthorized=true against the Amazon ElastiCache CA, so the
      // connection fails at handshake without a CA bundle. Optional and
      // warn-only until then — a missing value does not break local dev
      // (bare redis://). See lib/api/redis_tls.ts.
      envVar: "REDIS_TLS_CA",
      critical: false,
      probe: () => {
        if (config.getOptionalRedisTlsCa() === undefined) {
          throw new Error("REDIS_TLS_CA is not set");
        }
      },
    },
    {
      // Escape hatch: "false" disables Redis TLS cert verification (must
      // be exactly "false" when set — anything else is a typo that would
      // silently keep verification on and mask the intended config).
      envVar: "REDIS_REJECT_UNAUTHORIZED",
      critical: false,
      probe: () => {
        const value = config.getOptionalRedisRejectUnauthorized();
        if (value !== undefined && value !== "false") {
          throw new Error(
            `REDIS_REJECT_UNAUTHORIZED must be "false" when set (got "${value}")`
          );
        }
      },
    },

    // --- Search (Elasticsearch) ---
    {
      envVar: "ELASTICSEARCH_URL",
      critical: true,
      probe: () => void config.getElasticsearchConfig(),
    },
    {
      envVar: "ELASTICSEARCH_USERNAME",
      critical: true,
      probe: () => void config.getElasticsearchConfig(),
    },
    {
      envVar: "ELASTICSEARCH_PASSWORD",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getElasticsearchConfig(),
    },

    // --- Auth (WorkOS) — login is impossible without these ---
    {
      envVar: "WORKOS_API_KEY",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getWorkOSApiKey(),
    },
    {
      envVar: "WORKOS_CLIENT_ID",
      critical: true,
      probe: () => void config.getWorkOSClientId(),
    },
    {
      envVar: "WORKOS_COOKIE_PASSWORD",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getWorkOSCookiePassword(),
    },
    {
      envVar: "WORKOS_ISSUER_URL",
      critical: true,
      probe: () => void config.getWorkOSIssuerURL(),
    },
    {
      envVar: "WORKOS_AUTHKIT_DOMAIN",
      critical: true,
      probe: () => void config.getWorkOSAuthKitDomain(),
    },
    {
      envVar: "WORKOS_ENVIRONMENT_ID",
      critical: true,
      probe: () => void config.getWorkOSEnvironmentId(),
    },

    // --- core-api + connectors IPC ---
    {
      envVar: "CORE_API",
      critical: true,
      probe: () => void config.getCoreAPIConfig(),
    },
    {
      envVar: "CONNECTORS_API",
      critical: true,
      probe: () => void config.getConnectorsAPIConfig(),
    },
    {
      envVar: "DUST_CONNECTORS_SECRET",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getConnectorsAPIConfig(),
    },
    {
      envVar: "DUST_CONNECTORS_WEBHOOKS_SECRET",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getConnectorsAPIConfig(),
    },

    // --- Temporal + region + session domain (the hotfix-era gap classes,
    // audit O7/W2-2): each of these throwing getters lives on a request or
    // boot path that shallow health checks never touch. ---
    {
      // App-level region union (D6): ap-southeast-2 on the AWS prod
      // deployment; the GCP values remain for local dev + legacy data.
      // Read by getCurrentRegion() with NO fallback — login-callback + LLM
      // paths. The probe asserts the value is a legal union member so a
      // typo'd region fails the boot check instead of surfacing later as a
      // bad cast on the login/LLM paths.
      envVar: "REGION",
      critical: true,
      probe: () => {
        const region = EnvironmentConfig.getEnvVariable("REGION");
        if (!isRegionType(region)) {
          throw new Error(
            `REGION must be one of ${SUPPORTED_REGIONS.join("|")}`
          );
        }
      },
    },
    {
      // Self-hosted Temporal (C5): workers/clients 500 or idle without it.
      envVar: "TEMPORAL_ADDRESS",
      critical: true,
      probe: () => EnvironmentConfig.getEnvVariable("TEMPORAL_ADDRESS"),
    },
    {
      // PROD-FATAL when absent (login/logout cookie domain; frame_session).
      envVar: "WORKOS_SESSION_COOKIE_DOMAIN",
      critical: true,
      probe: () =>
        EnvironmentConfig.getEnvVariable("WORKOS_SESSION_COOKIE_DOMAIN"),
    },
    {
      // Critical exactly when the D5 host preference is on (litellmPreferred
      // above): preferred + unset means the sort sends LLM traffic to the
      // getter's docker-compose default, which never resolves on ECS —
      // fatal in prod at boot instead of at the first chat request. With
      // the preference off, an unset URL only matters if a litellm endpoint
      // is ever selected, so warn-only remains right.
      envVar: "LITELLM_BASE_URL",
      critical: litellmPreferred,
      probe: () => {
        const value =
          EnvironmentConfig.getOptionalEnvVariable("LITELLM_BASE_URL");
        if (!value) {
          throw new Error("LITELLM_BASE_URL is not set");
        }
        return value;
      },
    },
    {
      // Typo guard for the flip itself: the getter IGNORES any value other
      // than the recognized litellm host, so a typo'd PREFERRED_LLM_HOST
      // silently behaves like unset (native-first). The probe only throws
      // on that set-but-ignored case — unset is the normal default and must
      // not warn. Warn-only by design: the failure mode is a no-op
      // preference, not an outage.
      envVar: "PREFERRED_LLM_HOST",
      critical: false,
      probe: () => {
        const value =
          EnvironmentConfig.getOptionalEnvVariable("PREFERRED_LLM_HOST");
        if (value !== undefined && config.getPreferredLlmHost() === null) {
          throw new Error(
            `PREFERRED_LLM_HOST='${value}' is not a recognized host (only 'litellm'); the getter ignores it, so routing stays native-first`
          );
        }
        return value ?? "";
      },
    },
    {
      // Optional until the tika service deploys (#104): binary-document
      // uploads 500 per use while unset — warn loudly instead.
      envVar: "TEXT_EXTRACTION_URL",
      critical: false,
      probe: () => {
        const value = EnvironmentConfig.getOptionalEnvVariable(
          "TEXT_EXTRACTION_URL"
        );
        if (!value) {
          throw new Error("TEXT_EXTRACTION_URL is not set");
        }
        return value;
      },
    },

    // --- Storage ---
    // The object-storage backend drives which credential/project vars are
    // critical: GCS needs SERVICE_ACCOUNT (GCS JSON key) + GOOGLE_CLOUD_PROJECT_ID;
    // S3 needs AWS_REGION and uses neither GCS var. Bucket names are
    // backend-neutral and stay critical either way.
    {
      envVar: "SERVICE_ACCOUNT",
      // Critical only for the GCS backend; S3 never reads it.
      critical: !isS3,
      rejectPlaceholderValue: true,
      isPath: true,
      // When GCP_USE_ADC=true, the GCS client uses Application Default
      // Credentials and never reads SERVICE_ACCOUNT, so don't flag it.
      skipIfEnvVar: "GCP_USE_ADC",
      probe: () => fileStorageConfig.getServiceAccount(),
    },
    {
      envVar: "DUST_PRIVATE_UPLOADS_BUCKET",
      critical: true,
      probe: () => fileStorageConfig.getPrivateUploadsBucket(),
    },
    {
      envVar: "GOOGLE_CLOUD_PROJECT_ID",
      // Critical only for the GCS backend; S3 never reads it.
      critical: !isS3,
      probe: () => void config.getGoogleCloudProjectId(),
    },
    {
      // Required only by the S3 backend (the S3 client is built with an explicit
      // region because Fargate does not inject AWS_REGION). Absent under GCS, so
      // it is included only when STORAGE_BACKEND=s3.
      envVar: "AWS_REGION",
      critical: isS3,
      probe: () => void fileStorageConfig.getAwsRegion(),
    },
    {
      // Canonical public base URL for S3-served assets (CloudFront/custom
      // domain). Only needed by callers of StorageFileHandle.publicUrl() under
      // S3, for genuinely public assets (avatars / public uploads); private
      // objects use getSignedUrl. Optional and warn-only: a missing value does
      // not break the app, it just throws at the publicUrl() call site, so
      // surfacing it here gives the operator a boot-time heads-up instead of a
      // runtime error. The probe throws when the optional getter returns
      // undefined so a missing value lands in optionalFailed (mirroring the
      // other optional bucket vars); `critical: false` keeps it non-fatal.
      envVar: "S3_PUBLIC_BASE_URL",
      critical: false,
      probe: () => {
        if (fileStorageConfig.getOptionalS3PublicBaseUrl() === undefined) {
          throw new Error("S3_PUBLIC_BASE_URL is not set");
        }
      },
    },

    // --- Sandbox (E2B) ---
    {
      envVar: "E2B_API_KEY",
      critical: true,
      rejectPlaceholderValue: true,
      probe: () => void config.getE2BSandboxConfig(),
    },

    // --- App URLs (client-facing) ---
    {
      envVar: "NEXT_PUBLIC_DUST_API_URL",
      critical: true,
      probe: () => void config.getApiBaseUrl(),
    },
    {
      envVar: "NEXT_PUBLIC_DUST_APP_URL",
      critical: true,
      probe: () => void config.getAppUrl(),
    },
    {
      envVar: "NEXT_PUBLIC_DUST_STATIC_WEBSITE_URL",
      critical: true,
      probe: () => void config.getStaticWebsiteUrl(),
    },

    // --- Optional: LLM provider keys (only DeepSeek is set today) ---
    {
      envVar: "DUST_MANAGED_DEEPSEEK_API_KEY",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () =>
        EnvironmentConfig.getEnvVariable("DUST_MANAGED_DEEPSEEK_API_KEY"),
    },

    // --- Optional: additional GCS buckets (each throws lazily on first use) ---
    {
      envVar: "DUST_DATA_SOURCES_BUCKET",
      critical: false,
      probe: () => fileStorageConfig.getDustDataSourcesBucket(),
    },
    {
      envVar: "DUST_UPSERT_QUEUE_BUCKET",
      critical: false,
      probe: () => fileStorageConfig.getUpsertQueueBucket(),
    },
    {
      envVar: "DUST_WEBHOOK_REQUESTS_BUCKET",
      critical: false,
      probe: () => fileStorageConfig.getWebhookRequestsBucket(),
    },
    {
      envVar: "DUST_LLM_TRACES_BUCKET",
      critical: false,
      probe: () => fileStorageConfig.getLLMTracesBucket(),
    },
    {
      envVar: "DUST_POKE_USER_CONFIG_BUCKET",
      critical: false,
      probe: () => fileStorageConfig.getPokeUserConfigBucket(),
    },
    {
      envVar: "DUST_TABLES_BUCKET",
      critical: false,
      probe: () => fileStorageConfig.getDustTablesBucket(),
    },

    // --- Optional: integrations (each only fails when its feature runs) ---
    {
      envVar: "SENDGRID_API_KEY",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getSendgridApiKey(),
    },
    {
      envVar: "STRIPE_SECRET_KEY",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getStripeSecretKey(),
    },
    {
      envVar: "STRIPE_SECRET_WEBHOOK_KEY",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getStripeSecretWebhookKey(),
    },
    {
      envVar: "RAZORPAY_KEY_ID",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getRazorpayKeyId(),
    },
    {
      envVar: "RAZORPAY_KEY_SECRET",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getRazorpayKeySecret(),
    },
    {
      envVar: "RAZORPAY_WEBHOOK_SECRET",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getRazorpayWebhookSecret(),
    },
    {
      envVar: "NOVU_SECRET_KEY",
      critical: false,
      rejectPlaceholderValue: true,
      probe: () => void config.getNovuSecretKey(),
    },
  ];
}

export interface EnvCheckReport {
  checked: number;
  ok: number;
  failed: CheckResult[];
  criticalFailed: CheckResult[];
  optionalFailed: CheckResult[];
}

// Runs every check and returns the aggregated report. Does not log or exit —
// callers decide the severity. Exported for unit testing.
export function runEnvChecks(): EnvCheckReport {
  const checks = buildChecks();
  const results = checks.map(runCheck);
  const criticalFailed: CheckResult[] = [];
  const optionalFailed: CheckResult[] = [];
  results.forEach((r, i) => {
    if (r.outcome === "ok") {
      return;
    }
    if (checks[i].critical) {
      criticalFailed.push(r);
    } else {
      optionalFailed.push(r);
    }
  });

  return {
    checked: results.length,
    ok: results.length - criticalFailed.length - optionalFailed.length,
    failed: [...criticalFailed, ...optionalFailed],
    criticalFailed,
    optionalFailed,
  };
}

// C5 (2026-08-14 decision): TEMPORAL_MTLS=off is the documented exception to
// the "TLS everywhere" GO gate — self-hosted Temporal runs plaintext inside
// the VPC. The exception must be VISIBLE at every boot, never silent.
// Warn-only by design: plaintext-in-VPC is an accepted state, not a failure.
// Exported for unit testing. Returns true when the warning fired.
export function warnIfTemporalPlaintext(): boolean {
  if (!config.getTemporalMtlsDisabled()) {
    return false;
  }
  // Warn only in deployed environments — in dev/local, plaintext Temporal is
  // the normal state and the warning would be noise. [GEN11]: read NODE_ENV
  // through EnvironmentConfig, matching the skipIfEnvVar idiom above.
  const nodeEnv = EnvironmentConfig.getOptionalEnvVariable("NODE_ENV");
  if (nodeEnv !== "production" && nodeEnv !== "staging") {
    return false;
  }
  logger.warn(
    "[env-check] TEMPORAL_MTLS=off — Temporal client traffic is PLAINTEXT " +
      "(the accepted VPC-internal exception per C5; the GO gate's " +
      "'TLS everywhere' is scoped to internet-facing endpoints). " +
      "Verify this is intended for this deployment."
  );
  return true;
}

// Probe the environment and emit a single aggregated log block. Fatal in prod
// on any critical failure; always non-fatal in dev (we warn loudly instead so
// local dev can boot with a partially-populated .env).
export function runAndReportEnvChecks(): void {
  const report = runEnvChecks();
  const dev = isDevelopment();

  // Fires independently of the check outcomes (and must fire even when every
  // check passes, hence before the early-return on a clean report).
  warnIfTemporalPlaintext();

  if (report.failed.length === 0) {
    logger.info(
      { checked: report.checked },
      "[env-check] all checked environment variables are set and non-placeholder"
    );
    return;
  }

  // Always log the full, aggregated list — one block, all problems at once.
  logger.warn(
    {
      checked: report.checked,
      ok: report.ok,
      failed: report.failed,
      criticalFailedCount: report.criticalFailed.length,
      optionalFailedCount: report.optionalFailed.length,
      dev,
    },
    "[env-check] environment variable check found problems"
  );

  // Critical failures are fatal in production: the app cannot serve any
  // request without these. Exit so the orchestrator surfaces the failure
  // instead of serving 500s on every request. In dev, log loudly but boot
  // (see the `!dev` guard below and the failure-policy note up top).
  if (report.criticalFailed.length > 0 && !dev) {
    logger.error(
      {
        critical: report.criticalFailed,
      },
      "[env-check] critical environment variables missing/placeholder — refusing to start (set NODE_ENV=development to boot anyway with warnings)"
    );
    process.exit(1);
  }
}

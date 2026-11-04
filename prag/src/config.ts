/**
 * Type-safe access to environment configuration.
 *
 * CODING_RULES [GEN11]: environment variables are read exactly once, here, and
 * validated with zod [GEN13]. No other module may touch `process.env` — import
 * `loadConfig` / `getConfig` instead.
 */
import { createRequire } from "node:module";
import { z } from "zod";

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3300),
  HOST: z.string().min(1).default("127.0.0.1"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  // The dedicated prag Postgres (see README setup).
  DATABASE_URL: z
    .string()
    .url()
    .default("postgres://prag:prag@127.0.0.1:5434/prag"),
  // Local-disk storage root for uploaded documents (LocalDiskStorage).
  // Relative paths resolve against the process working directory.
  STORAGE_ROOT: z.string().min(1).default("data/storage"),
  // OpenAI-compatible LLM endpoint for extraction (LiteLLM in production).
  // Empty means the extraction routes answer with a not-configured error.
  LLM_BASE_URL: z.string().default(""),
  LLM_API_KEY: z.string().default(""),
  LLM_MODEL: z.string().default(""),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  // Single-operator UI auth: the login form must present this token. Empty
  // means the UI cannot be logged into (deny-all) — set it in production.
  OPERATOR_TOKEN: z.string().default(""),
});

const PackageSchema = z.object({ version: z.string() });

export type PragLogLevel = "debug" | "info" | "warn" | "error";

export type PragNodeEnv = "development" | "test" | "production";

export type PragConfig = {
  port: number;
  host: string;
  logLevel: PragLogLevel;
  nodeEnv: PragNodeEnv;
  databaseUrl: string;
  storageRoot: string;
  llm: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
  };
  operatorToken: string;
  appVersion: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PragConfig {
  const parsed = EnvSchema.parse(env);
  // The require call is relative to this source file, so it resolves the app
  // root's package.json both from src/ (tsx, vitest) and from dist/ (tsc build).
  const require = createRequire(import.meta.url);
  const pkg = PackageSchema.parse(require("../package.json"));
  return {
    port: parsed.PORT,
    host: parsed.HOST,
    logLevel: parsed.LOG_LEVEL,
    nodeEnv: parsed.NODE_ENV,
    databaseUrl: parsed.DATABASE_URL,
    storageRoot: parsed.STORAGE_ROOT,
    llm: {
      baseUrl: parsed.LLM_BASE_URL,
      apiKey: parsed.LLM_API_KEY,
      model: parsed.LLM_MODEL,
      timeoutMs: parsed.LLM_TIMEOUT_MS,
    },
    operatorToken: parsed.OPERATOR_TOKEN,
    appVersion: pkg.version,
  };
}

let cached: PragConfig | null = null;

/** Process-wide config, loaded once. Tests use `loadConfig` with explicit env. */
export function getConfig(): PragConfig {
  cached ??= loadConfig();
  return cached;
}

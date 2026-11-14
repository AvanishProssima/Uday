import { EnvironmentConfig } from "@connectors/types";

export const apiConfig = {
  getOAuthAPIConfig: (): { url: string; apiKey: string | null } => {
    return {
      url: EnvironmentConfig.getEnvVariable("OAUTH_API"),
      apiKey: EnvironmentConfig.getOptionalEnvVariable("OAUTH_API_KEY") ?? null,
    };
  },
  getUdayFrontAPIUrl: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_FRONT_API");
  },
  getUdayAppUrl: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("UDAY_APP_URL") ??
      EnvironmentConfig.getEnvVariable("UDAY_CLIENT_FACING_URL")
    );
  },
  getTextExtractionUrl: (): string => {
    return EnvironmentConfig.getEnvVariable("TEXT_EXTRACTION_URL");
  },
  getFirecrawlAPIConfig: (): { apiKey: string } => {
    return {
      apiKey: EnvironmentConfig.getEnvVariable("FIRECRAWL_API_KEY"),
    };
  },
  getUntrustedEgressProxyHost: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "UNTRUSTED_EGRESS_PROXY_HOST"
    );
  },
  getUntrustedEgressProxyPort: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable(
      "UNTRUSTED_EGRESS_PROXY_PORT"
    );
  },
  getUdayConnectorsWebhooksSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_CONNECTORS_WEBHOOKS_SECRET");
  },
  getConnectorsPublicURL: (): string => {
    return EnvironmentConfig.getEnvVariable("CONNECTORS_PUBLIC_URL");
  },
  getMicrosoftBotId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("MICROSOFT_BOT_ID");
  },
  getMicrosoftBotPassword: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("MICROSOFT_BOT_PASSWORD");
  },
  getMicrosoftBotTenantId: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("MICROSOFT_BOT_TENANT_ID");
  },
  getIsMicrosoftPrimaryRegion: (): boolean => {
    return (
      EnvironmentConfig.getOptionalEnvVariable(
        "MICROSOFT_BOT_IS_PRIMARY_REGION"
      ) === "true"
    );
  },
  getDiscordAppPublicKey: (): string => {
    return EnvironmentConfig.getEnvVariable("DISCORD_APP_PUBLIC_KEY");
  },
  getDiscordBotToken: (): string => {
    return EnvironmentConfig.getEnvVariable("DISCORD_BOT_TOKEN");
  },
  getDiscordApplicationId: (): string => {
    return EnvironmentConfig.getEnvVariable("DISCORD_APP_ID");
  },
  // WhatsApp Cloud API webhook credentials (ticket #458): the app secret keys
  // the X-Hub-Signature-256 HMAC over every inbound POST, the verify token
  // gates the GET subscription handshake. Optional so environments without
  // WhatsApp stay bootable — the handler answers 503 when a request actually
  // arrives and either is unset (the infra leg, #463, stages both).
  getWhatsAppAppSecret: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_APP_SECRET");
  },
  getWhatsAppVerifyToken: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("WHATSAPP_VERIFY_TOKEN");
  },
  // Self-hosted Temporal (e.g. on ECS, TICKET-C5) overrides the server address;
  // unset → getConnectionOptions derives it from the namespace (Temporal Cloud,
  // `.tmprl.cloud`). Honored only in production/staging — the non-deployed path
  // returns `{}` before reading this. Mirrored in front/lib/api/config.ts; the
  // two packages have no shared config module, so the duplication is intentional.
  // STORAGE_BACKEND=gcs (default) | s3 — mirrors front's Phase A getter; the
  // connectors-local file_storage facade switches on it (D0).
  getStorageBackend: (): "gcs" | "s3" => {
    return EnvironmentConfig.getOptionalEnvVariable("STORAGE_BACKEND") === "s3"
      ? "s3"
      : "gcs";
  },
  // AWS region for the S3 storage backend (required when STORAGE_BACKEND=s3).
  // Mirrors front/lib/file_storage/config.ts getAwsRegion — explicit region
  // is mandatory on Fargate (no AWS_REGION injection, no IMDS there).
  getAwsRegion: (): string => {
    return EnvironmentConfig.getEnvVariable("AWS_REGION");
  },
  getTemporalAddress: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_ADDRESS");
  },
  // [GEN11]: the temporal connection helpers read these through this module.
  getTemporalNamespace: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_NAMESPACE");
  },
  // Node env with the same default getConnectionOptions used to inline.
  // Mirrors front/lib/api/config.ts (the duplication is intentional — no
  // shared config module between the two packages).
  getNodeEnv: (): string => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("NODE_ENV") ?? "development"
    );
  },
  // Cert paths for Temporal Cloud client mTLS (TEMPORAL_MTLS unset/on).
  getTemporalCertPath: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_CERT_PATH");
  },
  getTemporalCertKeyPath: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_CERT_KEY_PATH");
  },
  // TEMPORAL_MTLS=off is the EXPLICIT opt-out from client mTLS for self-hosted
  // Temporal running plaintext inside the VPC (C5 round-2 decision, 2026-08-14:
  // never silent inference — a forgotten cert secret must fail loudly, not
  // quietly yield plaintext). Only the exact string "off" opts out; anything
  // else (unset, "on", a typo) keeps mTLS — the fail-safe direction. Mirrored
  // in front/lib/api/config.ts; the duplication is intentional (no shared
  // config module between the two packages).
  getTemporalMtlsDisabled: (): boolean => {
    return EnvironmentConfig.getOptionalEnvVariable("TEMPORAL_MTLS") === "off";
  },
};

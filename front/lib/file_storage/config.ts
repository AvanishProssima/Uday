import { EnvironmentConfig } from "@app/types/shared/utils/config";

const config = {
  getServiceAccount: (): string => {
    return EnvironmentConfig.getEnvVariable("SERVICE_ACCOUNT");
  },
  getPublicUploadBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_UPLOAD_BUCKET");
  },
  getPrivateUploadsBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_PRIVATE_UPLOADS_BUCKET");
  },
  getUpsertQueueBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_UPSERT_QUEUE_BUCKET");
  },
  getUdayDataSourcesBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_DATA_SOURCES_BUCKET");
  },
  getWebhookRequestsBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_WEBHOOK_REQUESTS_BUCKET");
  },
  getLLMTracesBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_LLM_TRACES_BUCKET");
  },
  getPokeUserConfigBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_POKE_USER_CONFIG_BUCKET");
  },
  getUdayTablesBucket: (): string => {
    // TODO: we need to make sure this is set on front-reloc deployments
    return EnvironmentConfig.getEnvVariable("UDAY_TABLES_BUCKET");
  },
  /**
   * Selects the object-storage backend: `"gcs"` (default) or `"s3"`. Driven by
   * the `STORAGE_BACKEND` env var; resolves to `"gcs"` when unset or set to any
   * value other than `"s3"`.
   */
  getStorageBackend: (): "gcs" | "s3" => {
    const v = EnvironmentConfig.getOptionalEnvVariable("STORAGE_BACKEND");
    return v === "s3" ? "s3" : "gcs";
  },
  /**
   * AWS region for the S3 client. **Required** when `STORAGE_BACKEND=s3`; the
   * {@link S3StorageBackend} constructor passes it explicitly because Fargate
   * does not inject `AWS_REGION` and the IMDS region path needs the EC2
   * instance profile (unavailable on Fargate). Reads `AWS_REGION`.
   */
  getAwsRegion: (): string => {
    return EnvironmentConfig.getEnvVariable("AWS_REGION");
  },
  /**
   * Optional override for the S3 client endpoint. Used **only** to point the
   * client at a LocalStack container in local dev (`S3_CLIENT_ENDPOINT`); in
   * production this is `undefined` so the client talks to real AWS.
   */
  getOptionalS3ClientEndpoint: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("S3_CLIENT_ENDPOINT");
  },
  /**
   * Whether the S3 client should use path-style addressing. Needed **only**
   * for LocalStack (`S3_FORCE_PATH_STYLE=true`, which does not support
   * virtual-hosted-style URLs); `false` (the default) in production.
   */
  getOptionalS3ForcePathStyle: (): boolean => {
    return (
      EnvironmentConfig.getOptionalEnvVariable("S3_FORCE_PATH_STYLE") === "true"
    );
  },
  /**
   * Canonical public base URL for S3-served assets (normally a CloudFront
   * domain or a custom domain fronting a private bucket via Origin Access
   * Control), read from `S3_PUBLIC_BASE_URL`. Optional: only required by
   * callers of {@link StorageFileHandle.publicUrl} under the S3 backend, and
   * only for genuinely public assets (avatars, public uploads). Private
   * objects use {@link StorageBackend.getSignedUrl} instead.
   *
   * Why a configured base URL and not `this.client.config.region`: in AWS SDK
   * v3 `client.config.region` is an async provider, not the region string, so
   * deriving a URL from it produces a malformed (`https://...s3.[object
   * Function]...`) value. A configured base URL keeps `publicUrl()`
   * synchronous, supports CloudFront/custom domains, and does not assume a
   * direct S3 endpoint is publicly reachable. Returns `undefined` when unset.
   */
  getOptionalS3PublicBaseUrl: (): string | undefined => {
    return EnvironmentConfig.getOptionalEnvVariable("S3_PUBLIC_BASE_URL");
  },
};

export default config;

import { EnvironmentConfig } from "@connectors/types";

export const SUPPORTED_REGIONS = ["europe-west1", "us-central1"] as const;
export type RegionType = (typeof SUPPORTED_REGIONS)[number];

export const connectorsConfig = {
  getUdayTmpSyncBucketName: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_TMP_SYNC_BUCKET_NAME");
  },
  getServiceAccount: (): string => {
    return EnvironmentConfig.getEnvVariable("SERVICE_ACCOUNT");
  },
  getWebhookRouterConfigBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("GCP_WEBHOOK_ROUTER_CONFIG_BUCKET");
  },
  getCurrentRegion: (): RegionType => {
    return EnvironmentConfig.getEnvVariable("REGION") as RegionType;
  },
};

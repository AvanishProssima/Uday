import { EnvironmentConfig } from "@app/types/shared/utils/config";

const config = {
  getGcsRelocationBucket: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_RELOCATION_BUCKET");
  },
  getGcsSourceProjectId: (): string => {
    return EnvironmentConfig.getEnvVariable("GCP_PROJECT_ID");
  },
};

export default config;

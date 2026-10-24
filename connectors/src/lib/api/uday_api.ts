import { apiConfig } from "@connectors/lib/api/config";
import logger from "@connectors/logger/logger";
import type { DataSourceConfig } from "@connectors/types";
import { UdayAPI } from "@uday-tt/client";

/**
 * Creates a UdayAPI instance for the given data source configuration,
 * targeting the front API URL.
 *
 * @param dataSourceConfig - The data source configuration
 * @returns A configured UdayAPI instance
 */
export function getUdayAPI(dataSourceConfig: DataSourceConfig): UdayAPI {
  return new UdayAPI(
    {
      url: apiConfig.getUdayFrontAPIUrl(),
    },
    {
      apiKey: dataSourceConfig.workspaceAPIKey,
      workspaceId: dataSourceConfig.workspaceId,
    },
    logger
  );
}

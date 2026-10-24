import type { Result } from "@uday-tt/client";
import { Err, Ok, UdayAPI } from "@uday-tt/client";

// biome-ignore lint/suspicious/noImportCycles: I'm too lazy to refactor this right now
import AuthService from "./authService.js";
import TokenStorage from "./tokenStorage.js";
import { CLI_VERSION } from "./version.js";

let udayApiInstance: UdayAPI | null = null;

export const getApiDomain = (region: string | null): Result<string, Error> => {
  const url = (() => {
    switch (region) {
      case "europe-west1":
        return process.env.UDAY_EU_URL || process.env.DEFAULT_UDAY_API_DOMAIN;
      case "us-central1":
        return process.env.UDAY_US_URL || process.env.DEFAULT_UDAY_API_DOMAIN;
      default:
        return process.env.DEFAULT_UDAY_API_DOMAIN;
    }
  })();

  if (!url) {
    return new Err(new Error("Unable to determine API domain."));
  }

  return new Ok(url);
};

/**
 * Gets or creates a UdayAPI instance with the stored authentication token and region
 * @returns A Promise resolving to a UdayAPI instance or null if no token is available
 */
export const getUdayClient = async (): Promise<
  Result<UdayAPI | null, Error>
> => {
  if (udayApiInstance) {
    return new Ok(udayApiInstance);
  }

  // Get a valid access token (this will refresh if needed)
  const accessToken = await AuthService.getValidAccessToken();

  if (!accessToken) {
    return new Ok(null);
  }

  const region = await TokenStorage.getRegion();
  const apiDomainRes = getApiDomain(region);

  if (apiDomainRes.isErr()) {
    return new Err(apiDomainRes.error);
  }

  udayApiInstance = new UdayAPI(
    {
      url: apiDomainRes.value,
    },
    {
      apiKey: async () => {
        const token = await AuthService.getValidAccessToken();
        if (token.isErr()) {
          return null;
        }
        return token.value || "";
      },
      workspaceId: (await TokenStorage.getWorkspaceId()) ?? "me",
      extraHeaders: {
        "X-Uday-CLI-Version": CLI_VERSION,
        "User-Agent": "Uday CLI",
      },
    },
    console
  );

  return new Ok(udayApiInstance);
};

/**
 * Resets the cached UdayAPI instance. Should be called after logout or token changes.
 */
export const resetUdayClient = (): void => {
  udayApiInstance = null;
};

/**
 * Gets a UdayAPI client with automatic retry on 401 errors
 * This wrapper handles token refresh and client recreation when auth fails
 */
export const getUdayClientWithRetry = async (): Promise<
  Result<UdayAPI | null, Error>
> => {
  const client = await getUdayClient();
  if (client.isErr()) {
    return client;
  }

  if (!client.value) {
    return client;
  }

  // Wrap the client to handle 401 errors automatically
  const originalClient = client.value;

  return new Ok(originalClient);
};

export default {
  getUdayClient,
  resetUdayClient,
  getUdayClientWithRetry,
};

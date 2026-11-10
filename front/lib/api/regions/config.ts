import type { RegionInfo, RegionType } from "@app/types/region";
import { isDevelopment } from "@app/types/shared/env";
import { EnvironmentConfig } from "@app/types/shared/utils/config";

export const REGION_TIMEZONES: Record<RegionType, string> = {
  "europe-west1": "Europe/Paris",
  "us-central1": "America/New_York",
  "ap-southeast-2": "Australia/Sydney",
};

export const config = {
  getCurrentRegion: (): RegionType => {
    return EnvironmentConfig.getEnvVariable("REGION") as RegionType;
  },
  getLookupApiSecret: (): string => {
    return EnvironmentConfig.getEnvVariable("REGION_RESOLVER_SECRET");
  },
  getRegionUrl(region: RegionType): string {
    if (
      isDevelopment() &&
      !EnvironmentConfig.getOptionalEnvVariable("UDAY_EU_URL")
    ) {
      return "http://localhost:3000";
    }

    // D6: this 2-way ternary buckets ap-southeast-2 into the UDAY_US_URL
    // branch (the legacy-stamp sibling of us-central1). Unreachable on the
    // AWS deployment — the isSameLogicalRegion guard keeps both stamps local
    // and UDAY_US_URL is unset — but a future second region needs its own
    // URL source here before anything may redirect to it.
    return region === "europe-west1"
      ? EnvironmentConfig.getEnvVariable("UDAY_EU_URL")
      : EnvironmentConfig.getEnvVariable("UDAY_US_URL");
  },
  // The AWS single-region deployment is by definition the main region (the
  // canonical-data region the GCP dual-region machinery syncs from). The
  // GCP values stay in the union for local dev and legacy data and are NOT
  // main for this deployment.
  isMainRegion(): boolean {
    return this.getCurrentRegion() === "ap-southeast-2";
  },
  // No second region exists on the AWS single-region deployment and the
  // cross-region URL getters it feeds (UDAY_EU_URL / UDAY_US_URL) are unset
  // there — only the GCP dual-region deployment (or dev with the URLs set)
  // can complete a call. ONE live AWS caller exists and throws: the
  // front-api email webhook's relay-failure log context
  // (front-api/routes/email/webhook.ts) — identical to the pre-D6
  // us-central1 behavior (same "europe-west1" branch; pre-existing
  // finding, not introduced by D6).
  getOtherRegionInfo(): RegionInfo {
    const currentRegion = this.getCurrentRegion();
    const otherRegion =
      currentRegion === "europe-west1" ? "us-central1" : "europe-west1";

    return {
      name: otherRegion,
      url: this.getRegionUrl(otherRegion),
    };
  },
  // The templates-sync-from-main-region mechanism is meaningful only in the
  // EU (non-main GCP) deployment. ap-southeast-2 returns false — byte-
  // identical to the us-central1 behavior this replaces — so the AWS flip
  // cannot accidentally enable sync against an unset UDAY_US_URL.
  getUdayRegionSyncEnabled(): boolean {
    return this.getCurrentRegion() === "europe-west1" || isDevelopment();
  },
  getUdayRegionSyncMasterUrl: (): string => {
    return EnvironmentConfig.getEnvVariable("UDAY_US_URL");
  },
};

// The AWS deployment ran with REGION=us-central1 from D2 (2026-08-21) until
// the D6 flip, so WorkOS user/org metadata, session data, and the 24h-TTL
// workspace-region cache carry the legacy stamp. Both values refer to THIS
// deployment: region-redirect decisions must treat them as the same logical
// region (a naive !== comparison 500s every existing user's login/auth-
// context for up to a cache TTL after the flip).
export function isSameLogicalRegion(a: RegionType, b: RegionType): boolean {
  if (a === b) {
    return true;
  }
  return (
    (a === "us-central1" && b === "ap-southeast-2") ||
    (a === "ap-southeast-2" && b === "us-central1")
  );
}

import {
  config,
  isSameLogicalRegion,
  REGION_TIMEZONES,
} from "@app/lib/api/regions/config";
import type { RegionType } from "@app/types/region";
import { isDevelopment } from "@app/types/shared/env";
import { EnvironmentConfig } from "@app/types/shared/utils/config";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The regions config reads env through EnvironmentConfig (which caches and
// throws) and branches on isDevelopment — mock both so each case controls
// the exact environment shape (the pull.test.ts mock pattern; vi.mock is
// hoisted above the imports, so the statically imported bindings are the
// mocked ones).
vi.mock("@app/types/shared/utils/config", () => ({
  EnvironmentConfig: {
    getEnvVariable: vi.fn(),
    getOptionalEnvVariable: vi.fn(),
  },
}));

vi.mock("@app/types/shared/env", () => ({
  isDevelopment: vi.fn(() => false),
}));

function setRegion(region: RegionType) {
  vi.mocked(EnvironmentConfig.getEnvVariable).mockImplementation((key) => {
    if (key === "REGION") {
      return region;
    }
    throw new Error(`unexpected env read: ${key}`);
  });
}

beforeEach(() => {
  vi.mocked(isDevelopment).mockReturnValue(false);
});

describe("config.isMainRegion (D6)", () => {
  // The AWS single-region deployment is the main region; the GCP values are
  // dev/legacy and not main for it.
  it("is true only in ap-southeast-2", () => {
    for (const region of [
      "ap-southeast-2",
      "us-central1",
      "europe-west1",
    ] as const) {
      setRegion(region);
      expect(config.isMainRegion(), region).toBe(region === "ap-southeast-2");
    }
  });
});

describe("config.getUdayRegionSyncEnabled (D6 sync trap)", () => {
  it("is false in ap-southeast-2 (the AWS flip must not enable sync)", () => {
    setRegion("ap-southeast-2");
    expect(config.getUdayRegionSyncEnabled()).toBe(false);
  });

  it("is false in us-central1 (byte-identical to the pre-D6 behavior)", () => {
    setRegion("us-central1");
    expect(config.getUdayRegionSyncEnabled()).toBe(false);
  });

  it("is true in europe-west1 (the EU deployment syncs from the main region)", () => {
    setRegion("europe-west1");
    expect(config.getUdayRegionSyncEnabled()).toBe(true);
  });

  it("is true in development regardless of region", () => {
    vi.mocked(isDevelopment).mockReturnValue(true);
    setRegion("us-central1");
    expect(config.getUdayRegionSyncEnabled()).toBe(true);
  });
});

describe("isSameLogicalRegion (D6 legacy-stamp alias)", () => {
  // The deployment ran as us-central1 from D2 until the D6 flip: WorkOS
  // metadata, session data, and the workspace-region cache carry the legacy
  // stamp. Redirect decisions must treat the pair as the same deployment.
  it("treats us-central1 and ap-southeast-2 as the same region, both orders", () => {
    expect(isSameLogicalRegion("us-central1", "ap-southeast-2")).toBe(true);
    expect(isSameLogicalRegion("ap-southeast-2", "us-central1")).toBe(true);
  });

  it("treats every region as the same as itself", () => {
    for (const region of [
      "ap-southeast-2",
      "us-central1",
      "europe-west1",
    ] as const) {
      expect(isSameLogicalRegion(region, region), region).toBe(true);
    }
  });

  it("treats europe-west1 as foreign to this deployment's values", () => {
    expect(isSameLogicalRegion("europe-west1", "ap-southeast-2")).toBe(false);
    expect(isSameLogicalRegion("ap-southeast-2", "europe-west1")).toBe(false);
    expect(isSameLogicalRegion("europe-west1", "us-central1")).toBe(false);
    expect(isSameLogicalRegion("us-central1", "europe-west1")).toBe(false);
  });
});

describe("REGION_TIMEZONES (D6)", () => {
  it("is total over the region union with the Sydney timezone for ap-southeast-2", () => {
    expect(Object.keys(REGION_TIMEZONES).sort()).toEqual([
      "ap-southeast-2",
      "europe-west1",
      "us-central1",
    ]);
    expect(REGION_TIMEZONES["ap-southeast-2"]).toBe("Australia/Sydney");
  });
});

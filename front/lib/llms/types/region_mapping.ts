import {
  EUROPE,
  GLOBAL,
  type Region,
} from "@app/lib/model_constructors/types/regions";
import type { RegionType } from "@app/types/region";

// ap-southeast-2 maps to GLOBAL exactly like us-central1: the AWS
// single-region deployment must sort endpoints byte-identically to the
// us-central1 era (the L4 incident class — a missing mapping entry makes
// preferredRegion undefined and silently no-ops the region ordering).
export const REGION_MAPPING: Record<RegionType, Region> = {
  "europe-west1": EUROPE,
  "us-central1": GLOBAL,
  "ap-southeast-2": GLOBAL,
};

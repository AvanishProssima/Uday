import type { RegionType } from "@app/types/region";

const QUEUE_VERSION = 1;

export const RELOCATION_QUEUES_PER_REGION: Record<RegionType, string> = {
  "europe-west1": `relocation-queue-eu-v${QUEUE_VERSION}`,
  "us-central1": `relocation-queue-us-v${QUEUE_VERSION}`,
  // Never used on the AWS deployment: relocation is the GCP dual-region
  // mechanism and requires a second region to relocate to. The queue name
  // exists only to satisfy the total record over the region union.
  "ap-southeast-2": `relocation-queue-apse2-v${QUEUE_VERSION}`,
};

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { InMemoryS3 } from "@connectors/lib/testing/in_memory_s3";
import { WebhookRouterConfigService } from "@connectors/lib/webhook_router_config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// D0 path coverage: the webhook-router config store writes/reads through
// STORAGE_BACKEND=s3 against real S3 semantics — including the optimistic-
// locking conflict path (If-Match vs a concurrently-moved ETag) driving the
// service's actual retry loop.

const BUCKET_ENV = "GCP_WEBHOOK_ROUTER_CONFIG_BUCKET";

describe("WebhookRouterConfigService on STORAGE_BACKEND=s3 (D0)", () => {
  let previousBucket: string | undefined;
  let previousBackend: string | undefined;
  let previousRegion: string | undefined;

  beforeEach(async () => {
    previousBucket = process.env[BUCKET_ENV];
    previousBackend = process.env.STORAGE_BACKEND;
    previousRegion = process.env.AWS_REGION;
    process.env[BUCKET_ENV] = "webhook-router-config-test";
    process.env.STORAGE_BACKEND = "s3";
    process.env.AWS_REGION = "ap-southeast-2";

    const mod = await import("@connectors/lib/file_storage");
    mod.setS3ClientFactoryForTests(() => fake);
  });

  afterEach(() => {
    for (const [key, value] of [
      [BUCKET_ENV, previousBucket],
      ["STORAGE_BACKEND", previousBackend],
      ["AWS_REGION", previousRegion],
    ] as const) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const fake = new InMemoryS3();

  it("readConfig on an empty bucket returns an empty config", async () => {
    const service = new WebhookRouterConfigService();
    const { config, generation } = await service.readConfig();
    expect(config).toEqual({});
    expect(generation).toBeNull();
  });

  it("syncEntry create -> getEntry round-trip through s3", async () => {
    const service = new WebhookRouterConfigService();

    await service.syncEntry(
      "slack",
      "T123",
      "secret-1",
      "europe-west1",
      [42, 43]
    );

    const entry = await service.getEntry("slack", "T123");
    expect(entry).toEqual({
      signingSecret: "secret-1",
      regions: { "europe-west1": [42, 43] },
    });

    // Stored as JSON with the observed generation available for the next
    // optimistic-lock write.
    const stored = fake
      .objects("webhook-router-config-test")
      .get("webhook-router-config.json");
    expect(stored?.contentType).toBe("application/json");
    expect(stored?.etag).toBeDefined();
  });

  it("a concurrent ETag move forces a 412 -> ConcurrentModificationError on writeConfig", async () => {
    const service = new WebhookRouterConfigService();

    await service.syncEntry("slack", "T1", "s", "europe-west1", [1]);
    const { generation } = await service.readConfig();
    expect(generation).not.toBeNull();

    // Concurrent writer moves the ETag.
    const { getConnectorsStorage } = await import(
      "@connectors/lib/file_storage"
    );
    await getConnectorsStorage()
      .file("webhook-router-config-test", "webhook-router-config.json")
      .save("{}", { contentType: "application/json" });

    await expect(
      service.writeConfig({ slack: {} }, generation)
    ).rejects.toThrow(/concurrent modification/i);
  });

  it("the optimistic-lock RETRY loop survives one conflict and converges (real executeWithRetry)", async () => {
    // Wrap the fake: on the FIRST If-Match PutObject the service issues,
    // rewrite its IfMatch to a stale value — a deterministic race where the
    // config moved between the service's read and its write. The next
    // attempt (fresh read -> fresh ETag) passes untouched.
    let ifMatchPuts = 0;
    const racingFake = new InMemoryS3();
    const underlying = racingFake.send.bind(racingFake);
    racingFake.send = async (command: unknown) => {
      if (
        command instanceof PutObjectCommand &&
        command.input.IfMatch !== undefined
      ) {
        ifMatchPuts += 1;
        if (ifMatchPuts === 1) {
          command.input.IfMatch = '"etag-stale"';
        }
      }
      return underlying(command);
    };

    const mod = await import("@connectors/lib/file_storage");
    mod.setS3ClientFactoryForTests(() => racingFake);

    const service = new WebhookRouterConfigService();
    // Create the config first (IfNoneMatch path), then update it — the
    // update writes carry If-Match, which is the racing path.
    await service.syncEntry("slack", "T9", "secret", "europe-west1", [7]);
    await service.syncEntry("slack", "T9", undefined, "europe-west1", [8, 9]);

    // First If-Match write lost the race (stale), the retry converged.
    expect(ifMatchPuts).toBe(2);
    const entry = await service.getEntry("slack", "T9");
    expect(entry?.regions["europe-west1"]).toEqual([8, 9]);
  });
});

import type { CacheableFunction, JsonSerializable } from "@app/lib/utils/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

const inMemoryCache = vi.hoisted(() => new Map<string, string>());
const deletedKeys = vi.hoisted(() => [] as string[]);

vi.mock("@app/lib/utils/cache", () => ({
  cacheWithRedis: vi
    .fn()
    .mockImplementation(
      <T, Args extends unknown[]>(
        fn: CacheableFunction<JsonSerializable<T>, Args>,
        resolver: (...args: Args) => string
      ) => {
        return async (...args: Args): Promise<JsonSerializable<T>> => {
          const key = `cacheWithRedis-${fn.name}-${resolver(...args)}`;
          const cached = inMemoryCache.get(key);
          if (cached) {
            return JSON.parse(cached) as JsonSerializable<T>;
          }
          const result = await fn(...args);
          inMemoryCache.set(key, JSON.stringify(result));
          return result;
        };
      }
    ),
  invalidateCacheWithRedis: vi
    .fn()
    .mockImplementation(
      <T, Args extends unknown[]>(
        fn: CacheableFunction<JsonSerializable<T>, Args>,
        resolver: (...args: Args) => string
      ) => {
        return (...args: Args): Promise<void> => {
          const key = `cacheWithRedis-${fn.name}-${resolver(...args)}`;
          inMemoryCache.delete(key);
          deletedKeys.push(key);
          return Promise.resolve();
        };
      }
    ),
  bestEffortInvalidateCacheWithRedis: vi
    .fn()
    .mockImplementation(
      <T, Args extends unknown[]>(
        fn: CacheableFunction<JsonSerializable<T>, Args>,
        resolver: (...args: Args) => string
      ) => {
        return (...args: Args): Promise<void> => {
          const key = `cacheWithRedis-${fn.name}-${resolver(...args)}`;
          inMemoryCache.delete(key);
          deletedKeys.push(key);
          return Promise.resolve();
        };
      }
    ),
  batchInvalidateCacheWithRedis: vi
    .fn()
    .mockImplementation(
      <T, Args extends unknown[]>(
        fn: CacheableFunction<JsonSerializable<T>, Args>,
        resolver: (...args: Args) => string
      ) => {
        return async (argsList: Args[]): Promise<void> => {
          for (const args of argsList) {
            const key = `cacheWithRedis-${fn.name}-${resolver(...args)}`;
            inMemoryCache.delete(key);
            deletedKeys.push(key);
          }
        };
      }
    ),
  invalidateCacheAfterCommit: vi
    .fn()
    .mockImplementation(
      (_transaction: unknown, invalidateFn: () => Promise<void>): void => {
        void invalidateFn();
      }
    ),
}));

import { SubscriptionModel } from "@app/lib/models/plan";
import { upsertFreePlans } from "@app/lib/plans/free_plans";
import {
  FREE_TRIAL_PHONE_PLAN_CODE,
  FREE_UPGRADED_PLAN_CODE,
  PRO_PLAN_120_CODE,
} from "@app/lib/plans/plan_codes";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { SUBSCRIPTION_CACHE_KEY_VERSION } from "@app/types/shared/cache_resource_registry";
import type { WorkspaceType } from "@app/types/user";

const DAY_MS = 24 * 60 * 60 * 1000;

function getCacheKeyForWorkspace(workspaceModelId: number): string {
  return `cacheWithRedis-_fetchActiveByWorkspaceModelIdUncached-subscription:active:workspaceId:${workspaceModelId}:v${SUBSCRIPTION_CACHE_KEY_VERSION}`;
}

describe("SubscriptionResource", () => {
  let workspace: WorkspaceType;

  beforeEach(async () => {
    workspace = await WorkspaceFactory.basic();
    inMemoryCache.clear();
    deletedKeys.length = 0;
  });

  describe("caching behavior", () => {
    describe("fetchActiveByWorkspaceModelId", () => {
      it("caches the subscription on first call", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        expect(inMemoryCache.has(cacheKey)).toBe(false);
        await SubscriptionResource.fetchActiveByWorkspaceModelId(
          workspaceModelId
        );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
      });

      it("serves from cache on second call", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        await SubscriptionResource.fetchActiveByWorkspaceModelId(
          workspaceModelId
        );
        expect(inMemoryCache.has(cacheKey)).toBe(true);

        await SubscriptionResource.fetchActiveByWorkspaceModelId(
          workspaceModelId
        );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
      });
    });

    describe("makeNew", () => {
      it("invalidates cache when subscription is created", async () => {
        const newWorkspace = await WorkspaceFactory.basic();
        const newWorkspaceModelId = newWorkspace.id;
        const cacheKey = getCacheKeyForWorkspace(newWorkspaceModelId);

        expect(deletedKeys).toContain(cacheKey);
      });
    });

    describe("markAsEnded", () => {
      it("invalidates cache when subscription is ended", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.markAsEnded("ended");

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });
    });

    describe("clearPaymentFailingStatus", () => {
      it("invalidates cache when payment status is cleared", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.clearPaymentFailingStatus();

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });
    });

    describe("setPaymentFailingStatus", () => {
      it("invalidates cache when payment status is set", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.setPaymentFailingStatus({
          paymentFailingSince: new Date(),
        });

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });
    });

    describe("markAsCanceled", () => {
      it("invalidates cache when subscription is canceled", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.markAsCanceled({ endDate: new Date() });

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });

      it("invalidates cache when subscription cancellation is reverted", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        await subscription?.markAsCanceled({ endDate: new Date() });

        await SubscriptionResource.fetchActiveByWorkspaceModelId(
          workspaceModelId
        );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.markAsCanceled({ endDate: null });

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });
    });

    describe("markAsActive", () => {
      it("invalidates cache when subscription is marked active", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.markAsActive({ trialing: false });

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });

      it("invalidates cache when subscription is marked as trialing", async () => {
        const workspaceModelId = workspace.id;
        const cacheKey = getCacheKeyForWorkspace(workspaceModelId);

        const subscription =
          await SubscriptionResource.fetchActiveByWorkspaceModelId(
            workspaceModelId
          );
        expect(inMemoryCache.has(cacheKey)).toBe(true);
        deletedKeys.length = 0;

        await subscription?.markAsActive({ trialing: true });

        expect(deletedKeys).toContain(cacheKey);
        expect(inMemoryCache.has(cacheKey)).toBe(false);
      });
    });
  });

  describe("lapse partition (non-destructive for upgraded grants)", () => {
    beforeEach(async () => {
      // Free plans are seeded on demand in the test DB (the WorkspaceFactory
      // precedent); the lapse tests need both the downgrade target and the
      // phone-trial plan as rows.
      await upsertFreePlans(FREE_TRIAL_PHONE_PLAN_CODE);
      await upsertFreePlans(FREE_UPGRADED_PLAN_CODE);
    });

    async function grantLapsedPlan(
      ws: WorkspaceType,
      planCode: string,
      durationDays: number
    ) {
      await SubscriptionResource.internalGrantOrExtendBackendPlan({
        workspaceId: ws.sId,
        planCode,
        durationDays,
      });
      // Force the grant into the past so the sweep sees it as lapsed.
      await SubscriptionModel.update(
        { endDate: new Date(Date.now() - DAY_MS) },
        { where: { workspaceId: ws.id, status: "active" } }
      );
    }

    it("excludes lapsed upgraded backend grants from the free-ended (scrub) sweep", async () => {
      await grantLapsedPlan(workspace, PRO_PLAN_120_CODE, 1);

      const { workspaces } =
        await SubscriptionResource.internalFetchWorkspacesWithFreeEndedSubscriptions();

      expect(workspaces.find((w) => w.sId === workspace.sId)).toBeUndefined();
    });

    it("returns lapsed upgraded grants for the non-destructive downgrade", async () => {
      await grantLapsedPlan(workspace, PRO_PLAN_120_CODE, 1);

      const { workspaces } =
        await SubscriptionResource.internalFetchWorkspacesWithUpgradedEndedSubscriptions();

      expect(workspaces.find((w) => w.sId === workspace.sId)).toBeDefined();
    });

    it("still routes lapsed free plans to the free-ended (scrub) sweep", async () => {
      await SubscriptionResource.internalSubscribeWorkspaceToFreePlan({
        workspaceId: workspace.sId,
        planCode: FREE_TRIAL_PHONE_PLAN_CODE,
        endDate: new Date(Date.now() - DAY_MS),
      });

      const freeEnded =
        await SubscriptionResource.internalFetchWorkspacesWithFreeEndedSubscriptions();
      const upgradedEnded =
        await SubscriptionResource.internalFetchWorkspacesWithUpgradedEndedSubscriptions();

      expect(
        freeEnded.workspaces.find((w) => w.sId === workspace.sId)
      ).toBeDefined();
      expect(
        upgradedEnded.workspaces.find((w) => w.sId === workspace.sId)
      ).toBeUndefined();
    });
  });
});

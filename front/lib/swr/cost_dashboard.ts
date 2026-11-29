import { useSendNotification } from "@app/hooks/useNotification";
import type {
  CostManualEntryView,
  DeleteCostManualEntryResponseBody,
  GetCostDashboardResponseBody,
  PostCostCollectResponseBody,
  PutCostManualEntryRequestBody,
  PutCostManualEntryResponseBody,
} from "@app/lib/api/costs/types";
import { clientFetch } from "@app/lib/egress/client";
import {
  getErrorFromResponse,
  useFetcher,
  useSWRWithDefaults,
} from "@app/lib/swr/swr";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { useCallback } from "react";
import type { Fetcher } from "swr";

/**
 * Data access of the Cost & Architecture dashboard (spec #505). One request
 * returns everything the four tabs show, so they always agree with each other.
 */

export const COST_DASHBOARD_PERIODS = [30, 60, 90] as const;

export type CostDashboardPeriodDays = (typeof COST_DASHBOARD_PERIODS)[number];

/** While a collection is running, re-read until its outcome lands. */
const RUNNING_POLL_INTERVAL_MS = 5_000;

export function costDashboardUrl(workspaceId: string, days: number): string {
  return `/api/w/${workspaceId}/cost?days=${days}`;
}

function pokeCostDashboardUrl(days: number): string {
  return `/api/poke/cost?days=${days}`;
}

function costCollectUrl(workspaceId: string): string {
  return `/api/w/${workspaceId}/cost/collect`;
}

function pokeCostCollectUrl(): string {
  return `/api/poke/cost/collect`;
}

function costManualEntriesUrl(workspaceId: string): string {
  return `/api/w/${workspaceId}/cost/manual-entries`;
}

function pokeCostManualEntriesUrl(): string {
  return `/api/poke/cost/manual-entries`;
}

export function useCostDashboard({
  workspaceId,
  days,
  disabled,
}: {
  workspaceId: string;
  days: CostDashboardPeriodDays;
  disabled?: boolean;
}) {
  const { fetcher } = useFetcher();
  const fetcherFn: Fetcher<GetCostDashboardResponseBody> = fetcher;
  const { data, error, isValidating, mutate } = useSWRWithDefaults(
    disabled ? null : costDashboardUrl(workspaceId, days),
    fetcherFn,
    {
      refreshInterval: (dashboard: GetCostDashboardResponseBody | undefined) =>
        dashboard?.collector.latestRun?.status === "running"
          ? RUNNING_POLL_INTERVAL_MS
          : 0,
    }
  );

  return {
    dashboard: data ?? null,
    mutateDashboard: mutate,
    isDashboardLoading: !error && !data && !disabled,
    isDashboardError: error,
    isDashboardValidating: isValidating,
  };
}

export function useRunCostCollector({ workspaceId }: { workspaceId: string }) {
  const sendNotification = useSendNotification();

  const doRunCostCollector = useCallback(async (): Promise<boolean> => {
    try {
      const res = await clientFetch(costCollectUrl(workspaceId), {
        method: "POST",
      });

      if (res.status === 409) {
        sendNotification({
          type: "info",
          title: "Collection already running",
          description: "A data collection is already in progress.",
        });
        return false;
      }

      if (!res.ok) {
        const errorData = await getErrorFromResponse(res);
        sendNotification({
          type: "error",
          title: "Failed to start data collection",
          description: errorData.message,
        });
        return false;
      }

      const body: PostCostCollectResponseBody = await res.json();
      sendNotification({
        type: "success",
        title: "Data collection started",
        description: body.started
          ? "The dashboard will refresh when the collection finishes."
          : undefined,
      });
      return true;
    } catch (e) {
      sendNotification({
        type: "error",
        title: "Failed to start data collection",
        description: normalizeError(e).message,
      });
      return false;
    }
  }, [workspaceId, sendNotification]);

  return { doRunCostCollector };
}

export function useSaveCostManualEntry({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const sendNotification = useSendNotification();

  const doSaveCostManualEntry = useCallback(
    async (
      entry: PutCostManualEntryRequestBody
    ): Promise<CostManualEntryView | null> => {
      try {
        const res = await clientFetch(costManualEntriesUrl(workspaceId), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        });

        if (!res.ok) {
          const errorData = await getErrorFromResponse(res);
          sendNotification({
            type: "error",
            title: "Failed to save the monthly amount",
            description: errorData.message,
          });
          return null;
        }

        const body: PutCostManualEntryResponseBody = await res.json();
        sendNotification({
          type: "success",
          title: "Monthly amount saved",
        });
        return body.entry;
      } catch (e) {
        sendNotification({
          type: "error",
          title: "Failed to save the monthly amount",
          description: normalizeError(e).message,
        });
        return null;
      }
    },
    [workspaceId, sendNotification]
  );

  return { doSaveCostManualEntry };
}

export function useDeleteCostManualEntry({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const sendNotification = useSendNotification();

  const doDeleteCostManualEntry = useCallback(
    async ({
      platform,
      month,
    }: {
      platform: string;
      month: string;
    }): Promise<boolean> => {
      try {
        const query = new URLSearchParams({ platform, month });
        const res = await clientFetch(
          `${costManualEntriesUrl(workspaceId)}?${query.toString()}`,
          { method: "DELETE" }
        );

        if (!res.ok) {
          const errorData = await getErrorFromResponse(res);
          sendNotification({
            type: "error",
            title: "Failed to remove the monthly amount",
            description: errorData.message,
          });
          return false;
        }

        const body: DeleteCostManualEntryResponseBody = await res.json();
        sendNotification({
          type: "success",
          title: "Monthly amount removed",
        });
        return body.deleted;
      } catch (e) {
        sendNotification({
          type: "error",
          title: "Failed to remove the monthly amount",
          description: normalizeError(e).message,
        });
        return false;
      }
    },
    [workspaceId, sendNotification]
  );

  return { doDeleteCostManualEntry };
}

/**
 * Poke (super-user, workspace-independent) variants of the hooks above: same
 * payload, `/api/poke/cost` surface. The page consuming them has no workspace
 * context, so mutations refresh the poke dashboard key explicitly.
 */
export function usePokeCostDashboard({
  days,
  disabled,
}: {
  days: CostDashboardPeriodDays;
  disabled?: boolean;
}) {
  const { fetcher } = useFetcher();
  const fetcherFn: Fetcher<GetCostDashboardResponseBody> = fetcher;
  const { data, error, isValidating, mutate } = useSWRWithDefaults(
    disabled ? null : pokeCostDashboardUrl(days),
    fetcherFn,
    {
      refreshInterval: (dashboard: GetCostDashboardResponseBody | undefined) =>
        dashboard?.collector.latestRun?.status === "running"
          ? RUNNING_POLL_INTERVAL_MS
          : 0,
    }
  );

  return {
    dashboard: data ?? null,
    mutateDashboard: mutate,
    isDashboardLoading: !error && !data && !disabled,
    isDashboardError: error,
    isDashboardValidating: isValidating,
  };
}

export function useRunPokeCostCollector() {
  const sendNotification = useSendNotification();

  const doRunCostCollector = useCallback(async (): Promise<boolean> => {
    try {
      const res = await clientFetch(pokeCostCollectUrl(), { method: "POST" });

      if (res.status === 409) {
        sendNotification({
          type: "info",
          title: "Collection already running",
          description: "A data collection is already in progress.",
        });
        return false;
      }

      if (!res.ok) {
        const errorData = await getErrorFromResponse(res);
        sendNotification({
          type: "error",
          title: "Failed to start data collection",
          description: errorData.message,
        });
        return false;
      }

      sendNotification({
        type: "success",
        title: "Data collection started",
        description: "The dashboard will refresh when the collection finishes.",
      });
      return true;
    } catch (e) {
      sendNotification({
        type: "error",
        title: "Failed to start data collection",
        description: normalizeError(e).message,
      });
      return false;
    }
  }, [sendNotification]);

  return { doRunCostCollector };
}

export function useSavePokeCostManualEntry() {
  const sendNotification = useSendNotification();

  const doSaveCostManualEntry = useCallback(
    async (
      entry: PutCostManualEntryRequestBody
    ): Promise<CostManualEntryView | null> => {
      try {
        const res = await clientFetch(pokeCostManualEntriesUrl(), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        });

        if (!res.ok) {
          const errorData = await getErrorFromResponse(res);
          sendNotification({
            type: "error",
            title: "Failed to save the monthly amount",
            description: errorData.message,
          });
          return null;
        }

        const body: PutCostManualEntryResponseBody = await res.json();
        sendNotification({ type: "success", title: "Monthly amount saved" });
        return body.entry;
      } catch (e) {
        sendNotification({
          type: "error",
          title: "Failed to save the monthly amount",
          description: normalizeError(e).message,
        });
        return null;
      }
    },
    [sendNotification]
  );

  return { doSaveCostManualEntry };
}

export function useDeletePokeCostManualEntry() {
  const sendNotification = useSendNotification();

  const doDeleteCostManualEntry = useCallback(
    async ({
      platform,
      month,
    }: {
      platform: string;
      month: string;
    }): Promise<boolean> => {
      try {
        const query = new URLSearchParams({ platform, month });
        const res = await clientFetch(
          `${pokeCostManualEntriesUrl()}?${query.toString()}`,
          { method: "DELETE" }
        );

        if (!res.ok) {
          const errorData = await getErrorFromResponse(res);
          sendNotification({
            type: "error",
            title: "Failed to remove the monthly amount",
            description: errorData.message,
          });
          return false;
        }

        sendNotification({ type: "success", title: "Monthly amount removed" });
        return true;
      } catch (e) {
        sendNotification({
          type: "error",
          title: "Failed to remove the monthly amount",
          description: normalizeError(e).message,
        });
        return false;
      }
    },
    [sendNotification]
  );

  return { doDeleteCostManualEntry };
}

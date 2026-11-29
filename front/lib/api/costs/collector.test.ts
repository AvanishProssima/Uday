import type { CostAwsClients, EcsReader } from "@app/lib/api/costs/aws_clients";
import {
  type CostCollectorDependencies,
  collectCosts,
} from "@app/lib/api/costs/collector";
import { addDays } from "@app/lib/api/costs/time";
import { CostResource } from "@app/lib/resources/cost_resource";
import { alarm, recordTypeFact } from "@app/tests/utils/cost_fixtures";
import type {
  DescribeBudgetsCommand,
  DescribeBudgetsCommandOutput,
} from "@aws-sdk/client-budgets";
import type {
  DescribeAlarmsCommand,
  DescribeAlarmsCommandOutput,
} from "@aws-sdk/client-cloudwatch";
import type { GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";
import {
  DescribeServicesCommand,
  DescribeTaskDefinitionCommand,
  ListClustersCommand,
  ListServicesCommand,
} from "@aws-sdk/client-ecs";
import type { GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { describe, expect, it, vi } from "vitest";

/**
 * The collector against a real database with fake AWS and third-party
 * responses: what each source returns must land as stored rows, a run must be
 * safe to repeat, and one failing source must never take the others down.
 */

const UDAY = "372303522230";
const OTHER = "266735844563";
const TASK_DEFINITION = `arn:aws:ecs:ap-southeast-2:${UDAY}:task-definition/front-api:33`;
const CLUSTER = `arn:aws:ecs:ap-southeast-2:${UDAY}:cluster/prossima-prod-ecs`;

const FIRST_RUN = new Date("2026-11-28T10:00:00.000Z");
const NEXT_RUN = new Date("2026-11-29T10:00:00.000Z");

const ACCOUNTS = [
  { Value: OTHER, Attributes: { description: "Ashish Pratap Singh" } },
  { Value: UDAY, Attributes: { description: "Prossima-org-management" } },
];

type CostExplorerPage = Awaited<
  ReturnType<CostAwsClients["costExplorer"]["send"]>
>;

type Group = { keys: string[]; amount: string };

/** One Cost Explorer page for the last full day of the requested window. */
function costExplorerPage({
  day,
  groups,
  withAccounts = false,
}: {
  day: string;
  groups: Group[];
  withAccounts?: boolean;
}): CostExplorerPage {
  return {
    $metadata: {},
    DimensionValueAttributes: withAccounts ? ACCOUNTS : [],
    ResultsByTime: [
      {
        TimePeriod: { Start: day, End: addDays(day, 1) },
        Total: {},
        Estimated: true,
        Groups: groups.map((group) => ({
          Keys: group.keys,
          Metrics: {
            UnblendedCost: { Amount: group.amount, Unit: "USD" },
            UsageQuantity: { Amount: "1", Unit: "Hrs" },
          },
        })),
      },
    ],
  };
}

type AwsBehaviour = {
  /** Uday's usage in USD for the day read (credits mirror it). */
  udayUsageUsd?: string;
  identityFails?: boolean;
  costExplorerFails?: boolean;
  inventoryFails?: boolean;
  alarmsFails?: boolean;
};

const ACCESS_DENIED_MESSAGE = "not authorized to perform this action";

/** AWS clients that answer like the live APIs, with switchable failures. */
function fakeAws({
  udayUsageUsd = "30",
  identityFails = false,
  costExplorerFails = false,
  inventoryFails = false,
  alarmsFails = false,
}: AwsBehaviour = {}) {
  const accessDenied = async (): Promise<never> => {
    throw new Error(ACCESS_DENIED_MESSAGE);
  };

  const costExplorerSend = vi.fn(
    async (command: GetCostAndUsageCommand): Promise<CostExplorerPage> => {
      if (costExplorerFails) {
        return accessDenied();
      }
      const endDay = command.input.TimePeriod?.End ?? "";
      const day = addDays(endDay, -1);
      const keys = (command.input.GroupBy ?? []).map((group) => group.Key);

      if (keys.includes("RECORD_TYPE")) {
        return costExplorerPage({
          day,
          withAccounts: true,
          groups: [
            { keys: [UDAY, "Usage"], amount: udayUsageUsd },
            { keys: [UDAY, "Credit"], amount: `-${udayUsageUsd}` },
            { keys: [OTHER, "Usage"], amount: "12" },
            { keys: [OTHER, "Credit"], amount: "-12" },
          ],
        });
      }
      const isUday =
        command.input.Filter?.And?.[0]?.Dimensions?.Values?.[0] === UDAY;
      return costExplorerPage({
        day,
        groups: isUday
          ? [
              {
                keys: [
                  "Amazon Elastic Container Service",
                  "APS2-Fargate-vCPU-Hours:perCPU",
                ],
                amount: udayUsageUsd,
              },
            ]
          : [
              {
                keys: [
                  "Amazon Relational Database Service",
                  "APS2-InstanceUsage:db.m7g.large",
                ],
                amount: "12",
              },
            ],
      });
    }
  );

  const ecsSend = vi.fn(async (command: unknown) => {
    if (inventoryFails) {
      return accessDenied();
    }
    if (command instanceof ListClustersCommand) {
      return { clusterArns: [CLUSTER] };
    }
    if (command instanceof ListServicesCommand) {
      return {
        serviceArns: [
          `arn:aws:ecs:ap-southeast-2:${UDAY}:service/prossima-prod-ecs/prossima-prod-front-api`,
        ],
      };
    }
    if (command instanceof DescribeServicesCommand) {
      return {
        services: [
          {
            serviceName: "prossima-prod-front-api",
            status: "ACTIVE",
            desiredCount: 1,
            runningCount: 1,
            pendingCount: 0,
            clusterArn: CLUSTER,
            taskDefinition: TASK_DEFINITION,
          },
        ],
      };
    }
    if (command instanceof DescribeTaskDefinitionCommand) {
      return {
        taskDefinition: {
          taskDefinitionArn: TASK_DEFINITION,
          family: "front-api",
          revision: 33,
          cpu: "1024",
          memory: "2048",
          containerDefinitions: [],
        },
      };
    }
    throw new Error(`unexpected ECS command: ${String(command)}`);
  });

  // The ECS fake answers four different commands from one function, which the
  // client's overloaded `send` type cannot express.
  const ecs = { send: ecsSend } as unknown as EcsReader;
  const aws: CostAwsClients = {
    accountIdentity: {
      send: identityFails
        ? accessDenied
        : vi.fn(async (_command: GetCallerIdentityCommand) => ({
            $metadata: {},
            Account: UDAY,
          })),
    },
    costExplorer: { send: costExplorerSend },
    ecs,
    alarms: {
      send: alarmsFails
        ? accessDenied
        : vi.fn(
            async (
              _command: DescribeAlarmsCommand
            ): Promise<DescribeAlarmsCommandOutput> => ({
              $metadata: {},
              MetricAlarms: [
                {
                  AlarmName: "prossima-prod-front-api-no-running-task",
                  StateValue: "OK",
                },
              ],
            })
          ),
    },
    budgets: {
      send: vi.fn(
        async (
          _command: DescribeBudgetsCommand
        ): Promise<DescribeBudgetsCommandOutput> => ({
          $metadata: {},
          Budgets: [
            {
              BudgetName: "prossima-prod-gross-monthly-cost",
              BudgetLimit: { Amount: "1200", Unit: "USD" },
              CalculatedSpend: {
                ActualSpend: { Amount: "1100", Unit: "USD" },
              },
              TimeUnit: "MONTHLY",
              BudgetType: "COST",
            },
          ],
        })
      ),
    },
  };
  return { aws, costExplorerSend };
}

type PlatformBehaviour = {
  firecrawlFails?: boolean;
  e2bFails?: boolean;
};

/** Third-party platforms: Firecrawl answers over HTTP, E2B lists sandboxes,
 * Browserless and WorkOS have no key. */
function fakePlatforms({
  firecrawlFails = false,
  e2bFails = false,
}: PlatformBehaviour = {}) {
  const fetchFn = vi.fn(async (url: string) => {
    if (url.includes("firecrawl.dev")) {
      return firecrawlFails
        ? new Response("", { status: 500 })
        : new Response(
            JSON.stringify({
              success: true,
              data: {
                remainingCredits: 4000,
                planCredits: 5000,
                billingPeriodStart: null,
                billingPeriodEnd: null,
              },
            }),
            { status: 200 }
          );
    }
    throw new Error(`unexpected request to ${url}`);
  });
  const listE2bSandboxStates = vi.fn(async () => {
    if (e2bFails) {
      throw new Error("E2B is down");
    }
    return ["running", "paused"];
  });
  return { fetchFn, listE2bSandboxStates };
}

function fakeDependencies(
  awsBehaviour: AwsBehaviour = {},
  platformBehaviour: PlatformBehaviour = {}
) {
  const { aws, costExplorerSend } = fakeAws(awsBehaviour);
  const { fetchFn, listE2bSandboxStates } = fakePlatforms(platformBehaviour);
  const dependencies: CostCollectorDependencies = {
    aws,
    fetchFn,
    firecrawlApiKey: "firecrawl-test-key",
    browserlessApiKey: null,
    listE2bSandboxStates,
    listWorkOSUsers: null,
    workosMauLimit: null,
  };
  return { dependencies, costExplorerSend };
}

function runCollection(
  awsBehaviour: AwsBehaviour = {},
  platformBehaviour: PlatformBehaviour = {},
  now = FIRST_RUN
) {
  return collectCosts({
    trigger: "schedule",
    dependencies: fakeDependencies(awsBehaviour, platformBehaviour)
      .dependencies,
    now,
  });
}

/** The split row of `account` for one record type, on the last day read. */
async function splitAmountMicroUsd(
  linkedAccount: string,
  recordType: string
): Promise<number | undefined> {
  const facts = await CostResource.getAwsFactsSince("2026-09-01");
  return facts.find(
    (fact) =>
      fact.linkedAccount === linkedAccount &&
      fact.recordType === recordType &&
      fact.service === ""
  )?.amountMicroUsd;
}

async function platformPayload(
  platformId: string
): Promise<Record<string, unknown> | undefined> {
  return (await CostResource.getSnapshots()).find(
    (row) => row.kind === "platform" && row.key === platformId
  )?.payload;
}

describe("collectCosts", () => {
  it("stores what every source returned", async () => {
    const outcome = await runCollection();

    expect(outcome.status).toBe("success");
    expect(outcome.sources.map((source) => [source.id, source.status])).toEqual(
      [
        ["account_identity", "success"],
        ["cost_explorer", "success"],
        ["ecs_inventory", "success"],
        ["alarms", "success"],
        ["budget", "success"],
        ["firecrawl", "success"],
        ["browserless", "not_configured"],
        ["e2b", "success"],
        ["workos", "not_configured"],
      ]
    );

    // Per day: two accounts x (usage + credit) split rows, one detail row each.
    expect(await CostResource.getAwsFactsSince("2026-09-01")).toHaveLength(6);
    expect(await splitAmountMicroUsd(UDAY, "Usage")).toBe(30_000_000);
    expect(await splitAmountMicroUsd(UDAY, "Credit")).toBe(-30_000_000);
    expect(await splitAmountMicroUsd(OTHER, "Usage")).toBe(12_000_000);
    expect(
      (await CostResource.getAwsFactsSince("2026-09-01")).find(
        (fact) => fact.linkedAccount === OTHER && fact.service !== ""
      )
    ).toMatchObject({
      service: "Amazon Relational Database Service",
      usageType: "APS2-InstanceUsage:db.m7g.large",
      amountMicroUsd: 12_000_000,
    });

    const snapshots = await CostResource.getSnapshots();
    expect(snapshots.filter((row) => row.kind === "account")).toEqual([
      {
        day: "2026-11-28",
        kind: "account",
        key: OTHER,
        payload: {
          description: "Ashish Pratap Singh",
          isCurrentAccount: false,
        },
      },
      {
        day: "2026-11-28",
        kind: "account",
        key: UDAY,
        payload: {
          description: "Prossima-org-management",
          isCurrentAccount: true,
        },
      },
    ]);
    expect(
      snapshots
        .filter((row) => row.kind === "ecs_service")
        .map((row) => row.key)
    ).toEqual(["prossima-prod-front-api"]);
    expect(
      snapshots.find((row) => row.kind === "task_definition")?.payload
    ).toMatchObject({ cpuUnits: 1024, memoryMb: 2048, revision: 33 });
    expect(
      snapshots.filter((row) => row.kind === "alarm").map((row) => row.key)
    ).toEqual(["prossima-prod-front-api-no-running-task"]);
    expect(
      snapshots.find((row) => row.kind === "budget")?.payload
    ).toMatchObject({
      limitMicroUsd: 1_200_000_000,
      actualMicroUsd: 1_100_000_000,
    });
    expect(
      snapshots
        .filter((row) => row.kind === "platform")
        .map((row) => [row.key, row.payload.status, row.payload.lastSuccessDay])
    ).toEqual([
      ["browserless", "not_connected", null],
      ["e2b", "usage_only", "2026-11-28"],
      ["firecrawl", "quota_only", "2026-11-28"],
      ["workos", "not_connected", null],
    ]);
    expect(await platformPayload("firecrawl")).toMatchObject({
      quota: { used: 1000, limit: 5000, unit: "credits" },
    });
    expect(await platformPayload("e2b")).toMatchObject({
      details: { runningSandboxes: 1, pausedSandboxes: 1 },
    });

    expect(await CostResource.getLatestCollectionRun()).toMatchObject({
      status: "success",
      trigger: "schedule",
      finishedAt: expect.any(Date),
    });
  });

  it("is safe to repeat: re-collecting a day corrects it instead of duplicating it", async () => {
    await runCollection({ udayUsageUsd: "30" });
    const rowsAfterFirst = await CostResource.getAwsFactsSince("2026-09-01");

    // The same day read again, now with a corrected amount.
    await runCollection({ udayUsageUsd: "45" });
    const rowsAfterRepeat = await CostResource.getAwsFactsSince("2026-09-01");

    expect(rowsAfterRepeat).toHaveLength(rowsAfterFirst.length);
    expect(await splitAmountMicroUsd(UDAY, "Usage")).toBe(45_000_000);
    expect(await splitAmountMicroUsd(UDAY, "Credit")).toBe(-45_000_000);
  });

  it("backfills on the first run and refreshes only the last days after it", async () => {
    const first = fakeDependencies();
    await collectCosts({
      trigger: "schedule",
      dependencies: first.dependencies,
      now: FIRST_RUN,
    });
    const second = fakeDependencies();
    await collectCosts({
      trigger: "schedule",
      dependencies: second.dependencies,
      now: NEXT_RUN,
    });

    const windowOf = (call: { input: GetCostAndUsageCommand["input"] }) =>
      call.input.TimePeriod;

    // No facts yet: the first run reads 62 days.
    expect(windowOf(first.costExplorerSend.mock.calls[0]?.[0])).toEqual({
      Start: "2026-09-27",
      End: "2026-11-28",
    });
    // Facts end on 2026-11-27, and the run on the 29th re-reads three days.
    expect(windowOf(second.costExplorerSend.mock.calls[0]?.[0])).toEqual({
      Start: "2026-11-26",
      End: "2026-11-29",
    });

    // The second run added one day: six more rows.
    expect(await CostResource.getAwsFactsSince("2026-09-01")).toHaveLength(12);
  });

  it("records a failing source and keeps everything the other sources found", async () => {
    const outcome = await runCollection(
      { inventoryFails: true, alarmsFails: true },
      { firecrawlFails: true, e2bFails: true }
    );

    expect(outcome.status).toBe("partial");
    const byId = Object.fromEntries(
      outcome.sources.map((source) => [source.id, source])
    );
    // An access failure is named as such, since the IAM policy ships separately.
    expect(byId.ecs_inventory).toMatchObject({
      status: "error",
      error: `Error: ${ACCESS_DENIED_MESSAGE} (missing IAM permission or credentials)`,
    });
    expect(byId.firecrawl).toMatchObject({
      status: "error",
      error: "Firecrawl returned HTTP 500",
    });
    expect(byId.e2b).toMatchObject({
      status: "error",
      error: "E2B sandbox listing failed (Error)",
    });

    // The healthy sources still landed.
    expect(await CostResource.getAwsFactsSince("2026-09-01")).toHaveLength(6);
    const snapshots = await CostResource.getSnapshots();
    expect(snapshots.some((row) => row.kind === "budget")).toBe(true);
    expect(snapshots.filter((row) => row.kind === "ecs_service")).toEqual([]);
    expect(snapshots.filter((row) => row.kind === "alarm")).toEqual([]);
    expect(await platformPayload("firecrawl")).toMatchObject({
      status: "error",
      error: "Firecrawl returned HTTP 500",
    });
    expect(await CostResource.getLatestCollectionRun()).toMatchObject({
      status: "partial",
    });
  });

  it("is failed when every source it tried failed", async () => {
    const outcome = await runCollection(
      {
        identityFails: true,
        costExplorerFails: true,
        inventoryFails: true,
        alarmsFails: true,
      },
      { firecrawlFails: true, e2bFails: true }
    );

    expect(outcome.status).toBe("failed");
    expect(
      outcome.sources
        .filter((source) => source.status !== "error")
        .map((source) => [source.id, source.status])
    ).toEqual([
      // The budget is skipped behind the identity, and platforms without a
      // key are not failures.
      ["browserless", "not_configured"],
      ["workos", "not_configured"],
    ]);
    expect(await CostResource.getLatestCollectionRun()).toMatchObject({
      status: "failed",
    });
  });

  it("skips the budget when the account identity could not be read", async () => {
    const outcome = await runCollection({ identityFails: true });

    expect(outcome.status).toBe("partial");
    expect(
      outcome.sources.find((source) => source.id === "budget")
    ).toMatchObject({
      status: "error",
      error: "Skipped: the account identity could not be read on this run",
    });
  });

  it("keeps a platform's last good reading across a failed one", async () => {
    await runCollection();
    await runCollection({}, { firecrawlFails: true }, NEXT_RUN);

    expect(await platformPayload("firecrawl")).toMatchObject({
      status: "error",
      // The day of the last successful read, not of the failed one.
      lastSuccessDay: "2026-11-28",
    });
  });

  it("keeps the Uday-account marker when the identity source fails on a later run", async () => {
    await runCollection();
    await runCollection({ identityFails: true }, {}, NEXT_RUN);

    const accounts = (await CostResource.getSnapshots()).filter(
      (row) => row.kind === "account"
    );

    expect(
      accounts.find((row) => row.key === UDAY)?.payload.isCurrentAccount
    ).toBe(true);
    expect(
      accounts.find((row) => row.key === OTHER)?.payload.isCurrentAccount
    ).toBe(false);
  });

  it("replaces a snapshot family wholesale, so a resource that disappeared is gone", async () => {
    await runCollection();
    await CostResource.replaceSnapshots("2026-11-28", "alarm", [
      { key: "gone-later", payload: alarm({ alarmName: "gone-later" }) },
    ]);
    await runCollection({}, {}, NEXT_RUN);

    const alarmKeys = (await CostResource.getSnapshots())
      .filter((row) => row.kind === "alarm")
      .map((row) => [row.key, row.day]);

    expect(alarmKeys).toEqual([
      ["prossima-prod-front-api-no-running-task", "2026-11-29"],
    ]);
  });

  it("drops facts and snapshots older than their retention windows", async () => {
    await CostResource.upsertAwsFacts([
      recordTypeFact({
        day: "2024-01-01",
        recordType: "Usage",
        amountMicroUsd: 1,
      }),
    ]);
    await CostResource.replaceSnapshots("2026-01-01", "alarm", [
      { key: "ancient-alarm", payload: alarm({ alarmName: "ancient-alarm" }) },
    ]);

    await runCollection();

    const facts = await CostResource.getAwsFactsSince("2020-01-01");
    expect(facts.some((fact) => fact.day === "2024-01-01")).toBe(false);
    expect(facts).toHaveLength(6);
    expect(
      (await CostResource.getSnapshots()).some(
        (row) => row.key === "ancient-alarm"
      )
    ).toBe(false);
  });
});

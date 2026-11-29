import type { AlarmReader, EcsReader } from "@app/lib/api/costs/aws_clients";
import { fetchCurrentAccountId } from "@app/lib/api/costs/sources/aws_account";
import { fetchAlarmStates } from "@app/lib/api/costs/sources/aws_alarms";
import { fetchCostBudgets } from "@app/lib/api/costs/sources/aws_budgets";
import { fetchCostExplorerFacts } from "@app/lib/api/costs/sources/aws_cost_explorer";
import { fetchEcsInventory } from "@app/lib/api/costs/sources/aws_ecs";
import type {
  DescribeBudgetsCommand,
  DescribeBudgetsCommandOutput,
} from "@aws-sdk/client-budgets";
import {
  DescribeAlarmsCommand,
  type MetricAlarm,
} from "@aws-sdk/client-cloudwatch";
import { GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";
import {
  DescribeServicesCommand,
  DescribeTaskDefinitionCommand,
  ListClustersCommand,
  ListServicesCommand,
  type Service,
  type TaskDefinition,
} from "@aws-sdk/client-ecs";
import {
  GetCallerIdentityCommand,
  type GetCallerIdentityCommandOutput,
} from "@aws-sdk/client-sts";
import { describe, expect, it, vi } from "vitest";

/**
 * The AWS sources are tested at their boundary — the SDK command each one
 * sends and the response shape it reads — never by calling AWS. Fixtures follow
 * the responses the live APIs returned on 2026-11-28.
 */

const UDAY = "372303522230";
const OTHER = "266735844563";

describe("fetchCurrentAccountId", () => {
  it("reads the account the caller runs in", async () => {
    const send = vi.fn(async (_command: GetCallerIdentityCommand) => ({
      $metadata: {},
      Account: UDAY,
    }));

    const accountId = await fetchCurrentAccountId({ send });

    expect(accountId.isOk()).toBe(true);
    expect(accountId.isOk() && accountId.value).toBe(UDAY);
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(GetCallerIdentityCommand);
  });

  it("turns a failed call into a source error that names access problems", async () => {
    const accountId = await fetchCurrentAccountId({
      send: vi.fn(
        async (
          _command: GetCallerIdentityCommand
        ): Promise<GetCallerIdentityCommandOutput> => {
          throw new Error(
            "User is not authorized to perform: sts:GetCallerIdentity"
          );
        }
      ),
    });

    expect(accountId.isErr()).toBe(true);
    if (accountId.isErr()) {
      expect(accountId.error.sourceId).toBe("account_identity");
      expect(accountId.error.message).toContain("not authorized");
      expect(accountId.error.message).toContain("missing IAM permission");
    }
  });

  it("reports an absent account id instead of guessing one", async () => {
    const accountId = await fetchCurrentAccountId({
      send: vi.fn(async (_command: GetCallerIdentityCommand) => ({
        $metadata: {},
      })),
    });

    expect(accountId.isErr()).toBe(true);
    if (accountId.isErr()) {
      expect(accountId.error.message).toContain("no account id");
    }
  });
});

describe("fetchCostExplorerFacts", () => {
  type Group = {
    keys: string[];
    amount: string;
    quantity?: string;
    unit?: string;
  };

  function page({
    groupsByDay,
    accounts,
    nextPageToken,
  }: {
    groupsByDay: Record<string, Group[]>;
    accounts?: Array<{ Value: string; Attributes: { description: string } }>;
    nextPageToken?: string;
  }) {
    return {
      $metadata: {},
      GroupDefinitions: [],
      DimensionValueAttributes: accounts ?? [],
      NextPageToken: nextPageToken,
      ResultsByTime: Object.entries(groupsByDay).map(([startDay, groups]) => ({
        TimePeriod: {
          Start: startDay,
          End: startDay === "2026-11-25" ? "2026-11-26" : "2026-11-27",
        },
        Total: {},
        Estimated: true,
        Groups: groups.map((group) => ({
          Keys: group.keys,
          Metrics: {
            UnblendedCost: { Amount: group.amount, Unit: "USD" },
            ...(group.quantity === undefined
              ? {}
              : {
                  UsageQuantity: {
                    Amount: group.quantity,
                    Unit: group.unit ?? "Hrs",
                  },
                }),
          },
        })),
      })),
    };
  }

  const RECORD_TYPE_PAGES = [
    page({
      groupsByDay: {
        "2026-11-25": [
          { keys: [UDAY, "Usage"], amount: "29.9717678207" },
          { keys: [UDAY, "Credit"], amount: "-29.9717679935" },
          { keys: [OTHER, "Usage"], amount: "11.7964974135" },
          { keys: [OTHER, "Credit"], amount: "-11.7964974848" },
        ],
      },
      accounts: [
        { Value: OTHER, Attributes: { description: "Ashish Pratap Singh" } },
        { Value: UDAY, Attributes: { description: "Prossima-org-management" } },
      ],
      nextPageToken: "page-2",
    }),
    page({
      groupsByDay: {
        "2026-11-25": [{ keys: [UDAY, "Tax"], amount: "0.5" }],
      },
    }),
  ];

  const USAGE_PAGES: Record<string, ReturnType<typeof page>[]> = {
    [UDAY]: [
      page({
        groupsByDay: {
          "2026-11-25": [
            {
              keys: [
                "Amazon Elastic Container Service",
                "APS2-Fargate-vCPU-Hours:perCPU",
              ],
              amount: "8.79",
              quantity: "181.1",
            },
            {
              keys: ["Amazon Bedrock", "APS2-deepseek.v3.2-input-tokens"],
              amount: "0.25",
              quantity: "500",
              unit: "1K tokens",
            },
          ],
        },
      }),
    ],
    [OTHER]: [
      page({
        groupsByDay: {
          "2026-11-25": [
            {
              keys: [
                "Amazon Relational Database Service",
                "APS2-InstanceUsage:db.m7g.large",
              ],
              amount: "5.62",
              quantity: "24",
            },
          ],
        },
      }),
    ],
  };

  /** Answers like Cost Explorer does, by the shape of the request. */
  function fakeCostExplorer() {
    // Fresh copies per test: pages are consumed as they are answered.
    const recordPages = [...RECORD_TYPE_PAGES];
    const usagePages: Record<string, ReturnType<typeof page>[]> = {
      [UDAY]: [...(USAGE_PAGES[UDAY] ?? [])],
      [OTHER]: [...(USAGE_PAGES[OTHER] ?? [])],
    };
    const send = vi.fn(
      async (
        command: GetCostAndUsageCommand
      ): Promise<ReturnType<typeof page>> => {
        const keys = (command.input.GroupBy ?? []).map((group) => group.Key);
        if (keys.includes("RECORD_TYPE") && keys.includes("LINKED_ACCOUNT")) {
          return recordPages.shift() ?? page({ groupsByDay: {} });
        }
        const accountFilter =
          command.input.Filter?.And?.[0]?.Dimensions?.Values?.[0];
        return (
          usagePages[accountFilter ?? ""]?.shift() ?? page({ groupsByDay: {} })
        );
      }
    );
    return { send };
  }

  it("issues the account x record-type query with exactly two group-bys and no filter", async () => {
    const { send } = fakeCostExplorer();

    await fetchCostExplorerFacts({
      client: { send },
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-26",
    });

    const first = send.mock.calls[0]?.[0];
    expect(first).toBeInstanceOf(GetCostAndUsageCommand);
    if (!(first instanceof GetCostAndUsageCommand)) {
      return;
    }
    expect(first.input).toMatchObject({
      TimePeriod: { Start: "2026-11-25", End: "2026-11-26" },
      Granularity: "DAILY",
      Metrics: ["UnblendedCost"],
    });
    // Unfiltered: the credits must come back, not be filtered out.
    expect(first.input.Filter).toBeUndefined();
    expect(first.input.GroupBy).toEqual([
      { Type: "DIMENSION", Key: "LINKED_ACCOUNT" },
      { Type: "DIMENSION", Key: "RECORD_TYPE" },
    ]);
  });

  it("issues one service x usage-type query per account, filtered to that account's usage", async () => {
    const { send } = fakeCostExplorer();

    await fetchCostExplorerFacts({
      client: { send },
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-26",
    });

    const usageCommands = send.mock.calls
      .map((call) => call[0])
      .filter(
        (command) =>
          command instanceof GetCostAndUsageCommand &&
          command.input.GroupBy?.some((group) => group.Key === "USAGE_TYPE")
      );
    const accountsAsked = usageCommands.map(
      (command) => command.input.Filter?.And?.[0]?.Dimensions?.Values?.[0]
    );
    expect(accountsAsked.sort()).toEqual([OTHER, UDAY].sort());

    const usage = usageCommands[0];
    expect(usage).toBeInstanceOf(GetCostAndUsageCommand);
    if (!(usage instanceof GetCostAndUsageCommand)) {
      return;
    }
    expect(usage.input.GroupBy).toHaveLength(2);
    expect(usage.input.Metrics).toEqual(["UnblendedCost", "UsageQuantity"]);
    expect(usage.input.Filter?.And?.[1]).toEqual({
      Dimensions: { Key: "RECORD_TYPE", Values: ["Usage"] },
    });
  });

  it("stores the usage / credit split per account and the services' usage in whole micro-USD", async () => {
    const { send } = fakeCostExplorer();

    const fetched = await fetchCostExplorerFacts({
      client: { send },
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-26",
    });

    expect(fetched.isOk()).toBe(true);
    if (fetched.isErr()) {
      return;
    }
    const { facts, accounts, requestCount } = fetched.value;

    // Two record-type pages (the first had a NextPageToken) + two accounts.
    expect(requestCount).toBe(4);
    expect(send).toHaveBeenCalledTimes(4);

    expect(accounts).toEqual([
      { id: OTHER, description: "Ashish Pratap Singh" },
      { id: UDAY, description: "Prossima-org-management" },
    ]);

    const recordTypeRow = (accountId: string, recordType: string) =>
      facts.find(
        (fact) =>
          fact.linkedAccount === accountId &&
          fact.recordType === recordType &&
          fact.service === "" &&
          fact.usageType === ""
      );
    // 29.9717678207 USD → 29_971_768 micro-USD.
    expect(recordTypeRow(UDAY, "Usage")?.amountMicroUsd).toBe(29_971_768);
    expect(recordTypeRow(UDAY, "Credit")?.amountMicroUsd).toBe(-29_971_768);
    expect(recordTypeRow(OTHER, "Usage")?.amountMicroUsd).toBe(11_796_497);
    // Arrived on the second page.
    expect(recordTypeRow(UDAY, "Tax")?.amountMicroUsd).toBe(500_000);

    const fargate = facts.find(
      (fact) => fact.usageType === "APS2-Fargate-vCPU-Hours:perCPU"
    );
    expect(fargate).toEqual({
      day: "2026-11-25",
      linkedAccount: UDAY,
      service: "Amazon Elastic Container Service",
      usageType: "APS2-Fargate-vCPU-Hours:perCPU",
      recordType: "Usage",
      amountMicroUsd: 8_790_000,
      usageQuantity: 181.1,
      usageUnit: "Hrs",
      estimated: true,
    });
    const tokens = facts.find(
      (fact) => fact.usageType === "APS2-deepseek.v3.2-input-tokens"
    );
    expect(tokens).toMatchObject({
      service: "Amazon Bedrock",
      usageQuantity: 500,
      usageUnit: "1K tokens",
    });
  });

  it("follows NextPageToken and forwards it on the next request", async () => {
    const { send } = fakeCostExplorer();

    await fetchCostExplorerFacts({
      client: { send },
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-26",
    });

    const second = send.mock.calls[1]?.[0];
    expect(second).toBeInstanceOf(GetCostAndUsageCommand);
    if (second instanceof GetCostAndUsageCommand) {
      expect(second.input.NextPageToken).toBe("page-2");
    }
  });

  it("stops a runaway pagination instead of paying for it", async () => {
    // Every page offers another one and no account ever appears: the source
    // must stop by itself, since each Cost Explorer request is billed.
    const send = vi.fn(
      async (): Promise<ReturnType<typeof page>> =>
        page({ groupsByDay: {}, nextPageToken: "another-page" })
    );

    const fetched = await fetchCostExplorerFacts({
      client: { send },
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-26",
    });

    expect(fetched.isOk()).toBe(true);
    expect(send).toHaveBeenCalledTimes(40);
  });

  it("turns an AccessDenied into a source error that says a permission is missing", async () => {
    const fetched = await fetchCostExplorerFacts({
      client: {
        send: vi.fn(async (): Promise<ReturnType<typeof page>> => {
          throw Object.assign(
            new Error("User is not authorized to perform: ce:GetCostAndUsage"),
            {
              name: "AccessDeniedException",
            }
          );
        }),
      },
      startDay: "2026-11-25",
      endDayExclusive: "2026-11-26",
    });

    expect(fetched.isErr()).toBe(true);
    if (fetched.isErr()) {
      expect(fetched.error.sourceId).toBe("cost_explorer");
      expect(fetched.error.message).toBe(
        "AccessDeniedException: User is not authorized to perform: ce:GetCostAndUsage (missing IAM permission or credentials)"
      );
    }
  });
});

describe("fetchEcsInventory", () => {
  const CLUSTER = `arn:aws:ecs:ap-southeast-2:${UDAY}:cluster/prossima-prod-ecs`;

  function service(overrides: Partial<Service>): Service {
    return {
      serviceName: "prossima-prod-front-api",
      status: "ACTIVE",
      desiredCount: 1,
      runningCount: 1,
      pendingCount: 0,
      clusterArn: CLUSTER,
      taskDefinition: `arn:aws:ecs:ap-southeast-2:${UDAY}:task-definition/front-api:33`,
      deployments: [{ rolloutState: "COMPLETED" }],
      ...overrides,
    };
  }

  function taskDefinition(overrides: Partial<TaskDefinition>): TaskDefinition {
    return {
      taskDefinitionArn: `arn:aws:ecs:ap-southeast-2:${UDAY}:task-definition/front-api:33`,
      family: "front-api",
      revision: 33,
      cpu: "1024",
      memory: "2048",
      runtimePlatform: { cpuArchitecture: "X86_64" },
      containerDefinitions: [
        { name: "front-api", image: "registry/uday/front-api:latest" },
      ],
      ...overrides,
    };
  }

  it("lists clusters, their services and the task definitions they run", async () => {
    const send = vi.fn(async (command: unknown) => {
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
            service({}),
            // A service ECS could not describe comes back as a failure, not a row.
          ],
          failures: [{ reason: "MISSING" }],
        };
      }
      if (command instanceof DescribeTaskDefinitionCommand) {
        return {
          taskDefinition: taskDefinition({
            cpu: "1 vCPU",
            memory: "2 GB",
          }),
        };
      }
      throw new Error(`unexpected command ${String(command)}`);
    });

    // One function answers four different ECS commands, which the client's
    // overloaded `send` type cannot express: cast the double once, here.
    const inventory = await fetchEcsInventory({
      send,
    } as unknown as EcsReader);

    expect(inventory.isOk()).toBe(true);
    if (inventory.isErr()) {
      return;
    }
    expect(inventory.value.services).toEqual([
      {
        cluster: "prossima-prod-ecs",
        serviceName: "prossima-prod-front-api",
        status: "ACTIVE",
        desiredCount: 1,
        runningCount: 1,
        pendingCount: 0,
        taskDefinition: `arn:aws:ecs:ap-southeast-2:${UDAY}:task-definition/front-api:33`,
        rolloutState: "COMPLETED",
      },
    ]);
    // "1 vCPU" and "2 GB" are read as 1024 units and 2048 MB.
    expect(inventory.value.taskDefinitions).toEqual([
      {
        taskDefinition: `arn:aws:ecs:ap-southeast-2:${UDAY}:task-definition/front-api:33`,
        family: "front-api",
        revision: 33,
        cpuUnits: 1024,
        memoryMb: 2048,
        cpuArchitecture: "X86_64",
        images: ["registry/uday/front-api:latest"],
      },
    ]);
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(ListClustersCommand);
    expect(send.mock.calls[1]?.[0]).toBeInstanceOf(ListServicesCommand);
  });

  it("turns a failed call into a source error", async () => {
    const inventory = await fetchEcsInventory({
      send: vi.fn(async (_command: ListClustersCommand): Promise<never> => {
        throw new Error("not authorized");
      }),
    } as unknown as EcsReader);

    expect(inventory.isErr()).toBe(true);
    if (inventory.isErr()) {
      expect(inventory.error.sourceId).toBe("ecs_inventory");
    }
  });
});

describe("fetchAlarmStates", () => {
  const alarm = (
    alarmName: string,
    stateValue: MetricAlarm["StateValue"]
  ): MetricAlarm => ({
    AlarmName: alarmName,
    StateValue: stateValue,
    Namespace: "AWS/ECS",
    MetricName: "LiveTaskCount",
  });

  it("reads every alarm across pages and sorts them by name", async () => {
    const send = vi.fn(async (command: DescribeAlarmsCommand) => {
      const isFirstPage = command.input.NextToken === undefined;
      return {
        $metadata: {},
        ...(isFirstPage
          ? {
              MetricAlarms: [
                alarm("prossima-prod-tika-no-running-task", "ALARM"),
              ],
              NextToken: "next",
            }
          : {
              MetricAlarms: [alarm("prossima-prod-core-no-running-task", "OK")],
            }),
      };
    });

    // Two page shapes from one double: cast it to the reader's type once.
    const alarms = await fetchAlarmStates({
      send,
    } as unknown as AlarmReader);

    expect(alarms.isOk()).toBe(true);
    if (alarms.isErr()) {
      return;
    }
    expect(alarms.value.map((item) => [item.alarmName, item.state])).toEqual([
      ["prossima-prod-core-no-running-task", "OK"],
      ["prossima-prod-tika-no-running-task", "ALARM"],
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    // The token is forwarded on the second page.
    const second = send.mock.calls[1]?.[0];
    expect(second).toBeInstanceOf(DescribeAlarmsCommand);
    if (second instanceof DescribeAlarmsCommand) {
      expect(second.input.NextToken).toBe("next");
    }
  });

  it("treats INSUFFICIENT_DATA and anything newer as no signal", async () => {
    const alarms = await fetchAlarmStates({
      send: vi.fn(async (_command: DescribeAlarmsCommand) => ({
        $metadata: {},
        MetricAlarms: [alarm("a", "INSUFFICIENT_DATA"), alarm("b", undefined)],
      })),
    });

    expect(alarms.isOk() && alarms.value.map((item) => item.state)).toEqual([
      "INSUFFICIENT_DATA",
      "INSUFFICIENT_DATA",
    ]);
  });
});

describe("fetchCostBudgets", () => {
  it("returns the account's cost budgets in whole micro-USD", async () => {
    const budgets = await fetchCostBudgets(
      {
        send: vi.fn(
          async (
            command: DescribeBudgetsCommand
          ): Promise<DescribeBudgetsCommandOutput> => {
            expect(command.input.AccountId).toBe(UDAY);
            return {
              $metadata: {},
              Budgets: [
                {
                  BudgetName: "prossima-prod-gross-monthly-cost",
                  BudgetLimit: { Amount: "1200", Unit: "USD" },
                  CalculatedSpend: {
                    ActualSpend: { Amount: "1147.777", Unit: "USD" },
                    ForecastedSpend: { Amount: "1260.81", Unit: "USD" },
                  },
                  TimeUnit: "MONTHLY",
                  BudgetType: "COST",
                  CostTypes: { IncludeCredit: false },
                  TimePeriod: { Start: new Date("2026-11-01T00:00:00Z") },
                },
                // A usage budget is not a cost budget.
                {
                  BudgetName: "ec2-hours",
                  BudgetLimit: { Amount: "1000", Unit: "Hours" },
                  CalculatedSpend: {
                    ActualSpend: { Amount: "10", Unit: "Hours" },
                  },
                  TimeUnit: "MONTHLY",
                  BudgetType: "USAGE",
                },
              ],
            };
          }
        ),
      },
      UDAY
    );

    expect(budgets.isOk()).toBe(true);
    if (budgets.isErr()) {
      return;
    }
    expect(budgets.value).toEqual([
      {
        budgetName: "prossima-prod-gross-monthly-cost",
        timeUnit: "MONTHLY",
        limitMicroUsd: 1_200_000_000,
        actualMicroUsd: 1_147_777_000,
        forecastMicroUsd: 1_260_810_000,
        includesCredit: false,
        periodStart: "2026-11-01",
        periodEnd: null,
      },
    ]);
  });

  it("leaves amounts null when the budget is not in US dollars", async () => {
    const budgets = await fetchCostBudgets(
      {
        send: vi.fn(
          async (
            _command: DescribeBudgetsCommand
          ): Promise<DescribeBudgetsCommandOutput> => ({
            $metadata: {},
            Budgets: [
              {
                BudgetName: "inr",
                BudgetLimit: { Amount: "100000", Unit: "INR" },
                CalculatedSpend: {
                  ActualSpend: { Amount: "1", Unit: "INR" },
                },
                TimeUnit: "MONTHLY",
                BudgetType: "COST",
              },
            ],
          })
        ),
      },
      UDAY
    );

    expect(budgets.isOk() && budgets.value[0]).toMatchObject({
      limitMicroUsd: null,
      actualMicroUsd: null,
      forecastMicroUsd: null,
    });
  });
});

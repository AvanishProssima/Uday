import {
  allocateUsageToNodes,
  computeFargateWeights,
  findClaimingNodes,
  findNodeForEcsService,
  splitByWeight,
  splitEvenly,
  type UsageLine,
  usageTypeWithoutRegion,
} from "@app/lib/api/costs/allocation";
import {
  buildArchitecture,
  buildUsageLines,
} from "@app/lib/api/costs/architecture";
import {
  TOPOLOGY_EDGES,
  TOPOLOGY_NODES,
  TOPOLOGY_ZONES,
} from "@app/lib/api/costs/topology";
import {
  alarm,
  detailFact,
  ecsService,
  ecsTaskDefinition,
  OTHER_ACCOUNT_ID,
  UDAY_ACCOUNT_ID,
} from "@app/tests/utils/cost_fixtures";
import { describe, expect, it } from "vitest";

import { isDetailRow } from "./aggregation";

const ECS = "Amazon Elastic Container Service";

/** A task-definition ARN the way ECS returns it: the family and its revision. */
const definition = (family: string, revision = 1) =>
  `arn:aws:ecs:ap-southeast-2:${UDAY_ACCOUNT_ID}:task-definition/${family}:${revision}`;

/** The platform's Fargate services as they run live (2026-11-28). */
const LIVE_SERVICES = [
  ecsService({
    serviceName: "prossima-prod-front-api",
    taskDefinition: definition("front-api", 33),
  }),
  ecsService({
    serviceName: "prossima-prod-front-workers",
    taskDefinition: definition("front-workers", 57),
  }),
  ecsService({
    serviceName: "prossima-prod-temporal",
    taskDefinition: definition("temporal", 12),
  }),
  ecsService({
    serviceName: "prossima-prod-web-session",
    taskDefinition: definition("web-session", 4),
  }),
];

const LIVE_TASK_DEFINITIONS = [
  ecsTaskDefinition({
    taskDefinition: definition("front-api", 33),
    family: "front-api",
    revision: 33,
    cpuUnits: 1024,
    memoryMb: 2048,
  }),
  ecsTaskDefinition({
    taskDefinition: definition("front-workers", 57),
    family: "front-workers",
    revision: 57,
    cpuUnits: 1024,
    memoryMb: 4096,
  }),
  ecsTaskDefinition({
    taskDefinition: definition("temporal", 12),
    family: "temporal",
    revision: 12,
    cpuUnits: 1024,
    memoryMb: 2048,
    cpuArchitecture: "ARM64",
  }),
  ecsTaskDefinition({
    taskDefinition: definition("web-session", 4),
    family: "web-session",
    revision: 4,
    cpuUnits: 256,
    memoryMb: 512,
  }),
];

function line(
  service: string,
  usageType: string,
  usageMicroUsd: number,
  usageQuantity = 1
): UsageLine {
  return { service, usageType, usageMicroUsd, usageQuantity };
}

describe("usageTypeWithoutRegion", () => {
  it("drops the region prefix Cost Explorer puts on usage types", () => {
    expect(usageTypeWithoutRegion("APS2-NatGateway-Hours")).toBe(
      "NatGateway-Hours"
    );
    expect(usageTypeWithoutRegion("USE1-BoxUsage:t4g.medium")).toBe(
      "BoxUsage:t4g.medium"
    );
  });

  it("leaves a usage type that has no region prefix alone", () => {
    expect(usageTypeWithoutRegion("DataTransfer-Out-Bytes")).toBe(
      "DataTransfer-Out-Bytes"
    );
  });
});

describe("findClaimingNodes", () => {
  it("claims a usage type for the one node whose rule names it", () => {
    expect(
      findClaimingNodes(line("EC2-Other", "APS2-NatGateway-Hours", 1)).map(
        (node) => node.id
      )
    ).toEqual(["nat"]);
    expect(
      findClaimingNodes(line(ECS, "APS2-NatGateway-Hours", 1)).map(
        (node) => node.id
      )
    ).toEqual(["nat"]);
  });

  it("claims a shared usage type for every node that can own it", () => {
    expect(
      findClaimingNodes(
        line(
          "Amazon Relational Database Service",
          "APS2-InstanceUsage:db.t4g.small",
          1
        )
      ).map((node) => node.id)
    ).toEqual(["rds-app", "rds-temporal"]);
  });

  it("claims nothing for a usage type no rule names", () => {
    expect(
      findClaimingNodes(line("Something New", "APS2-MysteryUnits", 1))
    ).toEqual([]);
  });
});

describe("the declared topology", () => {
  it("gives every node its own grid cell", () => {
    const cells = TOPOLOGY_NODES.map((node) => `${node.column},${node.row}`);

    expect(new Set(cells).size).toBe(cells.length);
    expect(new Set(TOPOLOGY_NODES.map((node) => node.id)).size).toBe(
      TOPOLOGY_NODES.length
    );
  });

  it("places every node inside the zone it says it belongs to", () => {
    for (const node of TOPOLOGY_NODES) {
      const zone = TOPOLOGY_ZONES.find(
        (candidate) => candidate.id === node.zone
      );

      expect(zone, `zone ${node.zone} of ${node.id}`).toBeDefined();
      expect(node.column).toBeGreaterThanOrEqual(zone?.columnStart ?? -1);
      expect(node.column).toBeLessThanOrEqual(zone?.columnEnd ?? -1);
      expect(node.row).toBeGreaterThanOrEqual(zone?.rowStart ?? -1);
      expect(node.row).toBeLessThanOrEqual(zone?.rowEnd ?? -1);
    }
  });

  it("only draws edges between nodes that exist, and never twice", () => {
    const ids = new Set(TOPOLOGY_NODES.map((node) => node.id));
    const keys = TOPOLOGY_EDGES.map((edge) => `${edge.from}->${edge.to}`);

    for (const edge of TOPOLOGY_EDGES) {
      expect(ids.has(edge.from), `edge from ${edge.from}`).toBe(true);
      expect(ids.has(edge.to), `edge to ${edge.to}`).toBe(true);
    }
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every ECS node a no-running-task alarm key", () => {
    for (const node of TOPOLOGY_NODES.filter(
      (candidate) => candidate.ecsService !== null
    )) {
      expect(node.alarmKeys).toContain(`${node.ecsService}-no-running-task`);
    }
  });
});

describe("findNodeForEcsService", () => {
  it("matches a live service by the suffix of its name", () => {
    expect(findNodeForEcsService("prossima-prod-front-api")?.id).toBe(
      "front-api"
    );
    expect(findNodeForEcsService("prossima-prod-connectors-workers")?.id).toBe(
      "connectors-workers"
    );
  });

  it("does not confuse connectors with connectors-workers", () => {
    expect(findNodeForEcsService("prossima-prod-connectors")?.id).toBe(
      "connectors"
    );
  });

  it("returns null for a service the topology does not know", () => {
    expect(findNodeForEcsService("prossima-prod-mystery-worker")).toBeNull();
  });
});

describe("splitting", () => {
  it("splits by weight so the rounded shares add up to exactly the total", () => {
    const shares = splitByWeight(
      100,
      new Map([
        ["a", 1],
        ["b", 1],
        ["c", 1],
      ])
    );

    expect([...shares.values()].reduce((sum, share) => sum + share, 0)).toBe(
      100
    );
    expect(shares.get("a")).toBe(34);
  });

  it("gives the largest share the rounding difference", () => {
    const shares = splitByWeight(
      101,
      new Map([
        ["big", 90],
        ["small", 10],
      ])
    );

    expect(shares.get("big")).toBe(91);
    expect(shares.get("small")).toBe(10);
  });

  it("returns nothing when there is no weight to split by", () => {
    expect(splitByWeight(100, new Map()).size).toBe(0);
    expect(splitByWeight(100, new Map([["a", 0]])).size).toBe(0);
  });

  it("splits evenly with an exact sum", () => {
    expect(splitEvenly(100, 3)).toEqual([34, 33, 33]);
    expect(splitEvenly(0, 4)).toEqual([0, 0, 0, 0]);
    expect(splitEvenly(7, 0)).toEqual([]);
  });
});

describe("computeFargateWeights", () => {
  const rates = { vcpuX86: 2, gbX86: 0.5, vcpuArm: 1.5, gbArm: 0.4 };

  it("weighs a service by its task count, size and architecture's rates", () => {
    const weights = computeFargateWeights({
      services: LIVE_SERVICES,
      taskDefinitions: LIVE_TASK_DEFINITIONS,
      rates,
    });

    // front-api: 1 vCPU x 2 + 2 GB x 0.5 = 3; front-workers: 2 + 2 = 4.
    expect(weights.get("prossima-prod-front-api")).toBe(3);
    expect(weights.get("prossima-prod-front-workers")).toBe(4);
    // temporal is ARM64: 1 x 1.5 + 2 x 0.4 = 2.3.
    expect(weights.get("prossima-prod-temporal")).toBeCloseTo(2.3);
    expect(weights.get("prossima-prod-web-session")).toBeCloseTo(0.75);
  });

  it("gives a service that is scaled to zero no weight", () => {
    const weights = computeFargateWeights({
      services: [
        ecsService({
          serviceName: "prossima-prod-datadog-agent",
          taskDefinition: definition("datadog-agent", 1),
          desiredCount: 0,
          runningCount: 0,
        }),
      ],
      taskDefinitions: LIVE_TASK_DEFINITIONS,
      rates,
    });

    expect(weights.size).toBe(0);
  });

  it("skips a service whose task definition could not be read", () => {
    const weights = computeFargateWeights({
      services: [
        ecsService({
          serviceName: "prossima-prod-front-api",
          taskDefinition: definition("missing", 1),
        }),
      ],
      taskDefinitions: LIVE_TASK_DEFINITIONS,
      rates,
    });

    expect(weights.size).toBe(0);
  });
});

describe("allocateUsageToNodes", () => {
  /** Real usage types of the Uday account over one period (micro-USD). */
  const UDAY_LINES: UsageLine[] = [
    line(ECS, "APS2-Fargate-vCPU-Hours:perCPU", 2_670_600, 5_499.68),
    line(ECS, "APS2-Fargate-GB-Hours", 738_500, 13_880.88),
    line(ECS, "APS2-Fargate-ARM-vCPU-Hours:perCPU", 279_800, 720.11),
    line(ECS, "APS2-Fargate-ARM-GB-Hours", 61_400, 1_440.21),
    line(
      "Amazon Relational Database Service",
      "APS2-InstanceUsage:db.t4g.small",
      734_400,
      1_440
    ),
    line(
      "Amazon Relational Database Service",
      "APS2-RDS:GP3-Storage",
      96_100,
      69.62
    ),
    line(
      "Amazon OpenSearch Service",
      "APS2-ESInstance:t3.small",
      80_640,
      1_440
    ),
    line(
      "Amazon Elastic Compute Cloud - Compute",
      "APS2-BoxUsage:t4g.medium",
      61_060,
      1_440
    ),
    line("EC2-Other", "APS2-EBS:VolumeUsage.gp3", 12_140, 126.43),
    line("EC2-Other", "APS2-NatGateway-Hours", 42_480, 720),
    line("EC2-Other", "APS2-NatGateway-Bytes", 2_750, 46.59),
    line(
      "Amazon Virtual Private Cloud",
      "APS2-VpcEndpoint-Hours",
      56_160,
      4_320
    ),
    line(
      "Amazon Virtual Private Cloud",
      "APS2-PublicIPv4:InUseAddress",
      21_630,
      4_325.84
    ),
    line("Amazon ElastiCache", "APS2-NodeUsage:cache.t4g.small", 34_560, 720),
    line(
      "Amazon Elastic Load Balancing",
      "APS2-LoadBalancerUsage",
      36_290,
      1_440
    ),
    line(
      "Amazon Bedrock",
      "APS2-deepseek.v3.2-input-tokens",
      11_720,
      18_314.89
    ),
    line("AmazonCloudWatch", "APS2-CW:GMD-Metrics", 9_910, 990_557),
    line("AWS Secrets Manager", "APS2-AWSSecretsManager-Secrets", 4_770, 11.94),
    line(
      "Amazon Simple Storage Service",
      "APS2-TimedStorage-ByteHrs",
      1_000,
      5
    ),
    line("Amazon EC2 Container Registry (ECR)", "APS2-Storage", 1_000, 1),
    // No rule names this yet: it must come back as unmapped spend.
    line("Amazon Location Service", "APS2-RequestCount", 500, 10),
  ];

  const totalMicroUsd = UDAY_LINES.reduce(
    (sum, usageLine) => sum + usageLine.usageMicroUsd,
    0
  );

  const allocate = () =>
    allocateUsageToNodes({
      lines: UDAY_LINES,
      services: LIVE_SERVICES,
      taskDefinitions: LIVE_TASK_DEFINITIONS,
    });

  it("accounts for every unit of usage exactly once", () => {
    const result = allocate();
    const allocatedMicroUsd = Object.values(result.nodeIdToCost).reduce(
      (sum, cost) => sum + cost.usageMicroUsd,
      0
    );
    const unmappedMicroUsd = result.unmapped.reduce(
      (sum, usageLine) => sum + usageLine.usageMicroUsd,
      0
    );

    expect(allocatedMicroUsd + unmappedMicroUsd).toBe(totalMicroUsd);
  });

  it("keeps a live-but-unmapped service's Fargate share in unmapped spend", () => {
    // Drift: a service runs live but the topology does not declare it — the
    // exact case the unmappedServices signal exists to catch.
    const services = [
      ...LIVE_SERVICES,
      ecsService({
        serviceName: "prossima-prod-experimental",
        taskDefinition: definition("experimental", 1),
      }),
    ];
    const taskDefinitions = [
      ...LIVE_TASK_DEFINITIONS,
      ecsTaskDefinition({
        taskDefinition: definition("experimental", 1),
        family: "experimental",
        revision: 1,
        cpuUnits: 256,
        memoryMb: 512,
      }),
    ];

    const result = allocateUsageToNodes({
      lines: UDAY_LINES,
      services,
      taskDefinitions,
    });

    const allocatedMicroUsd = Object.values(result.nodeIdToCost).reduce(
      (sum, cost) => sum + cost.usageMicroUsd,
      0
    );
    const unmappedMicroUsd = result.unmapped.reduce(
      (sum, usageLine) => sum + usageLine.usageMicroUsd,
      0
    );

    // Reconciliation must hold in the drift case too: the unmapped service's
    // Fargate share is spend no node accounts for, not spend that vanishes.
    expect(allocatedMicroUsd + unmappedMicroUsd).toBe(totalMicroUsd);
    expect(
      result.unmapped.some((usageLine) =>
        usageLine.usageType.includes("prossima-prod-experimental")
      )
    ).toBe(true);
  });

  it("splits the whole Fargate pool across the running services, in proportion to their weight", () => {
    const result = allocate();

    expect(result.fargate).toEqual({
      poolMicroUsd: 2_670_600 + 738_500 + 279_800 + 61_400,
      allocatedServiceCount: 4,
    });
    const fargateOnNodes = [
      "front-api",
      "front-workers",
      "temporal",
      "web-session",
    ]
      .map((nodeId) => result.nodeIdToCost[nodeId]?.usageMicroUsd ?? 0)
      .reduce((sum, amount) => sum + amount, 0);
    expect(fargateOnNodes).toBe(result.fargate?.poolMicroUsd);
    // front-workers (1 vCPU / 4 GB) costs more than front-api (1 vCPU / 2 GB).
    expect(result.nodeIdToCost["front-workers"].usageMicroUsd).toBeGreaterThan(
      result.nodeIdToCost["front-api"].usageMicroUsd
    );
    expect(result.nodeIdToCost["front-workers"].isEstimated).toBe(true);
  });

  it("prices the ARM service at the ARM unit rates", () => {
    const result = allocate();

    // temporal has the same size as front-api but runs on Graviton, whose
    // vCPU and GB rates Cost Explorer reports about a fifth cheaper.
    const temporal = result.nodeIdToCost.temporal.usageMicroUsd;
    const frontApi = result.nodeIdToCost["front-api"].usageMicroUsd;
    expect(temporal).toBeLessThan(frontApi);
    expect(temporal / frontApi).toBeGreaterThan(0.7);
    expect(temporal / frontApi).toBeLessThan(0.9);
  });

  it("reports spend a single node owns as measured", () => {
    const result = allocate();

    expect(result.nodeIdToCost.nat).toEqual({
      usageMicroUsd: 42_480 + 2_750,
      isEstimated: false,
    });
    expect(result.nodeIdToCost.opensearch).toEqual({
      usageMicroUsd: 80_640,
      isEstimated: false,
    });
    expect(result.nodeIdToCost.bedrock).toEqual({
      usageMicroUsd: 11_720,
      isEstimated: false,
    });
    expect(result.nodeIdToCost["vpc-endpoints"].usageMicroUsd).toBe(56_160);
    expect(result.nodeIdToCost["public-ipv4"].usageMicroUsd).toBe(21_630);
    expect(result.nodeIdToCost.redis.usageMicroUsd).toBe(34_560);
    expect(result.nodeIdToCost.s3.usageMicroUsd).toBe(1_000);
    expect(result.nodeIdToCost.ecr.usageMicroUsd).toBe(1_000);
    expect(result.nodeIdToCost.cloudwatch.usageMicroUsd).toBe(9_910);
    expect(result.nodeIdToCost["secrets-manager"].usageMicroUsd).toBe(4_770);
  });

  it("splits a usage type shared by two nodes evenly and marks it estimated", () => {
    const result = allocate();
    const shared = 734_400 + 96_100;

    expect(result.nodeIdToCost["rds-app"]).toEqual({
      usageMicroUsd: shared / 2,
      isEstimated: true,
    });
    expect(result.nodeIdToCost["rds-temporal"]).toEqual({
      usageMicroUsd: shared / 2,
      isEstimated: true,
    });
  });

  it("adds EC2 instance and volume spend to the Qdrant node", () => {
    const result = allocate();

    expect(result.nodeIdToCost.qdrant).toEqual({
      usageMicroUsd: 61_060 + 12_140,
      isEstimated: false,
    });
  });

  it("returns spend no rule names as unmapped instead of dropping it", () => {
    const result = allocate();

    expect(result.unmapped).toEqual([
      line("Amazon Location Service", "APS2-RequestCount", 500, 10),
    ]);
  });

  it("tells an ARM service from an x86 one of the same size", () => {
    // Two services of identical size; on Cost Explorer's rates the ARM vCPU
    // hour costs a tenth of the x86 one, so the ARM service gets a tenth of
    // the pool. With no GB lines, only the vCPU rates matter.
    const result = allocateUsageToNodes({
      lines: [
        line(ECS, "APS2-Fargate-vCPU-Hours:perCPU", 1_000, 1),
        line(ECS, "APS2-Fargate-ARM-vCPU-Hours:perCPU", 100, 1),
      ],
      services: [
        ecsService({
          serviceName: "prossima-prod-front-api",
          taskDefinition: definition("front-api", 33),
        }),
        ecsService({
          serviceName: "prossima-prod-temporal",
          taskDefinition: definition("temporal", 12),
        }),
      ],
      taskDefinitions: LIVE_TASK_DEFINITIONS,
    });

    expect(result.nodeIdToCost["front-api"].usageMicroUsd).toBe(1_000);
    expect(result.nodeIdToCost.temporal.usageMicroUsd).toBe(100);
  });

  it("leaves the Fargate pool unmapped when there is no live inventory to split by", () => {
    const result = allocateUsageToNodes({
      lines: UDAY_LINES,
      services: [],
      taskDefinitions: [],
    });

    expect(result.fargate?.allocatedServiceCount).toBe(0);
    expect(result.nodeIdToCost["front-api"]).toBeUndefined();
    expect(
      result.unmapped
        .filter((usageLine) => usageLine.service === ECS)
        .reduce((sum, usageLine) => sum + usageLine.usageMicroUsd, 0)
    ).toBe(result.fargate?.poolMicroUsd);
  });
});

describe("buildUsageLines", () => {
  it("aggregates the Uday account's detail rows per service and usage type", () => {
    const lines = buildUsageLines({
      facts: [
        detailFact({
          day: "2026-11-20",
          service: "EC2-Other",
          usageType: "APS2-NatGateway-Hours",
          amountMicroUsd: 1_000,
          usageQuantity: 2,
        }),
        detailFact({
          day: "2026-11-21",
          service: "EC2-Other",
          usageType: "APS2-NatGateway-Hours",
          amountMicroUsd: 1_500,
          usageQuantity: 3,
        }),
        detailFact({
          day: "2026-11-21",
          linkedAccount: OTHER_ACCOUNT_ID,
          service: "EC2-Other",
          usageType: "APS2-NatGateway-Hours",
          amountMicroUsd: 99_999,
        }),
        detailFact({
          day: "2026-11-10",
          service: "EC2-Other",
          usageType: "APS2-NatGateway-Hours",
          amountMicroUsd: 7_777,
        }),
      ],
      accountId: UDAY_ACCOUNT_ID,
      startDay: "2026-11-20",
      endDay: "2026-11-21",
    });

    expect(lines).toEqual([
      line("EC2-Other", "APS2-NatGateway-Hours", 2_500, 5),
    ]);
  });

  it("returns nothing when there are no detail rows", () => {
    expect(
      buildUsageLines({
        facts: [
          {
            day: "2026-11-20",
            linkedAccount: UDAY_ACCOUNT_ID,
            service: "",
            usageType: "",
            recordType: "Usage",
            amountMicroUsd: 5,
            usageQuantity: null,
            usageUnit: null,
            estimated: false,
          },
        ].filter(isDetailRow),
        accountId: UDAY_ACCOUNT_ID,
        startDay: "2026-11-20",
        endDay: "2026-11-20",
      })
    ).toEqual([]);
  });
});

describe("buildArchitecture", () => {
  const usageLines: UsageLine[] = [
    line(ECS, "APS2-Fargate-vCPU-Hours:perCPU", 3_000),
    line(ECS, "APS2-Fargate-GB-Hours", 1_000),
    line("EC2-Other", "APS2-NatGateway-Hours", 500),
  ];
  const base = {
    usageLines,
    services: LIVE_SERVICES,
    taskDefinitions: LIVE_TASK_DEFINITIONS,
    isInventoryAvailable: true,
    inventoryAsOfDay: "2026-11-27",
    alarmsAsOfDay: "2026-11-27",
    region: "ap-southeast-2",
  };
  const node = (
    architecture: ReturnType<typeof buildArchitecture>,
    nodeId: string
  ) => architecture.nodes.find((candidate) => candidate.id === nodeId);

  it("returns the declared topology with layout, zones and console links", () => {
    const architecture = buildArchitecture({
      ...base,
      alarms: [],
    });

    expect(architecture.nodes).toHaveLength(TOPOLOGY_NODES.length);
    expect(architecture.edges).toHaveLength(TOPOLOGY_EDGES.length);
    expect(architecture.zones.map((zone) => zone.id)).toEqual(
      TOPOLOGY_ZONES.map((zone) => zone.id)
    );
    expect(node(architecture, "front-api")?.column).toBe(0);
    expect(node(architecture, "front-api")?.row).toBe(2);
    expect(node(architecture, "front-api")?.consolePath).toBe(
      "https://ap-southeast-2.console.aws.amazon.com/ecs/home?region=ap-southeast-2#/clusters/prossima-prod-ecs/services/prossima-prod-front-api/health"
    );
  });

  it("reads a healthy service's live state", () => {
    const architecture = buildArchitecture({ ...base, alarms: [] });

    expect(node(architecture, "front-api")).toMatchObject({
      state: "healthy",
      stateDetail: "1 of 1 tasks running",
      ecsService: "front-api",
      ecs: {
        cluster: "prossima-prod-ecs",
        serviceName: "prossima-prod-front-api",
        desiredCount: 1,
        runningCount: 1,
        taskDefinition: "front-api:33",
        cpuUnits: 1024,
        memoryMb: 2048,
      },
      usageMicroUsd: expect.any(Number),
      isEstimatedCost: true,
    });
  });

  it("reports a service with fewer tasks running than desired as critical", () => {
    const architecture = buildArchitecture({
      ...base,
      services: [
        ecsService({
          serviceName: "prossima-prod-front-api",
          taskDefinition: definition("front-api", 33),
          desiredCount: 2,
          runningCount: 1,
        }),
      ],
      alarms: [],
    });

    expect(node(architecture, "front-api")).toMatchObject({
      state: "critical",
      stateDetail: "1 of 2 tasks running",
    });
  });

  it("reports a firing alarm, naming it", () => {
    const architecture = buildArchitecture({
      ...base,
      alarms: [
        alarm({
          alarmName: "prossima-prod-front-workers-no-running-task",
          state: "ALARM",
        }),
      ],
    });

    expect(node(architecture, "front-workers")).toMatchObject({
      state: "critical",
      stateDetail: "Alarm: prossima-prod-front-workers-no-running-task",
    });
  });

  it("reports a service scaled to zero as inactive", () => {
    const architecture = buildArchitecture({
      ...base,
      services: [
        ...LIVE_SERVICES,
        ecsService({
          serviceName: "prossima-prod-datadog-agent",
          taskDefinition: definition("datadog-agent", 1),
          desiredCount: 0,
          runningCount: 0,
        }),
      ],
      taskDefinitions: [
        ...LIVE_TASK_DEFINITIONS,
        ecsTaskDefinition({
          taskDefinition: definition("datadog-agent", 1),
          family: "datadog-agent",
          revision: 1,
          cpuUnits: 256,
          memoryMb: 512,
        }),
      ],
      alarms: [],
    });

    expect(node(architecture, "datadog-agent")).toMatchObject({
      state: "inactive",
      stateDetail: "Scaled to zero",
      usageMicroUsd: null,
    });
  });

  it("reports a declared service that is not running as missing", () => {
    const architecture = buildArchitecture({
      ...base,
      services: LIVE_SERVICES.slice(0, 1),
      alarms: [],
    });

    expect(architecture.missingServices).toEqual([
      "front-workers",
      "core",
      "oauth",
      "connectors",
      "connectors-workers",
      "temporal",
      "litellm",
      "web-session",
      "tika",
      "egress-proxy",
      "datadog-agent",
    ]);
    expect(node(architecture, "core")).toMatchObject({
      state: "unknown",
      stateDetail: "Not found in the live inventory",
    });
  });

  it("reports a live service the topology does not know as drift", () => {
    const architecture = buildArchitecture({
      ...base,
      services: [
        ...LIVE_SERVICES,
        ecsService({
          serviceName: "prossima-prod-mystery-worker",
          taskDefinition: definition("mystery-worker", 1),
        }),
      ],
      alarms: [],
    });

    expect(architecture.unmappedServices).toEqual([
      "prossima-prod-mystery-worker",
    ]);
  });

  it("lists alarms no node claims", () => {
    const architecture = buildArchitecture({
      ...base,
      alarms: [
        alarm({ alarmName: "prossima-prod-front-api-no-running-task" }),
        alarm({
          alarmName: "prossima-prod-rotation-lambda-errors",
          namespace: "AWS/Lambda",
          metricName: "Errors",
        }),
        alarm({
          alarmName: "prossima-prod-canary-lambda-errors",
          namespace: "AWS/Lambda",
          metricName: "Errors",
        }),
      ],
    });

    expect(architecture.unassignedAlarms.map((item) => item.alarmName)).toEqual(
      [
        "prossima-prod-rotation-lambda-errors",
        "prossima-prod-canary-lambda-errors",
      ]
    );
    expect(node(architecture, "front-api")?.alarms).toHaveLength(1);
  });

  it("gives a non-ECS node without an alarm no health signal rather than healthy", () => {
    const architecture = buildArchitecture({ ...base, alarms: [] });

    expect(node(architecture, "qdrant")).toMatchObject({
      state: "unknown",
      stateDetail: "No health signal",
    });
  });

  it("marks everything unknown when the inventory could not be read", () => {
    const architecture = buildArchitecture({
      ...base,
      services: [],
      taskDefinitions: [],
      isInventoryAvailable: false,
      inventoryAsOfDay: null,
      alarms: [],
    });

    expect(architecture.isInventoryAvailable).toBe(false);
    expect(architecture.missingServices).toEqual([]);
    expect(architecture.unmappedServices).toEqual([]);
    expect(node(architecture, "front-api")).toMatchObject({
      state: "unknown",
      stateDetail: "Not found in the live inventory",
    });
  });

  it("reports the Fargate pool and how much of it was placed", () => {
    const architecture = buildArchitecture({ ...base, alarms: [] });

    expect(architecture.fargate?.poolMicroUsd).toBe(4_000);
    expect(architecture.fargate?.allocatedServiceCount).toBe(4);
    expect(architecture.mappedUsageMicroUsd).toBe(4_500);
    expect(architecture.unmappedUsageMicroUsd).toBe(0);
  });
});

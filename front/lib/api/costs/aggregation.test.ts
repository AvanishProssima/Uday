import type { CostAwsFactRow } from "@app/lib/resources/cost_resource";
import {
  detailFact,
  OTHER_ACCOUNT_ID,
  recordTypeFact,
  UDAY_ACCOUNT_ID,
} from "@app/tests/utils/cost_fixtures";
import { describe, expect, it } from "vitest";

import {
  buildDailySeries,
  buildServiceSpend,
  computePeriod,
  computeRunRate,
  countCoveredDays,
  isDetailRow,
  isRecordTypeRow,
  periodLengthDays,
  summarizeByAccount,
  summarizeRecordTypes,
} from "./aggregation";

const ACCOUNTS = [
  {
    accountId: UDAY_ACCOUNT_ID,
    description: "Prossima-org-management",
    isCurrentAccount: true,
  },
  {
    accountId: OTHER_ACCOUNT_ID,
    description: "Other",
    isCurrentAccount: false,
  },
];

/** One account-day: usage 100, credit -100, tax 10, refund -5 (micro-USD). */
function udayDay(day: string): CostAwsFactRow[] {
  return [
    recordTypeFact({ day, recordType: "Usage", amountMicroUsd: 100 }),
    recordTypeFact({ day, recordType: "Credit", amountMicroUsd: -100 }),
    recordTypeFact({ day, recordType: "Tax", amountMicroUsd: 10 }),
    recordTypeFact({ day, recordType: "Refund", amountMicroUsd: -5 }),
    detailFact({
      day,
      service: "Amazon Elastic Container Service",
      usageType: "APS2-Fargate-vCPU-Hours:perCPU",
      amountMicroUsd: 60,
    }),
    detailFact({
      day,
      service: "Amazon Relational Database Service",
      usageType: "APS2-InstanceUsage:db.t4g.small",
      amountMicroUsd: 40,
    }),
  ];
}

describe("summarizeRecordTypes", () => {
  it("splits usage, credits, tax and refunds and nets them", () => {
    const split = summarizeRecordTypes(udayDay("2026-11-20"));

    expect(split).toEqual({
      usageMicroUsd: 100,
      creditMicroUsd: -100,
      taxMicroUsd: 10,
      refundMicroUsd: -5,
      otherMicroUsd: 0,
      netMicroUsd: 5,
    });
  });

  it("ignores service detail rows: only record-type rows carry the split", () => {
    const split = summarizeRecordTypes(udayDay("2026-11-20"));
    const detail = udayDay("2026-11-20").filter(isDetailRow);

    // Usage is 100, not 100 + 60 + 40.
    expect(split.usageMicroUsd).toBe(100);
    expect(detail.every((fact) => fact.recordType === "Usage")).toBe(true);
    expect(udayDay("2026-11-20").filter(isRecordTypeRow)).toHaveLength(4);
  });

  it("puts record types it does not name into other", () => {
    const split = summarizeRecordTypes([
      recordTypeFact({
        day: "2026-11-20",
        recordType: "SavingsPlanRecurringFee",
        amountMicroUsd: 25,
      }),
    ]);

    expect(split.otherMicroUsd).toBe(25);
    expect(split.netMicroUsd).toBe(25);
  });

  it("returns zeros for no facts", () => {
    expect(summarizeRecordTypes([]).netMicroUsd).toBe(0);
  });
});

describe("summarizeByAccount", () => {
  it("gives every known account an entry, with zero when it has no rows", () => {
    const byAccount = summarizeByAccount({
      facts: udayDay("2026-11-20"),
      accounts: ACCOUNTS,
      startDay: "2026-11-20",
      endDay: "2026-11-20",
    });

    expect(byAccount.map((account) => account.accountId)).toEqual([
      UDAY_ACCOUNT_ID,
      OTHER_ACCOUNT_ID,
    ]);
    expect(byAccount[0].isCurrentAccount).toBe(true);
    expect(byAccount[0].usageMicroUsd).toBe(100);
    expect(byAccount[1].isCurrentAccount).toBe(false);
    expect(byAccount[1].usageMicroUsd).toBe(0);
  });

  it("adds an account that has rows but is not in the known list", () => {
    const stranger = "111122223333";
    const byAccount = summarizeByAccount({
      facts: [
        ...udayDay("2026-11-20"),
        recordTypeFact({
          day: "2026-11-20",
          linkedAccount: stranger,
          recordType: "Usage",
          amountMicroUsd: 7,
        }),
      ],
      accounts: ACCOUNTS,
      startDay: "2026-11-20",
      endDay: "2026-11-20",
    });

    expect(byAccount).toHaveLength(3);
    expect(byAccount[2]).toMatchObject({
      accountId: stranger,
      description: null,
      isCurrentAccount: false,
      usageMicroUsd: 7,
    });
  });

  it("only counts days inside the range", () => {
    const byAccount = summarizeByAccount({
      facts: [...udayDay("2026-11-19"), ...udayDay("2026-11-20")],
      accounts: ACCOUNTS,
      startDay: "2026-11-20",
      endDay: "2026-11-20",
    });

    expect(byAccount[0].usageMicroUsd).toBe(100);
  });
});

describe("buildDailySeries", () => {
  it("emits one point per day, including days without any rows", () => {
    const series = buildDailySeries({
      facts: [...udayDay("2026-11-18"), ...udayDay("2026-11-20")],
      accounts: ACCOUNTS,
      startDay: "2026-11-18",
      endDay: "2026-11-20",
    });

    expect(series.map((point) => point.day)).toEqual([
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
    ]);
    expect(series[1].totals).toEqual({
      usageMicroUsd: 0,
      creditMicroUsd: 0,
      taxMicroUsd: 0,
      refundMicroUsd: 0,
      otherMicroUsd: 0,
      netMicroUsd: 0,
    });
    expect(series[0].totals.netMicroUsd).toBe(5);
    expect(series[0].accounts).toHaveLength(2);
  });
});

describe("buildServiceSpend", () => {
  const facts = [
    ...udayDay("2026-11-20"),
    ...udayDay("2026-11-21"),
    detailFact({
      day: "2026-11-10",
      service: "Amazon Elastic Container Service",
      usageType: "APS2-Fargate-vCPU-Hours:perCPU",
      amountMicroUsd: 10,
    }),
    detailFact({
      day: "2026-11-21",
      linkedAccount: OTHER_ACCOUNT_ID,
      service: "Amazon Relational Database Service",
      usageType: "APS2-InstanceUsage:db.m7g.large",
      amountMicroUsd: 500,
    }),
  ];

  it("separates this period from the previous one and lists per-account amounts", () => {
    const services = buildServiceSpend({
      facts,
      startDay: "2026-11-20",
      endDay: "2026-11-21",
      previousStartDay: "2026-11-10",
      previousEndDay: "2026-11-19",
    });

    expect(services).toEqual([
      {
        service: "Amazon Relational Database Service",
        usageMicroUsd: 580,
        previousUsageMicroUsd: 0,
        accounts: [
          { accountId: UDAY_ACCOUNT_ID, usageMicroUsd: 80 },
          { accountId: OTHER_ACCOUNT_ID, usageMicroUsd: 500 },
        ],
      },
      {
        service: "Amazon Elastic Container Service",
        usageMicroUsd: 120,
        previousUsageMicroUsd: 10,
        accounts: [{ accountId: UDAY_ACCOUNT_ID, usageMicroUsd: 120 }],
      },
    ]);
  });

  it("never counts record-type rows as service spend", () => {
    const services = buildServiceSpend({
      facts,
      startDay: "2026-11-20",
      endDay: "2026-11-21",
      previousStartDay: "2026-11-10",
      previousEndDay: "2026-11-19",
    });

    const serviceTotal = services.reduce(
      (sum, service) => sum + service.usageMicroUsd,
      0
    );
    expect(serviceTotal).toBe(700);
  });
});

describe("computeRunRate", () => {
  const DAYS = ["11", "12", "13", "14", "15", "16", "17", "18", "19", "20"];

  function seriesOf(usageMicroUsdByDay: Record<string, number>) {
    return DAYS.map((dayNumber) => {
      const day = `2026-11-${dayNumber}`;
      const usageMicroUsd = usageMicroUsdByDay[dayNumber] ?? 0;
      return {
        day,
        accounts: [
          {
            ...ACCOUNTS[0],
            usageMicroUsd,
            creditMicroUsd: 0,
            taxMicroUsd: 0,
            refundMicroUsd: 0,
            otherMicroUsd: 0,
            netMicroUsd: usageMicroUsd,
          },
          {
            ...ACCOUNTS[1],
            usageMicroUsd: 0,
            creditMicroUsd: 0,
            taxMicroUsd: 0,
            refundMicroUsd: 0,
            otherMicroUsd: 0,
            netMicroUsd: 0,
          },
        ],
        totals: {
          usageMicroUsd,
          creditMicroUsd: 0,
          taxMicroUsd: 0,
          refundMicroUsd: 0,
          otherMicroUsd: 0,
          netMicroUsd: usageMicroUsd,
        },
      };
    });
  }

  it("averages the seven days before the end day and leaves the end day out", () => {
    const runRate = computeRunRate({
      series: seriesOf({
        // 2026-11-12 lies before the window: not counted.
        "12": 10,
        "13": 20,
        "14": 30,
        "15": 40,
        "16": 50,
        "17": 60,
        "18": 70,
        "19": 80,
        // 2026-11-20 is the newest day: still arriving, so not counted.
        "20": 1_000_000,
      }),
      endDay: "2026-11-20",
    });

    expect(runRate).toEqual({
      udayMicroUsd: 50,
      otherMicroUsd: 0,
      totalMicroUsd: 50,
      firstDay: "2026-11-13",
      lastDay: "2026-11-19",
    });
  });

  it("averages only the days of the window that have data, never a gap as zero", () => {
    const runRate = computeRunRate({
      series: seriesOf({
        "13": 20,
        "14": 30,
        "15": 40,
        "16": 50,
        "17": 60,
        "18": 70,
      }),
      endDay: "2026-11-20",
    });

    // Six covered days, 270 in total: 45, not 270 / 7.
    expect(runRate?.totalMicroUsd).toBe(45);
  });

  it("returns null when too few of those days have data", () => {
    const runRate = computeRunRate({
      series: seriesOf({ "13": 10, "14": 20, "15": 30 }),
      endDay: "2026-11-20",
    });

    expect(runRate).toBeNull();
  });
});

describe("computePeriod", () => {
  it("ends on the newest day that has data, never on today", () => {
    expect(
      computePeriod({
        days: 30,
        latestDataDay: "2026-11-25",
        todayDay: "2026-11-28",
      })
    ).toEqual({
      startDay: "2026-10-27",
      endDay: "2026-11-25",
      previousStartDay: "2026-09-27",
      previousEndDay: "2026-10-26",
      fetchSinceDay: "2026-09-27",
    });
  });

  it("falls back to yesterday before the first collection", () => {
    const period = computePeriod({
      days: 30,
      latestDataDay: null,
      todayDay: "2026-11-28",
    });

    expect(period.endDay).toBe("2026-11-27");
    expect(periodLengthDays(period.startDay, period.endDay)).toBe(30);
    expect(
      periodLengthDays(period.previousStartDay, period.previousEndDay)
    ).toBe(30);
  });
});

describe("countCoveredDays", () => {
  const series = buildDailySeries({
    facts: [...udayDay("2026-11-18"), ...udayDay("2026-11-20")],
    accounts: ACCOUNTS,
    startDay: "2026-11-18",
    endDay: "2026-11-20",
  });

  it("counts the days that have rows", () => {
    expect(
      countCoveredDays({ series, startDay: "2026-11-18", endDay: "2026-11-20" })
    ).toBe(2);
  });

  it("is scoped to the range it is given", () => {
    expect(
      countCoveredDays({ series, startDay: "2026-11-19", endDay: "2026-11-20" })
    ).toBe(1);
  });
});

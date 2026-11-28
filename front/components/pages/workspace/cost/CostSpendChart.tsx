import { CHART_HEIGHT } from "@app/components/agent_builder/observability/constants";
import { ChartContainer } from "@app/components/charts/ChartContainer";
import type { LegendItem } from "@app/components/charts/ChartLegend";
import { ChartTooltipCard } from "@app/components/charts/ChartTooltip";
import {
  formatDay,
  formatUsd,
  formatUsdCompact,
} from "@app/components/pages/workspace/cost/format";
import type { GetCostDashboardResponseBody } from "@app/lib/api/costs/types";
import { cn } from "@uday-tt/sparkle";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TooltipContentProps } from "recharts/types/component/Tooltip";

interface CostSpendChartProps {
  dashboard: GetCostDashboardResponseBody;
}

// One colour per linked account, Uday's own account first.
const ACCOUNT_COLOR_CLASSES = [
  "text-highlight-500",
  "text-golden-500",
  "text-violet-500",
  "text-info-500",
  "text-success-500",
] as const;

const MICRO_USD_PER_USD = 1_000_000;

interface SpendDatum {
  day: string;
  date: string;
  netUsd: number;
  [accountKey: string]: number | string;
}

function accountKey(accountId: string): string {
  return `account_${accountId}`;
}

function isSpendDatum(value: unknown): value is SpendDatum {
  return (
    typeof value === "object" &&
    value !== null &&
    "date" in value &&
    typeof value.date === "string"
  );
}

function accountLabel(
  dashboard: GetCostDashboardResponseBody,
  accountId: string
): string {
  return accountId === dashboard.currentAccountId
    ? "Uday account"
    : (dashboard.accounts.find((account) => account.accountId === accountId)
        ?.description ?? accountId);
}

/**
 * Gross usage per day, stacked per linked account, with the net (after
 * credits) as a line: the gap between them is what the credits are hiding.
 */
export function CostSpendChart({ dashboard }: CostSpendChartProps) {
  const { series } = dashboard.overview;
  const accounts = dashboard.accounts;
  // Keep Uday's account first so its colour is stable.
  const orderedAccounts = [
    ...accounts.filter((account) => account.isCurrentAccount),
    ...accounts.filter((account) => !account.isCurrentAccount),
  ];

  const data: SpendDatum[] = series.map((point) => ({
    day: formatDay(point.day),
    date: point.day,
    netUsd: point.totals.netMicroUsd / MICRO_USD_PER_USD,
    ...Object.fromEntries(
      point.accounts.map((account) => [
        accountKey(account.accountId),
        account.usageMicroUsd / MICRO_USD_PER_USD,
      ])
    ),
  }));

  const hasData = series.some((point) => point.totals.usageMicroUsd !== 0);

  const legendItems: LegendItem[] = [
    ...orderedAccounts.map((account, index) => ({
      key: account.accountId,
      label: accountLabel(dashboard, account.accountId),
      colorClassName:
        ACCOUNT_COLOR_CLASSES[index % ACCOUNT_COLOR_CLASSES.length],
    })),
    {
      key: "net",
      label: "Net after credits",
      colorClassName: "text-muted-foreground",
    },
  ];

  return (
    <ChartContainer
      title="Daily spend"
      description="Gross usage per day by linked account, with the net after promotional credits."
      isLoading={false}
      emptyMessage={hasData ? undefined : "No cost data for this period yet."}
      height={CHART_HEIGHT}
      legendItems={legendItems}
      isAllowFullScreen
    >
      <AreaChart
        data={data}
        margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
      >
        <defs>
          {orderedAccounts.map((account, index) => (
            <linearGradient
              key={account.accountId}
              id={`cost-area-${account.accountId}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
              // `currentColor` of a gradient stop resolves here, not on the Area.
              className={
                ACCOUNT_COLOR_CLASSES[index % ACCOUNT_COLOR_CLASSES.length]
              }
            >
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.35} />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} className="stroke-border" />
        <XAxis
          dataKey="day"
          type="category"
          scale="point"
          allowDuplicatedCategory={false}
          className="text-xs text-muted-foreground"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={24}
        />
        <YAxis
          className="text-xs text-muted-foreground"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={52}
          tickFormatter={(valueUsd: number) =>
            formatUsdCompact(valueUsd * MICRO_USD_PER_USD)
          }
        />
        <Tooltip
          isAnimationActive={false}
          cursor={{ className: "stroke-border" }}
          content={(props: TooltipContentProps<number, string>) => {
            const datum: unknown = props.payload?.[0]?.payload;
            if (!isSpendDatum(datum)) {
              return null;
            }
            const point = series.find(
              (candidate) => candidate.day === datum.date
            );
            if (point === undefined) {
              return null;
            }
            return (
              <ChartTooltipCard
                title={formatDay(point.day)}
                rows={[
                  ...point.accounts.map((account, index) => ({
                    key: account.accountId,
                    label: accountLabel(dashboard, account.accountId),
                    value: formatUsd(account.usageMicroUsd),
                    colorClassName:
                      ACCOUNT_COLOR_CLASSES[
                        Math.min(index, ACCOUNT_COLOR_CLASSES.length - 1)
                      ],
                  })),
                  {
                    key: "net",
                    label: "Net after credits",
                    value: formatUsd(point.totals.netMicroUsd),
                    colorClassName: "text-muted-foreground",
                  },
                ]}
              />
            );
          }}
          wrapperStyle={{ outline: "none", zIndex: 50 }}
          contentStyle={{
            background: "transparent",
            border: "none",
            padding: 0,
            boxShadow: "none",
          }}
        />
        {orderedAccounts.map((account, index) => (
          <Area
            key={account.accountId}
            type="monotone"
            dataKey={accountKey(account.accountId)}
            stackId="usage"
            strokeWidth={1.5}
            stroke="currentColor"
            fill={`url(#cost-area-${account.accountId})`}
            dot={false}
            isAnimationActive={false}
            className={cn(
              ACCOUNT_COLOR_CLASSES[index % ACCOUNT_COLOR_CLASSES.length],
              "recharts-area"
            )}
          />
        ))}
        <Line
          type="monotone"
          dataKey="netUsd"
          strokeWidth={1.5}
          strokeDasharray="4 4"
          stroke="currentColor"
          dot={false}
          isAnimationActive={false}
          className="text-muted-foreground"
        />
      </AreaChart>
    </ChartContainer>
  );
}

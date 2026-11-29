import type { AlarmReader } from "@app/lib/api/costs/aws_clients";
import {
  awsSourceError,
  type CostAwsError,
} from "@app/lib/api/costs/aws_errors";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import {
  DescribeAlarmsCommand,
  type MetricAlarm,
} from "@aws-sdk/client-cloudwatch";

/**
 * Current state of every CloudWatch alarm in the app's account (spec #505).
 * Read-only. The platform's alarms already cover each ECS service and each load
 * balancer target group, so they are the cheapest trustworthy health signal for
 * the architecture map: no new monitoring is introduced.
 */

// DescribeAlarms returns at most 100 alarms per request.
const ALARMS_PAGE_SIZE = 100;

// A hard stop on pagination; the platform has a few dozen alarms.
const MAX_PAGES = 20;

export type AlarmState = "OK" | "ALARM" | "INSUFFICIENT_DATA";

export type AlarmSnapshot = {
  alarmName: string;
  state: AlarmState;
  stateReason: string | null;
  namespace: string | null;
  metricName: string | null;
};

function toAlarmState(value: string | undefined): AlarmState {
  switch (value) {
    case "OK":
      return "OK";
    case "ALARM":
      return "ALARM";
    default:
      // INSUFFICIENT_DATA and anything newer are both "no signal".
      return "INSUFFICIENT_DATA";
  }
}

function toAlarmSnapshot(alarm: MetricAlarm): AlarmSnapshot | null {
  if (alarm.AlarmName === undefined) {
    return null;
  }
  return {
    alarmName: alarm.AlarmName,
    state: toAlarmState(alarm.StateValue),
    stateReason: alarm.StateReason ?? null,
    namespace: alarm.Namespace ?? null,
    metricName: alarm.MetricName ?? null,
  };
}

export async function fetchAlarmStates(
  client: AlarmReader
): Promise<Result<AlarmSnapshot[], CostAwsError>> {
  const alarms: AlarmSnapshot[] = [];
  try {
    let nextToken: string | undefined;
    let pageCount = 0;
    do {
      const page = await client.send(
        new DescribeAlarmsCommand(
          nextToken
            ? { MaxRecords: ALARMS_PAGE_SIZE, NextToken: nextToken }
            : { MaxRecords: ALARMS_PAGE_SIZE }
        )
      );
      for (const alarm of page.MetricAlarms ?? []) {
        const snapshot = toAlarmSnapshot(alarm);
        if (snapshot !== null) {
          alarms.push(snapshot);
        }
      }
      nextToken = page.NextToken;
      pageCount += 1;
    } while (nextToken !== undefined && pageCount < MAX_PAGES);
  } catch (err) {
    return new Err(awsSourceError("alarms", err));
  }
  return new Ok(alarms.sort((a, b) => a.alarmName.localeCompare(b.alarmName)));
}

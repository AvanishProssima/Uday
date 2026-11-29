import config from "@app/lib/file_storage/config";
import {
  BudgetsClient,
  type DescribeBudgetsCommand,
  type DescribeBudgetsCommandOutput,
} from "@aws-sdk/client-budgets";
import {
  CloudWatchClient,
  type DescribeAlarmsCommand,
  type DescribeAlarmsCommandOutput,
} from "@aws-sdk/client-cloudwatch";
import {
  CostExplorerClient,
  type GetCostAndUsageCommand,
  type GetCostAndUsageCommandOutput,
} from "@aws-sdk/client-cost-explorer";
import {
  type DescribeServicesCommand,
  type DescribeServicesCommandOutput,
  type DescribeTaskDefinitionCommand,
  type DescribeTaskDefinitionCommandOutput,
  ECSClient,
  type ListClustersCommand,
  type ListClustersCommandOutput,
  type ListServicesCommand,
  type ListServicesCommandOutput,
} from "@aws-sdk/client-ecs";
import {
  type GetCallerIdentityCommand,
  type GetCallerIdentityCommandOutput,
  STSClient,
} from "@aws-sdk/client-sts";

/**
 * AWS clients for the Cost & Architecture collector (spec #505), plus the narrow
 * single-command interfaces each source uses. Sources depend on the interfaces
 * so tests can hand them plain fakes; every call is read-only.
 *
 * Calls go through `client.send(new ...Command(input))`, the form the rest of
 * the codebase uses.
 */

/**
 * Cost Explorer is a global API that only serves from us-east-1; the app's own
 * region does not apply to it.
 */
export const COST_EXPLORER_REGION = "us-east-1";

export interface CostExplorerReader {
  send(command: GetCostAndUsageCommand): Promise<GetCostAndUsageCommandOutput>;
}

export interface EcsReader {
  send(command: ListClustersCommand): Promise<ListClustersCommandOutput>;
  send(command: ListServicesCommand): Promise<ListServicesCommandOutput>;
  send(
    command: DescribeServicesCommand
  ): Promise<DescribeServicesCommandOutput>;
  send(
    command: DescribeTaskDefinitionCommand
  ): Promise<DescribeTaskDefinitionCommandOutput>;
}

export interface AlarmReader {
  send(command: DescribeAlarmsCommand): Promise<DescribeAlarmsCommandOutput>;
}

export interface BudgetReader {
  send(command: DescribeBudgetsCommand): Promise<DescribeBudgetsCommandOutput>;
}

export interface AccountIdentityReader {
  send(
    command: GetCallerIdentityCommand
  ): Promise<GetCallerIdentityCommandOutput>;
}

export interface CostAwsClients {
  costExplorer: CostExplorerReader;
  ecs: EcsReader;
  alarms: AlarmReader;
  budgets: BudgetReader;
  accountIdentity: AccountIdentityReader;
}

/**
 * Clients on the default credential chain (the ECS task role in production).
 */
export function getCostAwsClients(): CostAwsClients {
  const region = config.getAwsRegion();
  const ecs = new ECSClient({ region });

  return {
    costExplorer: new CostExplorerClient({ region: COST_EXPLORER_REGION }),
    ecs,
    alarms: new CloudWatchClient({ region }),
    budgets: new BudgetsClient({ region }),
    accountIdentity: new STSClient({ region }),
  };
}

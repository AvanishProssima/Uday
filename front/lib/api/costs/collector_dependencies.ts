import config from "@app/lib/api/config";
import { getCostAwsClients } from "@app/lib/api/costs/aws_clients";
import type { CostCollectorDependencies } from "@app/lib/api/costs/collector";
import type { E2bSandboxStateLister } from "@app/lib/api/costs/sources/platforms/e2b";
import { getWorkOS } from "@app/lib/api/workos/client";
import { Sandbox } from "e2b";

/**
 * Production dependencies of the Cost & Architecture collector (spec #505):
 * real AWS clients, the global `fetch`, and the third-party SDKs — each absent
 * when its key is not configured, so the collector reports "not connected"
 * instead of failing. Kept apart from the collector so the collector itself can
 * be tested with plain fakes.
 */
/** Every sandbox's state, following the SDK's page-based paginator. */
const listE2bSandboxStates: E2bSandboxStateLister = async () => {
  const states: (string | undefined)[] = [];
  const paginator = Sandbox.list();
  while (paginator.hasNext) {
    for (const sandbox of await paginator.nextItems()) {
      states.push(sandbox.state);
    }
  }
  return states;
};

export function getCostCollectorDependencies(): CostCollectorDependencies {
  const e2bApiKey = config.getOptionalE2BApiKey();
  const workosApiKey = config.getOptionalWorkOSApiKey();

  return {
    aws: getCostAwsClients(),
    fetchFn: (url, init) => fetch(url, init),
    firecrawlApiKey: config.getOptionalFirecrawlApiKey(),
    browserlessApiKey: config.getOptionalBrowserlessApiKey(),
    listE2bSandboxStates: e2bApiKey === null ? null : listE2bSandboxStates,
    listWorkOSUsers:
      workosApiKey === null
        ? null
        : async (args) => {
            const page = await getWorkOS().userManagement.listUsers(args);
            return {
              data: page.data.map((user) => ({
                last_sign_in_at: user.lastSignInAt,
              })),
              listMetadata: { after: page.listMetadata.after ?? null },
            };
          },
    workosMauLimit: config.getCostWorkosMauLimit(),
  };
}

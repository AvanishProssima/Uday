import type { MCPServerConfigurationType } from "@app/lib/actions/mcp";
import { getGlobalAgentMetadata } from "@app/lib/api/assistant/global_agents/global_agent_metadata";
import { globalAgentGuidelines } from "@app/lib/api/assistant/global_agents/guidelines";
import type { MCPServerViewsForGlobalAgentsMap } from "@app/lib/api/assistant/global_agents/tools";
import {
  _getAgentRouterToolsConfiguration,
  _getDefaultWebActionsForGlobalAgent,
} from "@app/lib/api/assistant/global_agents/tools";
import { dummyModelConfiguration } from "@app/lib/api/assistant/global_agents/utils";
import {
  getLargeWhitelistedModel,
  getSmallWhitelistedModel,
} from "@app/lib/api/assistant/models";
import type { Authenticator } from "@app/lib/auth";
import type {
  AgentConfigurationType,
  AgentModelConfigurationType,
} from "@app/types/assistant/agent";
import { MAX_STEPS_USE_PER_RUN_LIMIT } from "@app/types/assistant/agent";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import type { WhitelistableFeature } from "@app/types/shared/feature_flags";
import { HELPER_PROMPT_TEMPLATE } from "./helper_prompt";

export function _getHelperGlobalAgent({
  auth,
  featureFlags,
  mcpServerViews,
}: {
  auth: Authenticator;
  featureFlags: WhitelistableFeature[];
  mcpServerViews: MCPServerViewsForGlobalAgentsMap;
}): AgentConfigurationType {
  let prompt = HELPER_PROMPT_TEMPLATE;

  const user = auth.user();
  if (user) {
    const role = auth.role();
    prompt =
      prompt +
      "\n\n" +
      `<user_context>
The user you're interacting with is granted with the role ${role}. Their name is ${user.fullName}.
</user_context>`;
  }

  const modelConfiguration = auth.isUpgraded()
    ? getLargeWhitelistedModel(auth, undefined, { featureFlags })
    : getSmallWhitelistedModel(auth, undefined, { featureFlags });

  const model: AgentModelConfigurationType = modelConfiguration
    ? {
        providerId: modelConfiguration?.providerId,
        modelId: modelConfiguration?.modelId,
        temperature: 0.2,
        reasoningEffort: modelConfiguration?.defaultReasoningEffort,
      }
    : dummyModelConfiguration;
  const status = modelConfiguration ? "active" : "disabled_by_admin";

  const sId = GLOBAL_AGENTS_SID.HELPER;
  const metadata = getGlobalAgentMetadata(sId);

  const actions: MCPServerConfigurationType[] = [
    ..._getDefaultWebActionsForGlobalAgent({
      agentId: sId,
      mcpServerViews,
    }),
    ..._getAgentRouterToolsConfiguration({
      agentId: sId,
      mcpServerViews,
    }),
  ];

  return {
    id: -1,
    sId,
    version: 0,
    versionCreatedAt: null,
    versionAuthorId: null,
    name: metadata.name,
    description: metadata.description,
    instructions: prompt + globalAgentGuidelines,
    instructionsHtml: null,
    pictureUrl: metadata.pictureUrl,
    status: status,
    userFavorite: false,
    scope: "global",
    model: model,
    actions,
    skills: ["frames"],
    maxStepsPerRun: MAX_STEPS_USE_PER_RUN_LIMIT,
    templateId: null,
    requestedGroupIds: [],
    requestedSpaceIds: [],
    tags: [],
    canRead: true,
    canEdit: false,
  };
}

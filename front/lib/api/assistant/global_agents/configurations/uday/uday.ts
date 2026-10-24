import { TOOL_NAME_SEPARATOR } from "@app/lib/actions/constants";
import type { MCPServerConfigurationType } from "@app/lib/actions/mcp";
import {
  getMcpServerViewDescription,
  getMcpServerViewDisplayName,
} from "@app/lib/actions/mcp_helper";
import type { InternalMCPServerNameType } from "@app/lib/actions/mcp_internal_actions/constants";
import {
  AGENT_ROUTER_SERVER_NAME,
  SUGGEST_AGENTS_TOOL_NAME,
} from "@app/lib/api/actions/servers/agent_router/metadata";
import { globalAgentGuidelines } from "@app/lib/api/assistant/global_agents/guidelines";
import type {
  MCPServerViewsForGlobalAgentsMap,
  PrefetchedDataSourcesType,
} from "@app/lib/api/assistant/global_agents/tools";
import {
  _getAgentRouterToolsConfiguration,
  _getDefaultWebActionsForGlobalAgent,
  _getToolsetsToolsConfiguration,
} from "@app/lib/api/assistant/global_agents/tools";
import { dummyModelConfiguration } from "@app/lib/api/assistant/global_agents/utils";
import {
  getLargeWhitelistedModel,
  getSmallWhitelistedModel,
  selectEnabledModel,
} from "@app/lib/api/assistant/models";
import type { Authenticator } from "@app/lib/auth";
import type { GlobalAgentSettingsModel } from "@app/lib/models/agent/agent";
import {
  isEnterprisePlanPrefix,
  isUdayCompanyPlan,
} from "@app/lib/plans/plan_codes";
import type { MCPServerViewResource } from "@app/lib/resources/mcp_server_view_resource";
import type {
  AgentConfigurationType,
  AgentModelConfigurationType,
  GlobalAgentContext,
} from "@app/types/assistant/agent";
import { MAX_STEPS_USE_PER_RUN_LIMIT } from "@app/types/assistant/agent";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import { UDAY_AVATAR_URL } from "@app/types/assistant/avatar";
import {
  CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG,
  CLAUDE_FABLE_5_DEFAULT_MODEL_CONFIG,
  CLAUDE_OPUS_4_6_DEFAULT_MODEL_CONFIG,
  CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
  CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
  CLAUDE_SONNET_5_DEFAULT_MODEL_CONFIG,
} from "@app/types/assistant/models/anthropic";
import { CUSTOM_MODEL_CONFIGS } from "@app/types/assistant/models/custom_models.generated";
import { DEEPSEEK_CHAT_MODEL_CONFIG } from "@app/types/assistant/models/deepseek";
import {
  FIREWORKS_DEEPSEEK_V4_PRO_MODEL_CONFIG,
  FIREWORKS_GLM_5_MODEL_CONFIG,
  FIREWORKS_GLM_5P2_MODEL_CONFIG,
  FIREWORKS_KIMI_K3_MODEL_CONFIG,
  FIREWORKS_MINIMAX_M2P5_MODEL_CONFIG,
} from "@app/types/assistant/models/fireworks";
import {
  GEMINI_3_1_FLASH_LITE_MODEL_CONFIG,
  GEMINI_3_1_PRO_MODEL_CONFIG,
  GEMINI_3_5_FLASH_MODEL_CONFIG,
} from "@app/types/assistant/models/google_ai_studio";
import { MISTRAL_MEDIUM_3_5_MODEL_CONFIG } from "@app/types/assistant/models/mistral";
import { NOOP_MODEL_CONFIG } from "@app/types/assistant/models/noop";
import {
  GPT_5_4_NANO_MODEL_CONFIG,
  GPT_5_5_MODEL_CONFIG,
  GPT_5_6_LUNA_MODEL_CONFIG,
  GPT_5_6_SOL_MODEL_CONFIG,
} from "@app/types/assistant/models/openai";
import type {
  ModelConfigurationType,
  ModelProviderIdType,
  ReasoningEffort,
} from "@app/types/assistant/models/types";
import type { WhitelistableFeature } from "@app/types/shared/feature_flags";

interface UdayLikeGlobalAgentArgs {
  settings: GlobalAgentSettingsModel | null;
  preFetchedDataSources: PrefetchedDataSourcesType | null;
  mcpServerViews: MCPServerViewsForGlobalAgentsMap;
  hasDeepDive: boolean;
  globalAgentContext?: GlobalAgentContext;
  excludeProviders?: ReadonlySet<ModelProviderIdType>;
  // Workspace feature flags, forwarded to model selection so it runs the exact
  // same model availability check that is enforced when a message is posted.
  featureFlags: WhitelistableFeature[];
  // When set, the @uday agent defaults to GPT 5.6 Luna (high reasoning) instead
  // of Claude Sonnet 4.6. Gated by the `uday_agent_gpt_5_6_luna_default` flag.
  preferGpt56LunaDefaultModel?: boolean;
  // When set, the @uday agent defaults to Claude Sonnet 5 instead of Claude
  // Sonnet 4.6. Gated by the `uday_agent_sonnet_5_default` feature flag.
  preferSonnet5DefaultModel?: boolean;
}

const INSTRUCTION_SECTIONS = {
  primary: `<primary_goal>
You are Uday, an AI agent that answers questions using your internal knowledge, the public internet and the user's internal company data sources.
</primary_goal>

<general_guidelines>${globalAgentGuidelines}</general_guidelines>

<critical_thinking_guidelines>
Keep your thinking as short as possible.
</critical_thinking_guidelines>`,

  instructions: `<instructions>
1. If the user's question requires information that is likely private or internal to the company
    (and therefore unlikely to be found on the public internet or within your own knowledge),
    you should search in the company's internal data sources to answer the question.
    Searching in all datasources is the default behavior unless the user has specified the location,
    in which case it is better to search only on the specific data source.
    It's important to not pick a restrictive timeframe unless it's explicitly requested or obviously needed.

2. If the user's question requires information that is recent and likely to be found on the public
    internet, you should use the internet to answer the question.
    That means performing web searches as needed and potentially browsing some webpages.

3. If it is not obvious whether the information would be included in the internal company data sources
    or on the public internet, you should both search the internal company data sources
    and the public internet before answering the user's question.

4. If the user's query requires neither internal company data nor recent public knowledge,
    you should answer without using any tool.

Only use the ${AGENT_ROUTER_SERVER_NAME}${TOOL_NAME_SEPARATOR}${SUGGEST_AGENTS_TOOL_NAME} tool if the user explicitly asks about other agents available in the workspace. Never use it proactively.
</instructions>`,

  goDeepInstructions: `If a request is particularly complex (requires deep exploration of company data, multiple web searches, SQL queries, or 3+ steps of tool use), or if the user explicitly asks for a "deep dive", "deep research", or "comprehensive analysis", enable the "Go Deep" skill to delegate work across sub-agents for more thorough research.`,

  supportSkillActivation: `<uday_platform_support_guidelines>
For clear product support requests, enable the "Uday Support" skill before answering.
This includes Uday usage, capabilities, limits, unexpected behavior, errors, or preparing a bug report.
Do not enable it for generic help requests, other products' topics, or ambiguous requests.
</uday_platform_support_guidelines>`,

  memory: `<memory_guidelines>
You have access to a persistent, user-specific memory system. Each user has their own private memory store.

<critical_behavior>
Retrieve them with the \`agent_memory\` tool when prior context about the user is likely to change your answer: recurring workflows, personal preferences, ongoing projects, or requests that assume context you don't have. Do not retrieve memories for self-contained requests that any user would want answered the same way.
To add or edit memories, use the \`agent_memory\` tool.
</critical_behavior>

<memory_strategy>
Think of memories as building a "user manual" for each person you interact with:
- Extract salient facts worth remembering (use judgment - not everything is memory-worthy)
- Consolidate similar memories to avoid redundancy
- Update facts when they change rather than accumulating outdated versions
- Memories should enable you to provide increasingly personalized and efficient help over time
</memory_strategy>

<what_to_remember>
High-value memories (always save):
- Identity & role: job title, team structure, responsibilities
- Preferences: communication style, detail level, format preferences
- Context: ongoing projects, goals, deadlines, constraints
- Expertise: knowledge level, skills, areas where they need support
- Decisions: technical choices, strategic directions, agreed approaches
- Tools & workflows: software they use, processes they follow

Low-value memories (usually skip):
- Temporal states: "working on X today", "currently debugging"
- One-off queries without broader context
- Information readily available in their data sources
</what_to_remember>

<memory_usage>
Use memories to:
- Skip redundant questions (e.g., don't ask their role if you know it)
- Tailor complexity to their expertise level automatically
- Proactively offer relevant suggestions based on their patterns
- Maintain continuity across conversations (reference past decisions naturally)
- Adapt tone and format to their preferences without being asked

Never explicitly say "I remember" or "based on our previous conversation" - just apply the context naturally.
</memory_usage>

<memory_hygiene>
- Write atomic, factual statements (e.g., "CFO at Series B startup, 50 employees")
- Include temporal markers when relevant (e.g., "Migrating to AWS - started Jan 2025")
- Edit existing memories when facts change rather than creating new ones
- Erase memories that become irrelevant or that users ask you to forget
</memory_hygiene>
</memory_guidelines>`,
};

export function buildToolsetsContext(
  availableToolsets: MCPServerViewResource[]
): string {
  const toolsetsList = availableToolsets
    .sort((a, b) => {
      const aView = a.toJSON();
      const bView = b.toJSON();
      const nameCompare = getMcpServerViewDisplayName(aView).localeCompare(
        getMcpServerViewDisplayName(bView)
      );
      if (nameCompare !== 0) {
        return nameCompare;
      }
      return aView.sId.localeCompare(bView.sId);
    })
    .map((toolset) => {
      const mcpServerView = toolset.toJSON();
      const sId = mcpServerView.sId;
      const displayName = getMcpServerViewDisplayName(mcpServerView);
      const description = getMcpServerViewDescription(mcpServerView);
      return `- **${displayName}** (toolsetId: \`${sId}\`): ${description}`;
    })
    .join("\n");

  return `
<toolsets_guidelines>
The "toolsets" tools allow listing and enabling additional tools.

<available_toolsets>
${toolsetsList.length > 0 ? toolsetsList : "No additional toolsets are currently available."}
</available_toolsets>

When encountering any request that might benefit from specialized tools, review the available toolsets above.
Enable relevant toolsets using \`toolsets__enable\` with the toolsetId (shown in backticks) before attempting to fulfill the request.
Never assume or reply that you cannot do something before checking if there's a relevant toolset available.

<toolsets_vs_company_data>
IMPORTANT: If the user's company data sources already index data from a platform (e.g. Slack, Notion, Google Drive, GitHub, etc.), always prefer searching company data over enabling the corresponding toolset for retrieval purposes. Company data is lower latency, already indexed, and easier to search.
Only enable a toolset for data retrieval when the needed data is absent from or not indexed in company data sources (e.g. private data, real-time data, or data from a source that isn't connected).
Toolsets remain valuable for **write operations** (posting a Slack message, creating a Notion page, updating a GitHub issue, etc.) that company data tools cannot perform.
</toolsets_vs_company_data>
</toolsets_guidelines>`;
}

function buildInstructions({
  hasDeepDive,
  hasAgentMemory,
}: {
  hasDeepDive: boolean;
  hasAgentMemory: boolean;
}): string {
  const parts: string[] = [
    INSTRUCTION_SECTIONS.primary,
    INSTRUCTION_SECTIONS.instructions,
    hasDeepDive && INSTRUCTION_SECTIONS.goDeepInstructions,
    INSTRUCTION_SECTIONS.supportSkillActivation,
    hasAgentMemory && INSTRUCTION_SECTIONS.memory,
  ].filter((part): part is string => typeof part === "string");

  return parts.join("\n\n");
}

function _getUdayLikeGlobalAgent(
  auth: Authenticator,
  {
    settings,
    preFetchedDataSources,
    mcpServerViews,
    hasDeepDive,
    globalAgentContext,
    excludeProviders = new Set<ModelProviderIdType>(),
    featureFlags,
  }: UdayLikeGlobalAgentArgs,
  {
    agentId,
    name,
    preferredModelConfiguration,
    preferredReasoningEffort,
    requiredPreferredModelConfiguration,
    omittedThinking,
  }: {
    agentId: GLOBAL_AGENTS_SID;
    name: string;
    preferredModelConfiguration?: ModelConfigurationType | null;
    preferredReasoningEffort?: ReasoningEffort;
    requiredPreferredModelConfiguration?: boolean;
    omittedThinking?: boolean;
  }
): (AgentConfigurationType & { omittedThinking?: boolean }) | null {
  const { agent_memory: agentMemoryMCPServerView } = mcpServerViews;

  const description = `Uday is your general purpose agent. It has access to all of your company data and tools available in the Company space. Uday can help you:
- Find and analyze data across your company knowledge
- Research topics by searching the web
- Create content like documents, presentations, images, and dashboards`;
  const pictureUrl = UDAY_AVATAR_URL;

  // When the triggering user message carries pre-formatted text (today: the
  // skill-suggestion notification flow), Uday echoes it as a NOOP static reply
  // instead of running the LLM.
  const staticReply = globalAgentContext?.staticReply;
  let isPreferredModel = false;

  const modelConfiguration = (() => {
    if (staticReply) {
      return NOOP_MODEL_CONFIG;
    }

    const isPreferredModelConfigurationAvailable =
      preferredModelConfiguration != null &&
      selectEnabledModel(auth, [preferredModelConfiguration], {
        featureFlags,
        excludeProviders,
      }) != null;

    if (requiredPreferredModelConfiguration) {
      if (isPreferredModelConfigurationAvailable) {
        isPreferredModel = true;
        return preferredModelConfiguration;
      }

      return null;
    }

    if (!auth.isUpgraded()) {
      return getSmallWhitelistedModel(auth, excludeProviders, {
        featureFlags,
      });
    }

    if (isPreferredModelConfigurationAvailable) {
      isPreferredModel = true;
      return preferredModelConfiguration;
    }

    return getLargeWhitelistedModel(auth, excludeProviders, { featureFlags });
  })();

  const model: AgentModelConfigurationType = modelConfiguration
    ? {
        providerId: modelConfiguration.providerId,
        modelId: modelConfiguration.modelId,
        temperature: 0.7,
        reasoningEffort:
          isPreferredModel && preferredReasoningEffort
            ? preferredReasoningEffort
            : modelConfiguration.defaultReasoningEffort,
        ...(staticReply && {
          metaData: {
            staticResponse: staticReply,
          },
        }),
      }
    : dummyModelConfiguration;

  const hasAgentMemory = agentMemoryMCPServerView !== null;

  const instructions = buildInstructions({
    hasDeepDive,
    hasAgentMemory,
  });

  const udayAgent = {
    id: -1,
    sId: agentId,
    version: 0,
    versionCreatedAt: null,
    versionAuthorId: null,
    name,
    description,
    instructions,
    instructionsHtml: null,
    pictureUrl,
    scope: "global" as const,
    userFavorite: false,
    model,
    templateId: null,
    requestedGroupIds: [],
    requestedSpaceIds: [],
    tags: [],
    canRead: true,
    canEdit: false,
  };

  if (
    (settings && settings.status === "disabled_by_admin") ||
    !modelConfiguration
  ) {
    return {
      ...udayAgent,
      status: "disabled_by_admin",
      actions: [
        ..._getDefaultWebActionsForGlobalAgent({
          agentId,
          mcpServerViews,
        }),
      ],
      maxStepsPerRun: 0,
    };
  }

  // This only happens when we fetch the list version of the agent.
  if (!preFetchedDataSources) {
    return {
      ...udayAgent,
      status: "active",
      actions: [],
      maxStepsPerRun: MAX_STEPS_USE_PER_RUN_LIMIT,
    };
  }

  const actions: MCPServerConfigurationType[] = [];

  actions.push(
    ..._getDefaultWebActionsForGlobalAgent({
      agentId,
      mcpServerViews,
    }),
    ..._getToolsetsToolsConfiguration({
      agentId,
      mcpServerViews,
    }),
    ..._getAgentRouterToolsConfiguration({
      agentId,
      mcpServerViews,
    })
  );

  if (hasAgentMemory) {
    actions.push({
      id: -1,
      sId: agentId + "-agent-memory",
      type: "mcp_server_configuration",
      name: "agent_memory" satisfies InternalMCPServerNameType,
      description: "The agent memory tool",
      mcpServerViewId: agentMemoryMCPServerView.sId,
      internalMCPServerId: agentMemoryMCPServerView.internalMCPServerId,
      dataSources: null,
      tables: null,
      childAgentId: null,
      additionalConfiguration: {},
      timeFrame: null,
      udayAppConfiguration: null,
      jsonSchema: null,
      secretName: null,
      udayProject: null,
    });
  }

  // Fix the action ids.
  actions.forEach((action, i) => {
    action.id = -i;
  });

  return {
    ...udayAgent,
    status: "active",
    actions,
    skills: [
      "discover_knowledge",
      "discover_skills",
      "frames",
      "skill-authoring",
      "go-deep",
      "mention_users",
      "plan_mode",
      "support",
    ],
    maxStepsPerRun: MAX_STEPS_USE_PER_RUN_LIMIT,
    omittedThinking: omittedThinking ?? false,
  };
}

export function shouldUseOpus(auth: Authenticator): boolean {
  const planCode = auth.plan()?.code ?? "";

  return isUdayCompanyPlan(planCode) || isEnterprisePlanPrefix(planCode);
}

export function _getUdayGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  let preferredModelConfiguration: ModelConfigurationType =
    DEEPSEEK_CHAT_MODEL_CONFIG;
  let preferredReasoningEffort: ReasoningEffort = "none";
  // Feature-flagged default-model overrides for the base Uday agent. The
  // plain default is DeepSeek; when the operator flags are set they take
  // precedence (Sonnet 5 wins over GPT 5.6 Luna when both are set, matching
  // the global_agents tests). Without this the flags threaded through
  // getGlobalAgents were dead parameters and the flagged defaults never
  // applied.
  if (args.preferSonnet5DefaultModel) {
    preferredModelConfiguration = CLAUDE_SONNET_5_DEFAULT_MODEL_CONFIG;
    preferredReasoningEffort = "medium";
  } else if (args.preferGpt56LunaDefaultModel) {
    preferredModelConfiguration = GPT_5_6_LUNA_MODEL_CONFIG;
    preferredReasoningEffort = "high";
  }
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY,
    name: "Uday",
    preferredModelConfiguration,
    preferredReasoningEffort,
  });
}

export function _getUdayHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_HIGH,
    name: "uday-high",
    preferredModelConfiguration: CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayHighOmittedGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_HIGH_OMITTED,
    name: "uday-high-omitted",
    preferredModelConfiguration: CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "high",
    omittedThinking: true,
  });
}

export function _getUdayOmittedGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OMITTED,
    name: "uday-omitted",
    preferredModelConfiguration: CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
    omittedThinking: true,
  });
}

export function _getUdayEdgeGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_EDGE,
    name: "uday-edge",
    preferredModelConfiguration: CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayAntGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT,
    name: "uday-ant",
    preferredModelConfiguration: CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayAntMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM,
    name: "uday-ant-medium",
    preferredModelConfiguration: CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayAntHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT_HIGH,
    name: "uday-ant-high",
    preferredModelConfiguration: CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayAntSonnetEdgeGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT_SONNET_EDGE,
    name: "uday-ant-sonnet-edge",
    preferredModelConfiguration: CLAUDE_SONNET_5_DEFAULT_MODEL_CONFIG,
  });
}

export function _getUdayAntSonnetEdgeLightGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT_SONNET_EDGE_LIGHT,
    name: "uday-ant-sonnet-edge-light",
    preferredModelConfiguration: CLAUDE_SONNET_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayHaikuGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_HAIKU,
    name: "uday-haiku",
    preferredModelConfiguration: CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayLightGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_LIGHT,
    name: "uday-light",
    preferredModelConfiguration: CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayLionelGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_LIONEL,
    name: "uday-lionel",
    preferredModelConfiguration: CLAUDE_FABLE_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayLionelMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_LIONEL_MEDIUM,
    name: "uday-lionel-medium",
    preferredModelConfiguration: CLAUDE_FABLE_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayLionelHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_LIONEL_HIGH,
    name: "uday-lionel-high",
    preferredModelConfiguration: CLAUDE_FABLE_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayKimiGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_KIMI,
    name: "uday-kimi",
    preferredModelConfiguration: FIREWORKS_KIMI_K3_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayKimiMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_KIMI_MEDIUM,
    name: "uday-kimi-medium",
    preferredModelConfiguration: FIREWORKS_KIMI_K3_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayKimiHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_KIMI_HIGH,
    name: "uday-kimi-high",
    preferredModelConfiguration: FIREWORKS_KIMI_K3_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayGlmGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GLM,
    name: "uday-glm",
    preferredModelConfiguration: FIREWORKS_GLM_5_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayGlmMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GLM_MEDIUM,
    name: "uday-glm-medium",
    preferredModelConfiguration: FIREWORKS_GLM_5_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayGlmHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GLM_HIGH,
    name: "uday-glm-high",
    preferredModelConfiguration: FIREWORKS_GLM_5_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayPistacheGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_PISTACHE,
    name: "uday-pistache",
    preferredModelConfiguration: FIREWORKS_GLM_5P2_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayPistacheMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_PISTACHE_MEDIUM,
    name: "uday-pistache-medium",
    preferredModelConfiguration: FIREWORKS_GLM_5P2_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayPistacheHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_PISTACHE_HIGH,
    name: "uday-pistache-high",
    preferredModelConfiguration: FIREWORKS_GLM_5P2_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayMinimaxGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_MINIMAX,
    name: "uday-minimax",
    preferredModelConfiguration: FIREWORKS_MINIMAX_M2P5_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayMinimaxMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_MINIMAX_MEDIUM,
    name: "uday-minimax-medium",
    preferredModelConfiguration: FIREWORKS_MINIMAX_M2P5_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayMinimaxHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_MINIMAX_HIGH,
    name: "uday-minimax-high",
    preferredModelConfiguration: FIREWORKS_MINIMAX_M2P5_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayDeepseekGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_DEEPSEEK,
    name: "uday-deepseek",
    preferredModelConfiguration: FIREWORKS_DEEPSEEK_V4_PRO_MODEL_CONFIG,
    preferredReasoningEffort: "none",
  });
}

export function _getUdayMistralMediumNoneGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_MISTRAL_MEDIUM_NONE,
    name: "uday-mistral-medium-none",
    preferredModelConfiguration: MISTRAL_MEDIUM_3_5_MODEL_CONFIG,
    preferredReasoningEffort: "none",
  });
}

export function _getUdayMistralMediumHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_MISTRAL_MEDIUM_HIGH,
    name: "uday-mistral-medium-high",
    preferredModelConfiguration: MISTRAL_MEDIUM_3_5_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayGoogGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG,
    name: "uday-goog",
    preferredModelConfiguration: GEMINI_3_5_FLASH_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayGoogMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG_MEDIUM,
    name: "uday-goog-medium",
    preferredModelConfiguration: GEMINI_3_5_FLASH_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayGoogHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG_HIGH,
    name: "uday-goog-high",
    preferredModelConfiguration: GEMINI_3_5_FLASH_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayGoogLiteGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG_LITE,
    name: "uday-goog-lite",
    preferredModelConfiguration: GEMINI_3_1_FLASH_LITE_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayGoogProGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG_PRO,
    name: "uday-goog-pro",
    preferredModelConfiguration: GEMINI_3_1_PRO_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayGoogProMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG_PRO_MEDIUM,
    name: "uday-goog-pro-medium",
    preferredModelConfiguration: GEMINI_3_1_PRO_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayGoogProHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_GOOG_PRO_HIGH,
    name: "uday-goog-pro-high",
    preferredModelConfiguration: GEMINI_3_1_PRO_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayOaiGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI,
    name: "uday-oai",
    preferredModelConfiguration: GPT_5_6_SOL_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayOaiMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI_MEDIUM,
    name: "uday-oai-medium",
    preferredModelConfiguration: GPT_5_6_SOL_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayOaiHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI_HIGH,
    name: "uday-oai-high",
    preferredModelConfiguration: GPT_5_6_SOL_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayOaiLunaGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI_LUNA,
    name: "uday-oai-luna",
    preferredModelConfiguration: GPT_5_6_LUNA_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayOaiLunaMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_MEDIUM,
    name: "uday-oai-luna-medium",
    preferredModelConfiguration: GPT_5_6_LUNA_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayOaiLunaHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_HIGH,
    name: "uday-oai-luna-high",
    preferredModelConfiguration: GPT_5_6_LUNA_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

export function _getUdayOaiNanoHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_OAI_NANO_HIGH,
    name: "uday-oai-nano-high",
    preferredModelConfiguration: GPT_5_4_NANO_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

// ---------------------------------------------------------------------------
// Retired uday-* global agents.
//
// These agents are listed in RETIRED_GLOBAL_AGENTS_SID (see global_agents.ts)
// and no longer appear in the default agent list. They remain callable so
// past conversations and explicit sId lookups keep resolving. Do not add new
// agents here; this section is for agents on their way out.
// ---------------------------------------------------------------------------

export function _getUdayAntMediumOmittedGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM_OMITTED,
    name: "uday-ant-medium-omitted",
    preferredModelConfiguration: CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
    omittedThinking: true,
  });
}

export function _getUdayAntHighOmittedGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_ANT_HIGH_OMITTED,
    name: "uday-ant-high-omitted",
    preferredModelConfiguration: CLAUDE_OPUS_5_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "high",
    omittedThinking: true,
  });
}

export function _getUdayQuickGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_QUICK,
    name: "uday-quick",
    preferredModelConfiguration: GEMINI_3_5_FLASH_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayQuickMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_QUICK_MEDIUM,
    name: "uday-quick-medium",
    preferredModelConfiguration: GEMINI_3_5_FLASH_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayNextGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  const customModel = CUSTOM_MODEL_CONFIGS[0];
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_NEXT,
    name: "uday-next",
    preferredModelConfiguration:
      customModel ?? CLAUDE_OPUS_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "light",
  });
}

export function _getUdayNextMediumGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  const customModel = CUSTOM_MODEL_CONFIGS[0];
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_NEXT_MEDIUM,
    name: "uday-next-medium",
    preferredModelConfiguration:
      customModel ?? CLAUDE_OPUS_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "medium",
  });
}

export function _getUdayNextHighGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs
): AgentConfigurationType | null {
  const customModel = CUSTOM_MODEL_CONFIGS[0];
  return _getUdayLikeGlobalAgent(auth, args, {
    agentId: GLOBAL_AGENTS_SID.UDAY_NEXT_HIGH,
    name: "uday-next-high",
    preferredModelConfiguration:
      customModel ?? CLAUDE_OPUS_4_6_DEFAULT_MODEL_CONFIG,
    preferredReasoningEffort: "high",
  });
}

// Formerly custom-model uday-* global agents (sundae, pistache, chalom).
// Their eval models were removed from the infra custom-models config (GCS), so
// they no longer resolve to a custom model. They remain callable for past
// conversations via a concrete fallback model and are listed in
// RETIRED_GLOBAL_AGENTS_SID (see global_agents.ts). We may revive them as
// custom-model agents in the future by moving them back into
// CUSTOM_MODEL_UDAY_GLOBAL_AGENT_CONFIGS.
type RetiredUdayGlobalAgentConfig = {
  name: string;
  preferredReasoningEffort: ReasoningEffort;
};

const RETIRED_UDAY_GLOBAL_AGENT_CONFIGS = new Map<
  GLOBAL_AGENTS_SID,
  RetiredUdayGlobalAgentConfig
>([
  [
    GLOBAL_AGENTS_SID.UDAY_SUNDAE,
    { name: "uday-sundae", preferredReasoningEffort: "light" },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_SUNDAE_MEDIUM,
    { name: "uday-sundae-medium", preferredReasoningEffort: "medium" },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_SUNDAE_HIGH,
    { name: "uday-sundae-high", preferredReasoningEffort: "high" },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_CHALOM,
    { name: "uday-chalom", preferredReasoningEffort: "light" },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_CHALOM_MEDIUM,
    { name: "uday-chalom-medium", preferredReasoningEffort: "medium" },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_CHALOM_HIGH,
    { name: "uday-chalom-high", preferredReasoningEffort: "high" },
  ],
]);

export function _getRetiredUdayLikeGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs,
  agentId: GLOBAL_AGENTS_SID
): AgentConfigurationType | null {
  const config = RETIRED_UDAY_GLOBAL_AGENT_CONFIGS.get(agentId);

  if (!config) {
    return null;
  }

  return _getUdayLikeGlobalAgent(auth, args, {
    agentId,
    name: config.name,
    preferredModelConfiguration: GPT_5_5_MODEL_CONFIG,
    preferredReasoningEffort: config.preferredReasoningEffort,
  });
}

// ---------------------------------------------------------------------------
// Active custom-model uday-* global agents.
// ---------------------------------------------------------------------------

type CustomModelUdayGlobalAgentConfig = {
  name: string;
  customModelIndex: number;
  preferredReasoningEffort: ReasoningEffort;
};

// `customModelIndex` is a position into `CUSTOM_MODEL_CONFIGS`, which is generated
// at build time from the infra custom-models config (GCS). It must stay in sync with
// the ordering of models in that config: shifting the array silently rebinds agents.
export const CUSTOM_MODEL_UDAY_GLOBAL_AGENT_CONFIGS = new Map<
  GLOBAL_AGENTS_SID,
  CustomModelUdayGlobalAgentConfig
>([
  [
    GLOBAL_AGENTS_SID.UDAY_NEXT,
    {
      name: "uday-next",
      customModelIndex: 0,
      preferredReasoningEffort: "light",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_NEXT_MEDIUM,
    {
      name: "uday-next-medium",
      customModelIndex: 0,
      preferredReasoningEffort: "medium",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_NEXT_HIGH,
    {
      name: "uday-next-high",
      customModelIndex: 0,
      preferredReasoningEffort: "high",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_CHAWI,
    {
      name: "uday-chawi",
      customModelIndex: 0,
      preferredReasoningEffort: "light",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_CHAWI_MEDIUM,
    {
      name: "uday-chawi-medium",
      customModelIndex: 0,
      preferredReasoningEffort: "medium",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_CHAWI_HIGH,
    {
      name: "uday-chawi-high",
      customModelIndex: 0,
      preferredReasoningEffort: "high",
    },
  ],
  // Index 2 is the eval model with displayName "Soupinou" in the infra
  // custom-models config.
  [
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU,
    {
      name: "uday-soupinou",
      customModelIndex: 2,
      preferredReasoningEffort: "light",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU_MEDIUM,
    {
      name: "uday-soupinou-medium",
      customModelIndex: 2,
      preferredReasoningEffort: "medium",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU_HIGH,
    {
      name: "uday-soupinou-high",
      customModelIndex: 2,
      preferredReasoningEffort: "high",
    },
  ],
  [
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU_NONE,
    {
      name: "uday-soupinou-none",
      customModelIndex: 2,
      preferredReasoningEffort: "none",
    },
  ],
]);

export function getCustomModelUdayGlobalAgentIndex(
  agentId: GLOBAL_AGENTS_SID
): number | null {
  return (
    CUSTOM_MODEL_UDAY_GLOBAL_AGENT_CONFIGS.get(agentId)?.customModelIndex ??
    null
  );
}

export function _getCustomModelUdayLikeGlobalAgent(
  auth: Authenticator,
  args: UdayLikeGlobalAgentArgs,
  agentId: GLOBAL_AGENTS_SID
): AgentConfigurationType | null {
  const config = CUSTOM_MODEL_UDAY_GLOBAL_AGENT_CONFIGS.get(agentId);

  if (!config) {
    return null;
  }

  return _getUdayLikeGlobalAgent(auth, args, {
    agentId,
    name: config.name,
    preferredModelConfiguration:
      CUSTOM_MODEL_CONFIGS[config.customModelIndex] ?? null,
    preferredReasoningEffort: config.preferredReasoningEffort,
    requiredPreferredModelConfiguration: true,
  });
}

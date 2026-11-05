import { getFavoriteStates } from "@app/lib/api/assistant/get_favorite_states";
import { _getAnalystGlobalAgent } from "@app/lib/api/assistant/global_agents/configurations/analyst";
import {
  _getClaude3_7GlobalAgent,
  _getClaude3GlobalAgent,
  _getClaude3HaikuGlobalAgent,
  _getClaude3OpusGlobalAgent,
  _getClaude4_5HaikuGlobalAgent,
  _getClaude4_5SonnetGlobalAgent,
  _getClaude4SonnetGlobalAgent,
  _getClaude5SonnetGlobalAgent,
} from "@app/lib/api/assistant/global_agents/configurations/anthropic";
import { _getGeminiProGlobalAgent } from "@app/lib/api/assistant/global_agents/configurations/google";
import { _getHelperGlobalAgent } from "@app/lib/api/assistant/global_agents/configurations/helper";
import {
  _getMistralLargeGlobalAgent,
  _getMistralMediumGlobalAgent,
  _getMistralSmallGlobalAgent,
} from "@app/lib/api/assistant/global_agents/configurations/mistral";
import {
  _getGPT4GlobalAgent,
  _getGPT5GlobalAgent,
  _getGPT5MiniGlobalAgent,
  _getGPT5NanoGlobalAgent,
  _getGPT5ThinkingGlobalAgent,
  _getGPT35TurboGlobalAgent,
  _getO1GlobalAgent,
  _getO1HighReasoningGlobalAgent,
  _getO1MiniGlobalAgent,
  _getO3GlobalAgent,
  _getO3MiniGlobalAgent,
} from "@app/lib/api/assistant/global_agents/configurations/openai";
import {
  _getGithubGlobalAgent,
  _getGoogleDriveGlobalAgent,
  _getIntercomGlobalAgent,
  _getNotionGlobalAgent,
  _getSlackGlobalAgent,
} from "@app/lib/api/assistant/global_agents/configurations/retired_managed";
import {
  _getArchivedBrowserSummaryAgent,
  _getDeepDiveGlobalAgent,
  _getPlanningAgent,
  _getUdayTaskGlobalAgent,
} from "@app/lib/api/assistant/global_agents/configurations/uday/deep-dive";
import { _getNoopAgent } from "@app/lib/api/assistant/global_agents/configurations/uday/noop";
import { _getReinforcementGlobalAgent } from "@app/lib/api/assistant/global_agents/configurations/uday/reinforcement";
import { _getSidekickGlobalAgent } from "@app/lib/api/assistant/global_agents/configurations/uday/sidekick";
import {
  _getCustomModelUdayLikeGlobalAgent,
  _getRetiredUdayLikeGlobalAgent,
  _getUdayAntGlobalAgent,
  _getUdayAntHighGlobalAgent,
  _getUdayAntHighOmittedGlobalAgent,
  _getUdayAntMediumGlobalAgent,
  _getUdayAntMediumOmittedGlobalAgent,
  _getUdayAntSonnetEdgeGlobalAgent,
  _getUdayAntSonnetEdgeLightGlobalAgent,
  _getUdayDeepseekGlobalAgent,
  _getUdayEdgeGlobalAgent,
  _getUdayGlmGlobalAgent,
  _getUdayGlmHighGlobalAgent,
  _getUdayGlmMediumGlobalAgent,
  _getUdayGlobalAgent,
  _getUdayGoogGlobalAgent,
  _getUdayGoogHighGlobalAgent,
  _getUdayGoogLiteGlobalAgent,
  _getUdayGoogMediumGlobalAgent,
  _getUdayGoogProGlobalAgent,
  _getUdayGoogProHighGlobalAgent,
  _getUdayGoogProMediumGlobalAgent,
  _getUdayHaikuGlobalAgent,
  _getUdayHighGlobalAgent,
  _getUdayHighOmittedGlobalAgent,
  _getUdayKimiGlobalAgent,
  _getUdayKimiHighGlobalAgent,
  _getUdayKimiMediumGlobalAgent,
  _getUdayLightGlobalAgent,
  _getUdayLionelGlobalAgent,
  _getUdayLionelHighGlobalAgent,
  _getUdayLionelMediumGlobalAgent,
  _getUdayMinimaxGlobalAgent,
  _getUdayMinimaxHighGlobalAgent,
  _getUdayMinimaxMediumGlobalAgent,
  _getUdayMistralMediumHighGlobalAgent,
  _getUdayMistralMediumNoneGlobalAgent,
  _getUdayNextGlobalAgent,
  _getUdayNextHighGlobalAgent,
  _getUdayNextMediumGlobalAgent,
  _getUdayOaiGlobalAgent,
  _getUdayOaiHighGlobalAgent,
  _getUdayOaiLunaGlobalAgent,
  _getUdayOaiLunaHighGlobalAgent,
  _getUdayOaiLunaMediumGlobalAgent,
  _getUdayOaiMediumGlobalAgent,
  _getUdayOaiNanoHighGlobalAgent,
  _getUdayOmittedGlobalAgent,
  _getUdayPistacheGlobalAgent,
  _getUdayPistacheHighGlobalAgent,
  _getUdayPistacheMediumGlobalAgent,
  _getUdayQuickGlobalAgent,
  _getUdayQuickMediumGlobalAgent,
  getCustomModelUdayGlobalAgentIndex,
} from "@app/lib/api/assistant/global_agents/configurations/uday/uday";
import { isDeepDiveDisabledByAdmin } from "@app/lib/api/assistant/global_agents/configurations/uday/utils";
import { canRoleSeeGlobalAgent } from "@app/lib/api/assistant/global_agents/global_agent_metadata";
import {
  buildSidekickContext,
  type SidekickContext,
} from "@app/lib/api/assistant/global_agents/sidekick_context";
import type {
  MCPServerViewsForGlobalAgentsMap,
  PrefetchedDataSourcesType,
} from "@app/lib/api/assistant/global_agents/tools";
import {
  getDataSourcesAndWorkspaceIdForGlobalAgents,
  getMCPServerViewsForGlobalAgents,
} from "@app/lib/api/assistant/global_agents/tools";
import { isProviderWhitelistedForAuth } from "@app/lib/api/assistant/models";
import type { Authenticator } from "@app/lib/auth";
import { getFeatureFlags } from "@app/lib/auth";
import { GlobalAgentSettingsModel } from "@app/lib/models/agent/agent";
import { KillSwitchResource } from "@app/lib/resources/kill_switch_resource";
import type {
  AgentConfigurationType,
  AgentFetchVariant,
  GlobalAgentContext,
  GlobalAgentStatus,
} from "@app/types/assistant/agent";
import {
  GLOBAL_AGENTS_SID,
  isGlobalAgentId,
} from "@app/types/assistant/assistant";
import { CUSTOM_MODEL_CONFIGS } from "@app/types/assistant/models/custom_models.generated";
import type { ModelProviderIdType } from "@app/types/assistant/models/types";
import {
  isComputerFeatureEnabled,
  type WhitelistableFeature,
} from "@app/types/shared/feature_flags";
import { isWorkspaceAnalyticsEnabled } from "@app/types/user";

function getGlobalAgent({
  auth,
  sId,
  preFetchedDataSources,
  globalAgentSettings,
  mcpServerViews,
  sidekickContext,
  hasDeepDive,
  hasSandbox,
  globalAgentContext,
  excludeProviders,
  preferGpt56LunaDefaultModel,
  preferSonnet5DefaultModel,
  featureFlags,
}: {
  auth: Authenticator;
  sId: string | number;
  preFetchedDataSources: PrefetchedDataSourcesType | null;
  globalAgentSettings: GlobalAgentSettingsModel[];
  mcpServerViews: MCPServerViewsForGlobalAgentsMap;
  sidekickContext: SidekickContext | null;
  hasDeepDive: boolean;
  hasSandbox: boolean;
  globalAgentContext?: GlobalAgentContext;
  excludeProviders: ReadonlySet<ModelProviderIdType>;
  preferGpt56LunaDefaultModel: boolean;
  preferSonnet5DefaultModel: boolean;
  featureFlags: WhitelistableFeature[];
}): AgentConfigurationType | null {
  const settings =
    globalAgentSettings.find((settings) => settings.agentId === sId) ?? null;

  let agentConfiguration: AgentConfigurationType | null = null;

  switch (sId) {
    case GLOBAL_AGENTS_SID.HELPER:
      agentConfiguration = _getHelperGlobalAgent({
        auth,
        featureFlags,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GPT35_TURBO:
      agentConfiguration = _getGPT35TurboGlobalAgent({
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GPT4:
      agentConfiguration = _getGPT4GlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GPT5:
      agentConfiguration = _getGPT5GlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GPT5_NANO:
      agentConfiguration = _getGPT5NanoGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GPT5_MINI:
      agentConfiguration = _getGPT5MiniGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GPT5_THINKING:
      agentConfiguration = _getGPT5ThinkingGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.O1:
      agentConfiguration = _getO1GlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.O1_MINI:
      agentConfiguration = _getO1MiniGlobalAgent({ auth, settings });
      break;
    case GLOBAL_AGENTS_SID.O1_HIGH_REASONING:
      agentConfiguration = _getO1HighReasoningGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.O3_MINI:
      agentConfiguration = _getO3MiniGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.O3:
      agentConfiguration = _getO3GlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_5_SONNET:
      agentConfiguration = _getClaude5SonnetGlobalAgent({
        auth,
        settings,
        mcpServerViews,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_4_5_SONNET:
      agentConfiguration = _getClaude4_5SonnetGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_4_5_HAIKU:
      agentConfiguration = _getClaude4_5HaikuGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_4_SONNET:
      agentConfiguration = _getClaude4SonnetGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_3_OPUS:
      agentConfiguration = _getClaude3OpusGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_3_SONNET:
      agentConfiguration = _getClaude3GlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_3_HAIKU:
      agentConfiguration = _getClaude3HaikuGlobalAgent({
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.CLAUDE_3_7_SONNET:
      agentConfiguration = _getClaude3_7GlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.MISTRAL_LARGE:
      agentConfiguration = _getMistralLargeGlobalAgent({
        settings,
        auth,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.MISTRAL_MEDIUM:
      agentConfiguration = _getMistralMediumGlobalAgent({
        settings,
        auth,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.MISTRAL_SMALL:
      agentConfiguration = _getMistralSmallGlobalAgent({
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.GEMINI_PRO:
      agentConfiguration = _getGeminiProGlobalAgent({
        auth,
        settings,
        mcpServerViews,
      });
      break;
    case GLOBAL_AGENTS_SID.SLACK:
      agentConfiguration = _getSlackGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.GOOGLE_DRIVE:
      agentConfiguration = _getGoogleDriveGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.NOTION:
      agentConfiguration = _getNotionGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.GITHUB:
      agentConfiguration = _getGithubGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.INTERCOM:
      agentConfiguration = _getIntercomGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY:
      agentConfiguration = _getUdayGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
        globalAgentContext,
        excludeProviders,
        preferGpt56LunaDefaultModel,
        preferSonnet5DefaultModel,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_HIGH:
      agentConfiguration = _getUdayHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
        globalAgentContext,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OMITTED:
      agentConfiguration = _getUdayOmittedGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
        globalAgentContext,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_HIGH_OMITTED:
      agentConfiguration = _getUdayHighOmittedGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
        globalAgentContext,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_EDGE:
      agentConfiguration = _getUdayEdgeGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT:
      agentConfiguration = _getUdayAntGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM:
      agentConfiguration = _getUdayAntMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT_HIGH:
      agentConfiguration = _getUdayAntHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM_OMITTED:
      agentConfiguration = _getUdayAntMediumOmittedGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT_HIGH_OMITTED:
      agentConfiguration = _getUdayAntHighOmittedGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT_SONNET_EDGE:
      agentConfiguration = _getUdayAntSonnetEdgeGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_ANT_SONNET_EDGE_LIGHT:
      agentConfiguration = _getUdayAntSonnetEdgeLightGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_HAIKU:
      agentConfiguration = _getUdayHaikuGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_LIGHT:
      agentConfiguration = _getUdayLightGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_KIMI:
      agentConfiguration = _getUdayKimiGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_KIMI_MEDIUM:
      agentConfiguration = _getUdayKimiMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_KIMI_HIGH:
      agentConfiguration = _getUdayKimiHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GLM:
      agentConfiguration = _getUdayGlmGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GLM_MEDIUM:
      agentConfiguration = _getUdayGlmMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GLM_HIGH:
      agentConfiguration = _getUdayGlmHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_PISTACHE:
      agentConfiguration = _getUdayPistacheGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_PISTACHE_MEDIUM:
      agentConfiguration = _getUdayPistacheMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_PISTACHE_HIGH:
      agentConfiguration = _getUdayPistacheHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_MINIMAX:
      agentConfiguration = _getUdayMinimaxGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_MINIMAX_MEDIUM:
      agentConfiguration = _getUdayMinimaxMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_MINIMAX_HIGH:
      agentConfiguration = _getUdayMinimaxHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_DEEPSEEK:
      agentConfiguration = _getUdayDeepseekGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_MISTRAL_MEDIUM_NONE:
      agentConfiguration = _getUdayMistralMediumNoneGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_MISTRAL_MEDIUM_HIGH:
      agentConfiguration = _getUdayMistralMediumHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_QUICK:
      agentConfiguration = _getUdayQuickGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI:
      agentConfiguration = _getUdayOaiGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI_MEDIUM:
      agentConfiguration = _getUdayOaiMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI_HIGH:
      agentConfiguration = _getUdayOaiHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI_LUNA:
      agentConfiguration = _getUdayOaiLunaGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_MEDIUM:
      agentConfiguration = _getUdayOaiLunaMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_HIGH:
      agentConfiguration = _getUdayOaiLunaHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_OAI_NANO_HIGH:
      agentConfiguration = _getUdayOaiNanoHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG:
      agentConfiguration = _getUdayGoogGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG_MEDIUM:
      agentConfiguration = _getUdayGoogMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG_HIGH:
      agentConfiguration = _getUdayGoogHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG_LITE:
      agentConfiguration = _getUdayGoogLiteGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG_PRO:
      agentConfiguration = _getUdayGoogProGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG_PRO_MEDIUM:
      agentConfiguration = _getUdayGoogProMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_GOOG_PRO_HIGH:
      agentConfiguration = _getUdayGoogProHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_QUICK_MEDIUM:
      agentConfiguration = _getUdayQuickMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_NEXT:
      agentConfiguration = _getUdayNextGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_NEXT_MEDIUM:
      agentConfiguration = _getUdayNextMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_NEXT_HIGH:
      agentConfiguration = _getUdayNextHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_LIONEL:
      agentConfiguration = _getUdayLionelGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_LIONEL_MEDIUM:
      agentConfiguration = _getUdayLionelMediumGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_LIONEL_HIGH:
      agentConfiguration = _getUdayLionelHighGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasDeepDive,
        featureFlags,
      });
      break;
    // Active custom-model uday-* agents.
    case GLOBAL_AGENTS_SID.UDAY_CHAWI:
    case GLOBAL_AGENTS_SID.UDAY_CHAWI_MEDIUM:
    case GLOBAL_AGENTS_SID.UDAY_CHAWI_HIGH:
    case GLOBAL_AGENTS_SID.UDAY_SOUPINOU:
    case GLOBAL_AGENTS_SID.UDAY_SOUPINOU_MEDIUM:
    case GLOBAL_AGENTS_SID.UDAY_SOUPINOU_HIGH:
    case GLOBAL_AGENTS_SID.UDAY_SOUPINOU_NONE:
      agentConfiguration = _getCustomModelUdayLikeGlobalAgent(
        auth,
        {
          settings,
          preFetchedDataSources,
          mcpServerViews,
          hasDeepDive,
          featureFlags,
        },
        sId
      );
      break;
    // Retired custom-model uday-* agents: their eval models were removed from
    // the infra config, so they resolve to a fallback model for past
    // conversations only (see RETIRED_GLOBAL_AGENTS_SID).
    case GLOBAL_AGENTS_SID.UDAY_SUNDAE:
    case GLOBAL_AGENTS_SID.UDAY_SUNDAE_MEDIUM:
    case GLOBAL_AGENTS_SID.UDAY_SUNDAE_HIGH:
    case GLOBAL_AGENTS_SID.UDAY_CHALOM:
    case GLOBAL_AGENTS_SID.UDAY_CHALOM_MEDIUM:
    case GLOBAL_AGENTS_SID.UDAY_CHALOM_HIGH:
      agentConfiguration = _getRetiredUdayLikeGlobalAgent(
        auth,
        {
          settings,
          preFetchedDataSources,
          mcpServerViews,
          hasDeepDive,
          featureFlags,
        },
        sId
      );
      break;
    case GLOBAL_AGENTS_SID.DEEP_DIVE:
      agentConfiguration = _getDeepDiveGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        hasSandbox,
        excludeProviders,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_TASK:
      agentConfiguration = _getUdayTaskGlobalAgent(auth, {
        settings,
        preFetchedDataSources,
        mcpServerViews,
        excludeProviders,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.UDAY_BROWSER_SUMMARY:
      agentConfiguration = _getArchivedBrowserSummaryAgent();
      break;
    case GLOBAL_AGENTS_SID.UDAY_PLANNING:
      agentConfiguration = _getPlanningAgent(auth, {
        settings,
        excludeProviders,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.SIDEKICK:
      agentConfiguration = _getSidekickGlobalAgent(auth, {
        sidekickContext,
        preFetchedDataSources,
        mcpServerViews,
        globalAgentContext,
        featureFlags,
      });
      break;
    case GLOBAL_AGENTS_SID.REINFORCEMENT:
      agentConfiguration = _getReinforcementGlobalAgent();
      break;
    case GLOBAL_AGENTS_SID.ANALYST:
      agentConfiguration = _getAnalystGlobalAgent({ auth, featureFlags });
      break;
    case GLOBAL_AGENTS_SID.NOOP:
      agentConfiguration = _getNoopAgent();
      break;
    default:
      return null;
  }

  // TODO(2025-10-20 flav): Remove once SDK JS does not rely on it anymore.
  if (agentConfiguration) {
    agentConfiguration.visualizationEnabled = false;
  }

  return agentConfiguration;
}

// This is the list of global agents that we want to support in past conversations but we don't want
// to be accessible to users moving forward.
const RETIRED_GLOBAL_AGENTS_SID = [
  GLOBAL_AGENTS_SID.CLAUDE_4_5_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_4_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_3_7_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_3_HAIKU,
  GLOBAL_AGENTS_SID.CLAUDE_3_OPUS,
  GLOBAL_AGENTS_SID.CLAUDE_3_SONNET,
  GLOBAL_AGENTS_SID.GITHUB,
  GLOBAL_AGENTS_SID.GOOGLE_DRIVE,
  GLOBAL_AGENTS_SID.GPT35_TURBO,
  GLOBAL_AGENTS_SID.INTERCOM,
  GLOBAL_AGENTS_SID.MISTRAL_MEDIUM,
  GLOBAL_AGENTS_SID.MISTRAL_SMALL,
  GLOBAL_AGENTS_SID.NOTION,
  GLOBAL_AGENTS_SID.O1,
  GLOBAL_AGENTS_SID.O1_HIGH_REASONING,
  GLOBAL_AGENTS_SID.O1_MINI,
  GLOBAL_AGENTS_SID.O3,
  GLOBAL_AGENTS_SID.O3_MINI,
  GLOBAL_AGENTS_SID.GPT4,
  GLOBAL_AGENTS_SID.SLACK,
  // Hidden helper sub-agent, only invoked via run_agent by deep-dive
  GLOBAL_AGENTS_SID.UDAY_TASK,
  GLOBAL_AGENTS_SID.UDAY_BROWSER_SUMMARY,
  GLOBAL_AGENTS_SID.UDAY_PLANNING,
  GLOBAL_AGENTS_SID.UDAY_NEXT,
  GLOBAL_AGENTS_SID.UDAY_NEXT_MEDIUM,
  GLOBAL_AGENTS_SID.UDAY_NEXT_HIGH,
  GLOBAL_AGENTS_SID.UDAY_QUICK,
  GLOBAL_AGENTS_SID.UDAY_QUICK_MEDIUM,
  GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM_OMITTED,
  GLOBAL_AGENTS_SID.UDAY_ANT_HIGH_OMITTED,
  // Custom-model default-agent variants whose eval models were removed from the infra
  // config. Kept callable for past conversations; may be revived in the future.
  GLOBAL_AGENTS_SID.UDAY_SUNDAE,
  GLOBAL_AGENTS_SID.UDAY_SUNDAE_MEDIUM,
  GLOBAL_AGENTS_SID.UDAY_SUNDAE_HIGH,
  GLOBAL_AGENTS_SID.UDAY_CHALOM,
  GLOBAL_AGENTS_SID.UDAY_CHALOM_MEDIUM,
  GLOBAL_AGENTS_SID.UDAY_CHALOM_HIGH,
];

// Retired global agents remain resolvable internally (to keep past conversations running) but
// must not be surfaced to users/integrations. `getGlobalAgents` already filters them out of list
// views; callers that fetch a specific agent by sId should use this to gate the public response.
export function isRetiredGlobalAgent(sId: string): boolean {
  return isGlobalAgentId(sId) && RETIRED_GLOBAL_AGENTS_SID.includes(sId);
}

const MODEL_ONLY_GLOBAL_AGENTS_SID: readonly GLOBAL_AGENTS_SID[] = [
  GLOBAL_AGENTS_SID.GPT35_TURBO,
  GLOBAL_AGENTS_SID.GPT4,
  GLOBAL_AGENTS_SID.GPT5,
  GLOBAL_AGENTS_SID.GPT5_THINKING,
  GLOBAL_AGENTS_SID.GPT5_NANO,
  GLOBAL_AGENTS_SID.GPT5_MINI,
  GLOBAL_AGENTS_SID.O1,
  GLOBAL_AGENTS_SID.O1_MINI,
  GLOBAL_AGENTS_SID.O1_HIGH_REASONING,
  GLOBAL_AGENTS_SID.O3_MINI,
  GLOBAL_AGENTS_SID.O3,
  GLOBAL_AGENTS_SID.CLAUDE_5_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_4_5_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_4_5_HAIKU,
  GLOBAL_AGENTS_SID.CLAUDE_4_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_3_OPUS,
  GLOBAL_AGENTS_SID.CLAUDE_3_SONNET,
  GLOBAL_AGENTS_SID.CLAUDE_3_HAIKU,
  GLOBAL_AGENTS_SID.CLAUDE_3_7_SONNET,
  GLOBAL_AGENTS_SID.MISTRAL_LARGE,
  GLOBAL_AGENTS_SID.MISTRAL_MEDIUM,
  GLOBAL_AGENTS_SID.MISTRAL_SMALL,
  GLOBAL_AGENTS_SID.GEMINI_PRO,
];

function getCustomModelIndexForGlobalAgent(sId: string): number | null {
  if (!isGlobalAgentId(sId)) {
    return null;
  }

  return getCustomModelUdayGlobalAgentIndex(sId);
}

export async function getGlobalAgents(
  auth: Authenticator,
  agentIds?: string[],
  variant: AgentFetchVariant = "full",
  options?: { globalAgentContext?: GlobalAgentContext }
): Promise<AgentConfigurationType[]> {
  if (agentIds !== undefined && agentIds.some((sId) => !isGlobalAgentId(sId))) {
    throw new Error("Invalid agentIds.");
  }

  if (agentIds !== undefined && agentIds.length === 0) {
    return [];
  }

  const owner = auth.getNonNullableWorkspace();

  const plan = auth.plan();
  if (!plan) {
    throw new Error("Unexpected `auth` without `plan`.");
  }

  const [
    isDeepDiveDisabled,
    isUdayAgentsFallback,
    preFetchedDataSources,
    globalAgentSettings,
    mcpServerViews,
  ] = await Promise.all([
    isDeepDiveDisabledByAdmin(auth),
    KillSwitchResource.isKillSwitchEnabled("global_uday_agents_fallback"),
    variant === "full"
      ? getDataSourcesAndWorkspaceIdForGlobalAgents(auth)
      : null,
    GlobalAgentSettingsModel.findAll({
      where: { workspaceId: owner.id },
    }),
    getMCPServerViewsForGlobalAgents(auth, variant),
  ]);

  const excludeProviders: ReadonlySet<ModelProviderIdType> =
    isUdayAgentsFallback
      ? new Set<ModelProviderIdType>(["anthropic"])
      : new Set<ModelProviderIdType>();

  // If agentIds have been passed we fetch those. Otherwise we fetch them all, removing the retired
  // one (which will remove these models from the list of default agents in the product + list of
  // user agents).
  let agentsIdsToFetch =
    agentIds ??
    Object.values(GLOBAL_AGENTS_SID)
      .filter((sId) => !RETIRED_GLOBAL_AGENTS_SID.includes(sId))
      // We only want to fetch sidekick global agents if explicitly requested.
      .filter((sId) => sId !== GLOBAL_AGENTS_SID.SIDEKICK)
      // The reinforcement agent is never called directly, it is only used as a
      // placeholder when building reinforcement conversations.
      .filter((sId) => sId !== GLOBAL_AGENTS_SID.REINFORCEMENT);

  const flags = await getFeatureFlags(auth);

  if (!isWorkspaceAnalyticsEnabled(owner)) {
    agentsIdsToFetch = agentsIdsToFetch.filter(
      (sId) => sId !== GLOBAL_AGENTS_SID.ANALYST
    );
  }

  if (agentIds === undefined && flags.includes("models_picker")) {
    agentsIdsToFetch = agentsIdsToFetch.filter(
      (sId) =>
        !isGlobalAgentId(sId) || !MODEL_ONLY_GLOBAL_AGENTS_SID.includes(sId)
    );
  }
  const UDAY_INTERNAL_AGENTS: readonly GLOBAL_AGENTS_SID[] = [
    GLOBAL_AGENTS_SID.UDAY_HIGH,
    GLOBAL_AGENTS_SID.UDAY_OMITTED,
    GLOBAL_AGENTS_SID.UDAY_HIGH_OMITTED,
    GLOBAL_AGENTS_SID.UDAY_ANT,
    GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_ANT_HIGH,
    GLOBAL_AGENTS_SID.UDAY_ANT_MEDIUM_OMITTED,
    GLOBAL_AGENTS_SID.UDAY_ANT_HIGH_OMITTED,
    GLOBAL_AGENTS_SID.UDAY_ANT_SONNET_EDGE,
    GLOBAL_AGENTS_SID.UDAY_ANT_SONNET_EDGE_LIGHT,
    GLOBAL_AGENTS_SID.UDAY_HAIKU,
    GLOBAL_AGENTS_SID.UDAY_LIGHT,
    GLOBAL_AGENTS_SID.UDAY_EDGE,
    GLOBAL_AGENTS_SID.UDAY_KIMI,
    GLOBAL_AGENTS_SID.UDAY_KIMI_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_KIMI_HIGH,
    GLOBAL_AGENTS_SID.UDAY_GLM,
    GLOBAL_AGENTS_SID.UDAY_GLM_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_GLM_HIGH,
    GLOBAL_AGENTS_SID.UDAY_MINIMAX,
    GLOBAL_AGENTS_SID.UDAY_MINIMAX_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_MINIMAX_HIGH,
    GLOBAL_AGENTS_SID.UDAY_DEEPSEEK,
    GLOBAL_AGENTS_SID.UDAY_MISTRAL_MEDIUM_NONE,
    GLOBAL_AGENTS_SID.UDAY_MISTRAL_MEDIUM_HIGH,
    GLOBAL_AGENTS_SID.UDAY_QUICK,
    GLOBAL_AGENTS_SID.UDAY_QUICK_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_OAI,
    GLOBAL_AGENTS_SID.UDAY_OAI_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_OAI_HIGH,
    GLOBAL_AGENTS_SID.UDAY_OAI_LUNA,
    GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_HIGH,
    GLOBAL_AGENTS_SID.UDAY_OAI_NANO_HIGH,
    GLOBAL_AGENTS_SID.UDAY_GOOG,
    GLOBAL_AGENTS_SID.UDAY_GOOG_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_GOOG_HIGH,
    GLOBAL_AGENTS_SID.UDAY_GOOG_LITE,
    GLOBAL_AGENTS_SID.UDAY_GOOG_PRO,
    GLOBAL_AGENTS_SID.UDAY_GOOG_PRO_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_GOOG_PRO_HIGH,
    GLOBAL_AGENTS_SID.UDAY_NEXT,
    GLOBAL_AGENTS_SID.UDAY_NEXT_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_NEXT_HIGH,
    GLOBAL_AGENTS_SID.UDAY_CHAWI,
    GLOBAL_AGENTS_SID.UDAY_CHAWI_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_CHAWI_HIGH,
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU,
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU_HIGH,
    GLOBAL_AGENTS_SID.UDAY_SOUPINOU_NONE,
    GLOBAL_AGENTS_SID.UDAY_SUNDAE,
    GLOBAL_AGENTS_SID.UDAY_SUNDAE_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_SUNDAE_HIGH,
    GLOBAL_AGENTS_SID.UDAY_PISTACHE,
    GLOBAL_AGENTS_SID.UDAY_PISTACHE_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_PISTACHE_HIGH,
    GLOBAL_AGENTS_SID.UDAY_CHALOM,
    GLOBAL_AGENTS_SID.UDAY_CHALOM_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_CHALOM_HIGH,
    GLOBAL_AGENTS_SID.UDAY_LIONEL,
    GLOBAL_AGENTS_SID.UDAY_LIONEL_MEDIUM,
    GLOBAL_AGENTS_SID.UDAY_LIONEL_HIGH,
    GLOBAL_AGENTS_SID.NOOP,
  ];
  if (!flags.includes("uday_internal_global_agents")) {
    agentsIdsToFetch = agentsIdsToFetch.filter(
      (sId) => !isGlobalAgentId(sId) || !UDAY_INTERNAL_AGENTS.includes(sId)
    );
  }

  if (!flags.includes("custom_model_feature")) {
    agentsIdsToFetch = agentsIdsToFetch.filter(
      (sId) => getCustomModelIndexForGlobalAgent(sId) === null
    );
  }

  agentsIdsToFetch = agentsIdsToFetch.filter((sId) => {
    const customModelIndex = getCustomModelIndexForGlobalAgent(sId);
    if (customModelIndex === null) {
      return true;
    }

    const customModel = CUSTOM_MODEL_CONFIGS[customModelIndex];
    if (!customModel) {
      return false;
    }

    const customModelFlag = customModel.availableIfOneOf?.featureFlag;

    return !customModelFlag || flags.includes(customModelFlag);
  });

  agentsIdsToFetch = agentsIdsToFetch.filter(
    (sId) => !isGlobalAgentId(sId) || canRoleSeeGlobalAgent(sId, auth)
  );

  const sidekickContext =
    variant === "full"
      ? await buildSidekickContext(auth, agentsIdsToFetch)
      : null;

  // For now we retrieve them all
  // We will store them in the database later to allow admin enable them or not
  const agentCandidates = agentsIdsToFetch.map((sId) =>
    getGlobalAgent({
      auth,
      sId,
      preFetchedDataSources,
      globalAgentSettings,
      mcpServerViews,
      sidekickContext,
      hasDeepDive: !isDeepDiveDisabled,
      hasSandbox: isComputerFeatureEnabled(flags),
      globalAgentContext: options?.globalAgentContext,
      excludeProviders,
      preferGpt56LunaDefaultModel: flags.includes(
        "uday_agent_gpt_5_6_luna_default"
      ),
      preferSonnet5DefaultModel: flags.includes("uday_agent_sonnet_5_default"),
      featureFlags: flags,
    })
  );

  const globalAgents: AgentConfigurationType[] = [];

  for (const agentFetcherResult of agentCandidates) {
    if (
      agentFetcherResult &&
      agentFetcherResult.scope === "global" &&
      isProviderWhitelistedForAuth(auth, agentFetcherResult.model.providerId)
    ) {
      globalAgents.push(agentFetcherResult);
    }
  }

  // add user's favorite status to the agents if needed
  const user = auth.user();
  if (user) {
    const favoriteStates = await getFavoriteStates(auth, {
      configurationIds: globalAgents.map((agent) => agent.sId),
    });

    for (const agent of globalAgents) {
      agent.userFavorite = !!favoriteStates.get(agent.sId);
    }
  }

  return globalAgents;
}

export async function upsertGlobalAgentSettings(
  auth: Authenticator,
  {
    agentId,
    status,
  }: {
    agentId: string;
    status: GlobalAgentStatus;
  }
): Promise<boolean> {
  const owner = auth.getNonNullableWorkspace();

  if (!isGlobalAgentId(agentId)) {
    throw new Error("Global Agent not found: invalid agentId.");
  }

  const settings = await GlobalAgentSettingsModel.findOne({
    where: { workspaceId: owner.id, agentId },
  });

  if (settings) {
    await settings.update({ status });
  } else {
    await GlobalAgentSettingsModel.create({
      workspaceId: owner.id,
      agentId,
      status,
    });
  }

  return true;
}

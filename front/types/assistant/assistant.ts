import type { AgentConfigurationScope } from "@app/types/assistant/agent";
import SUPPORTED_MODEL_CONFIGS from "@app/types/assistant/models/models";
import { O4_MINI_MODEL_ID } from "@app/types/assistant/models/openai";
import type {
  ModelConfigurationType,
  ModelIdType,
  ModelProviderIdType,
  SupportedModel,
} from "@app/types/assistant/models/types";

export interface PrefetchedWhitelistedModels {
  small: ModelConfigurationType | null;
  large: ModelConfigurationType | null;
  whitelistedProviders: Set<ModelProviderIdType>;
}

export const DEFAULT_REASONING_MODEL_ID = O4_MINI_MODEL_ID;

export const DEFAULT_TOKEN_COUNT_ADJUSTMENT = 1.15;

export function isSupportedModel(
  model: unknown,
  checkProvider: boolean = true
): model is SupportedModel {
  if (
    typeof model !== "object" ||
    model === null ||
    !("modelId" in model) ||
    typeof model.modelId !== "string"
  ) {
    return false;
  }

  return SUPPORTED_MODEL_CONFIGS.some(
    (m) =>
      m.modelId === model.modelId &&
      (!checkProvider ||
        ("providerId" in model && m.providerId === model.providerId))
  );
}

export function isSupportingResponseFormat(modelId: ModelIdType) {
  const model = SUPPORTED_MODEL_CONFIGS.find(
    (config) => config.modelId === modelId
  );
  return model?.supportsResponseFormat;
}

/**
 * Global agent list (stored here to be imported from client-side)
 */

export enum GLOBAL_AGENTS_SID {
  HELPER = "helper",
  UDAY = "uday",
  UDAY_OMITTED = "uday-omitted",
  UDAY_HIGH = "uday-high",
  UDAY_HIGH_OMITTED = "uday-high-omitted",
  UDAY_EDGE = "uday-edge",
  UDAY_QUICK = "uday-quick",
  UDAY_QUICK_MEDIUM = "uday-quick-medium",
  UDAY_OAI = "uday-oai",
  UDAY_OAI_MEDIUM = "uday-oai-medium",
  UDAY_OAI_HIGH = "uday-oai-high",
  UDAY_OAI_LUNA = "uday-oai-luna",
  UDAY_OAI_LUNA_MEDIUM = "uday-oai-luna-medium",
  UDAY_OAI_LUNA_HIGH = "uday-oai-luna-high",
  UDAY_OAI_NANO_HIGH = "uday-oai-nano-high",
  UDAY_GOOG = "uday-goog",
  UDAY_GOOG_MEDIUM = "uday-goog-medium",
  UDAY_GOOG_HIGH = "uday-goog-high",
  UDAY_GOOG_LITE = "uday-goog-lite",
  UDAY_GOOG_PRO = "uday-goog-pro",
  UDAY_GOOG_PRO_MEDIUM = "uday-goog-pro-medium",
  UDAY_GOOG_PRO_HIGH = "uday-goog-pro-high",
  UDAY_NEXT = "uday-next",
  UDAY_NEXT_MEDIUM = "uday-next-medium",
  UDAY_CHAWI = "uday-chawi",
  UDAY_CHAWI_MEDIUM = "uday-chawi-medium",
  UDAY_CHAWI_HIGH = "uday-chawi-high",
  UDAY_SOUPINOU = "uday-soupinou",
  UDAY_SOUPINOU_MEDIUM = "uday-soupinou-medium",
  UDAY_SOUPINOU_HIGH = "uday-soupinou-high",
  UDAY_SOUPINOU_NONE = "uday-soupinou-none",
  UDAY_SUNDAE = "uday-sundae",
  UDAY_SUNDAE_MEDIUM = "uday-sundae-medium",
  UDAY_SUNDAE_HIGH = "uday-sundae-high",
  UDAY_PISTACHE = "uday-pistache",
  UDAY_PISTACHE_MEDIUM = "uday-pistache-medium",
  UDAY_PISTACHE_HIGH = "uday-pistache-high",
  UDAY_CHALOM = "uday-chalom",
  UDAY_CHALOM_MEDIUM = "uday-chalom-medium",
  UDAY_CHALOM_HIGH = "uday-chalom-high",
  UDAY_LIONEL = "uday-lionel",
  UDAY_LIONEL_MEDIUM = "uday-lionel-medium",
  UDAY_LIONEL_HIGH = "uday-lionel-high",
  UDAY_ANT = "uday-ant",
  UDAY_ANT_MEDIUM = "uday-ant-medium",
  UDAY_ANT_HIGH = "uday-ant-high",
  UDAY_ANT_MEDIUM_OMITTED = "uday-ant-medium-omitted",
  UDAY_ANT_HIGH_OMITTED = "uday-ant-high-omitted",
  UDAY_ANT_SONNET_EDGE = "uday-ant-sonnet-edge",
  UDAY_ANT_SONNET_EDGE_LIGHT = "uday-ant-sonnet-edge-light",
  UDAY_HAIKU = "uday-haiku",
  UDAY_LIGHT = "uday-light",
  UDAY_KIMI = "uday-kimi",
  UDAY_KIMI_MEDIUM = "uday-kimi-medium",
  UDAY_KIMI_HIGH = "uday-kimi-high",
  UDAY_GLM = "uday-glm",
  UDAY_GLM_MEDIUM = "uday-glm-medium",
  UDAY_GLM_HIGH = "uday-glm-high",
  UDAY_MINIMAX = "uday-minimax",
  UDAY_MINIMAX_MEDIUM = "uday-minimax-medium",
  UDAY_MINIMAX_HIGH = "uday-minimax-high",
  UDAY_DEEPSEEK = "uday-deepseek",
  UDAY_MISTRAL_MEDIUM_NONE = "uday-mistral-medium-none",
  UDAY_MISTRAL_MEDIUM_HIGH = "uday-mistral-medium-high",
  UDAY_NEXT_HIGH = "uday-next-high",
  DEEP_DIVE = "deep-dive",
  UDAY_TASK = "uday-task",
  UDAY_BROWSER_SUMMARY = "uday-browser-summary",
  UDAY_PLANNING = "uday-planning",
  SIDEKICK = "sidekick",
  REINFORCEMENT = "reinforcement",
  SLACK = "slack",
  GOOGLE_DRIVE = "google_drive",
  NOTION = "notion",
  GITHUB = "github",
  INTERCOM = "intercom",
  GPT35_TURBO = "gpt-3.5-turbo",
  GPT4 = "gpt-4",
  GPT5 = "gpt-5",
  GPT5_THINKING = "gpt-5-thinking",
  GPT5_NANO = "gpt-5-nano",
  GPT5_MINI = "gpt-5-mini",
  O1 = "o1",
  O1_MINI = "o1-mini",
  O1_HIGH_REASONING = "o1_high",
  O3_MINI = "o3-mini",
  O3 = "o3",
  CLAUDE_4_5_HAIKU = "claude-4.5-haiku",
  CLAUDE_5_SONNET = "claude-5-sonnet",
  CLAUDE_4_5_SONNET = "claude-4.5-sonnet",
  CLAUDE_4_SONNET = "claude-4-sonnet",
  CLAUDE_3_OPUS = "claude-3-opus",
  CLAUDE_3_SONNET = "claude-3-sonnet",
  CLAUDE_3_HAIKU = "claude-3-haiku",
  CLAUDE_3_7_SONNET = "claude-3-7-sonnet",
  MISTRAL_LARGE = "mistral-large",
  MISTRAL_MEDIUM = "mistral-medium",
  //!\ TEMPORARY WORKAROUND: Renaming 'mistral' to 'mistral-small' is not feasible since
  // it interferes with the retrieval of ongoing conversations involving this agent.
  // Needed to preserve ongoing chat integrity due to 'sId=mistral' references in legacy messages.
  MISTRAL_SMALL = "mistral",
  GEMINI_PRO = "gemini-pro",

  ANALYST = "analyst",

  NOOP = "noop",
}

export function isGlobalAgentId(sId: string): sId is GLOBAL_AGENTS_SID {
  return (Object.values(GLOBAL_AGENTS_SID) as string[]).includes(sId);
}

// Hidden helper sub-agents that are only ever invoked internally (e.g. via
// run_agent by the Deep Dive agent). On their own they are not meaningful to
// users, so usage they generate should be attributed to the parent agent that
// spawned them rather than to the helper itself. Other sub-agents (real user
// agents invoked via run_agent / agent_handover) keep their own attribution.
export const HIDDEN_HELPER_SUB_AGENT_SIDS: ReadonlySet<string> =
  new Set<string>([
    GLOBAL_AGENTS_SID.UDAY_TASK,
    GLOBAL_AGENTS_SID.UDAY_PLANNING,
    GLOBAL_AGENTS_SID.UDAY_BROWSER_SUMMARY,
  ]);

export function isHiddenHelperSubAgentId(sId: string): boolean {
  return HIDDEN_HELPER_SUB_AGENT_SIDS.has(sId);
}

// If you want to show feedback buttons for global agents, add sId here.
const GLOBAL_AGENTS_WITH_FEEDBACK = new Set<GLOBAL_AGENTS_SID>([
  GLOBAL_AGENTS_SID.UDAY,
  GLOBAL_AGENTS_SID.DEEP_DIVE,
  GLOBAL_AGENTS_SID.SIDEKICK,
]);

export function isGlobalAgentWithFeedback(sId: GLOBAL_AGENTS_SID): boolean {
  return GLOBAL_AGENTS_WITH_FEEDBACK.has(sId);
}

const AGENT_IDS_RESTRICTED_TO_BUILDER = new Set<string>([
  GLOBAL_AGENTS_SID.SIDEKICK,
]);

export function canShowAgentConversationActions(agentId: string): boolean {
  return !AGENT_IDS_RESTRICTED_TO_BUILDER.has(agentId);
}

export function getGlobalAgentAuthorName(agentId: string): string {
  switch (agentId) {
    case GLOBAL_AGENTS_SID.GPT5:
    case GLOBAL_AGENTS_SID.GPT5_THINKING:
    case GLOBAL_AGENTS_SID.GPT5_NANO:
    case GLOBAL_AGENTS_SID.GPT5_MINI:
    case GLOBAL_AGENTS_SID.O1:
    case GLOBAL_AGENTS_SID.O1_MINI:
    case GLOBAL_AGENTS_SID.O1_HIGH_REASONING:
    case GLOBAL_AGENTS_SID.O3_MINI:
    case GLOBAL_AGENTS_SID.O3:
      return "OpenAI";
    case GLOBAL_AGENTS_SID.CLAUDE_5_SONNET:
    case GLOBAL_AGENTS_SID.CLAUDE_4_SONNET:
    case GLOBAL_AGENTS_SID.CLAUDE_4_5_SONNET:
    case GLOBAL_AGENTS_SID.CLAUDE_4_5_HAIKU:
      return "Anthropic";
    case GLOBAL_AGENTS_SID.MISTRAL_LARGE:
      return "Mistral";
    case GLOBAL_AGENTS_SID.GEMINI_PRO:
      return "Google";
    case GLOBAL_AGENTS_SID.NOOP:
      return "Noop";
    default:
      return "Uday";
  }
}

// Not exhaustive.
const GLOBAL_AGENTS_SORT_ORDER: string[] = [
  GLOBAL_AGENTS_SID.UDAY,
  GLOBAL_AGENTS_SID.DEEP_DIVE,
  GLOBAL_AGENTS_SID.CLAUDE_5_SONNET,
  GLOBAL_AGENTS_SID.GPT5,
  GLOBAL_AGENTS_SID.GEMINI_PRO,
  GLOBAL_AGENTS_SID.MISTRAL_LARGE,
  GLOBAL_AGENTS_SID.CLAUDE_4_5_HAIKU,
  GLOBAL_AGENTS_SID.GPT5_MINI,
  GLOBAL_AGENTS_SID.GPT4,
  GLOBAL_AGENTS_SID.UDAY_EDGE,
  GLOBAL_AGENTS_SID.UDAY_QUICK,
  GLOBAL_AGENTS_SID.UDAY_OAI,
  GLOBAL_AGENTS_SID.UDAY_OAI_MEDIUM,
  GLOBAL_AGENTS_SID.UDAY_OAI_HIGH,
  GLOBAL_AGENTS_SID.UDAY_OAI_LUNA,
  GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_MEDIUM,
  GLOBAL_AGENTS_SID.UDAY_OAI_LUNA_HIGH,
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
];
const globalAgentIndexMap = new Map(
  GLOBAL_AGENTS_SORT_ORDER.map((id, index) => [id, index])
);

// This function implements our general strategy to sort agents to users (input bar, agent list,
// agent suggestions...).
export function compareAgentsForSort<
  T extends {
    sId: string;
    userFavorite: boolean | undefined;
    scope: AgentConfigurationScope;
    name: string;
  },
>(a: T, b: T): number {
  if (a.userFavorite && !b.userFavorite) {
    return -1;
  }
  if (b.userFavorite && !a.userFavorite) {
    return 1;
  }

  const aGlobalIndex = globalAgentIndexMap.get(a.sId) ?? -1;
  const bGlobalIndex = globalAgentIndexMap.get(b.sId) ?? -1;

  if (aGlobalIndex !== -1 && bGlobalIndex !== -1) {
    return aGlobalIndex - bGlobalIndex;
  }
  if (aGlobalIndex !== -1) {
    return -1;
  }
  if (bGlobalIndex !== -1) {
    return 1;
  }

  // Check for agents with non-global 'scope'
  if (a.scope !== "global" && b.scope === "global") {
    return -1;
  }
  if (b.scope !== "global" && a.scope === "global") {
    return 1;
  }

  // default: sort alphabetically
  return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
}

import {
  DEEP_DIVE_DESC,
  DEEP_DIVE_NAME,
} from "@app/lib/api/assistant/global_agents/configurations/dust/consts";
import type { Authenticator } from "@app/lib/auth";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import { DUST_AVATAR_URL } from "@app/types/assistant/avatar";
import {
  CLAUDE_3_5_SONNET_DEFAULT_MODEL_CONFIG,
  CLAUDE_3_7_SONNET_DEFAULT_MODEL_CONFIG,
  CLAUDE_3_HAIKU_DEFAULT_MODEL_CONFIG,
  CLAUDE_3_OPUS_DEFAULT_MODEL_CONFIG,
  CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG,
  CLAUDE_4_SONNET_DEFAULT_MODEL_CONFIG,
  CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG,
  CLAUDE_SONNET_5_DEFAULT_MODEL_CONFIG,
} from "@app/types/assistant/models/anthropic";
import { GEMINI_2_5_PRO_MODEL_CONFIG } from "@app/types/assistant/models/google_ai_studio";
import {
  MISTRAL_LARGE_MODEL_CONFIG,
  MISTRAL_MEDIUM_MODEL_CONFIG,
  MISTRAL_SMALL_MODEL_CONFIG,
} from "@app/types/assistant/models/mistral";
import {
  GPT_3_5_TURBO_MODEL_CONFIG,
  GPT_4_1_MODEL_CONFIG,
  GPT_5_4_MINI_MODEL_CONFIG,
  GPT_5_4_NANO_MODEL_CONFIG,
  GPT_5_5_MODEL_CONFIG,
  O1_MINI_MODEL_CONFIG,
  O1_MODEL_CONFIG,
  O3_MODEL_CONFIG,
} from "@app/types/assistant/models/openai";
import { assertNever } from "@app/types/shared/utils/assert_never";

export const GLOBAL_AGENT_AUDIENCES = ["everyone", "admins"] as const;
export type GlobalAgentAudience = (typeof GLOBAL_AGENT_AUDIENCES)[number];

type AgentMetadata = {
  sId: string;
  name: string;
  description: string;
  pictureUrl: string;
  audience?: GlobalAgentAudience;
};

export function canRoleSeeAudience(
  audience: GlobalAgentAudience,
  auth: Authenticator
): boolean {
  switch (audience) {
    case "everyone":
      return true;
    case "admins":
      return auth.isAdmin();
    default:
      return assertNever(audience);
  }
}

export function canRoleSeeGlobalAgent(
  sId: GLOBAL_AGENTS_SID,
  auth: Authenticator
): boolean {
  const { audience = "everyone" } = getGlobalAgentMetadata(sId);
  return canRoleSeeAudience(audience, auth);
}

export function getGlobalAgentMetadata(sId: GLOBAL_AGENTS_SID): AgentMetadata {
  switch (sId) {
    case GLOBAL_AGENTS_SID.HELPER:
      return {
        sId: GLOBAL_AGENTS_SID.HELPER,
        name: "help",
        description: "Help on how to use Uday",
        pictureUrl: "/static/systemavatar/helper_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GPT35_TURBO:
      return {
        sId: GLOBAL_AGENTS_SID.GPT35_TURBO,
        name: "gpt3.5-turbo",
        description: GPT_3_5_TURBO_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gpt3_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GPT4:
      return {
        sId: GLOBAL_AGENTS_SID.GPT4,
        name: "gpt4",
        description: GPT_4_1_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gpt4_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GPT5:
      return {
        sId: GLOBAL_AGENTS_SID.GPT5,
        name: "gpt5.5",
        description: GPT_5_5_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gpt5_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GPT5_THINKING:
      return {
        sId: GLOBAL_AGENTS_SID.GPT5_THINKING,
        name: "gpt5.5-thinking",
        description: GPT_5_5_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gpt5_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GPT5_NANO:
      return {
        sId: GLOBAL_AGENTS_SID.GPT5_NANO,
        name: "gpt5-nano",
        description: GPT_5_4_NANO_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gpt5_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GPT5_MINI:
      return {
        sId: GLOBAL_AGENTS_SID.GPT5_MINI,
        name: "gpt5-mini",
        description: GPT_5_4_MINI_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gpt5_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.O1:
      return {
        sId: GLOBAL_AGENTS_SID.O1,
        name: "o1",
        description: O1_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/o1_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.O1_MINI:
      return {
        sId: GLOBAL_AGENTS_SID.O1_MINI,
        name: "o1-mini",
        description: O1_MINI_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/o1_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.O1_HIGH_REASONING:
      return {
        sId: GLOBAL_AGENTS_SID.O1_HIGH_REASONING,
        name: "o1-high-reasoning",
        description: O1_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/o1_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.O3_MINI:
      return {
        sId: GLOBAL_AGENTS_SID.O3_MINI,
        name: "o3-mini",
        description: O3_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/o1_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.O3:
      return {
        sId: GLOBAL_AGENTS_SID.O3,
        name: "o3",
        description: O3_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/o1_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_3_HAIKU:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_3_HAIKU,
        name: "claude-3-haiku",
        description: CLAUDE_3_HAIKU_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_3_OPUS:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_3_OPUS,
        name: "claude-3-opus",
        description: CLAUDE_3_OPUS_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_3_SONNET:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_3_SONNET,
        name: "claude-3.5",
        description: CLAUDE_3_5_SONNET_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_4_SONNET:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_4_SONNET,
        name: "claude-4-sonnet",
        description: CLAUDE_4_SONNET_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_5_SONNET:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_5_SONNET,
        name: "claude-sonnet",
        description: CLAUDE_SONNET_5_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_4_5_SONNET:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_4_5_SONNET,
        name: "claude-sonnet",
        description: CLAUDE_SONNET_4_6_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_4_5_HAIKU:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_4_5_HAIKU,
        name: "claude-haiku",
        description: CLAUDE_4_5_HAIKU_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.CLAUDE_3_7_SONNET:
      return {
        sId: GLOBAL_AGENTS_SID.CLAUDE_3_7_SONNET,
        name: "claude-3.7",
        description: CLAUDE_3_7_SONNET_DEFAULT_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/claude_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.MISTRAL_LARGE:
      return {
        sId: GLOBAL_AGENTS_SID.MISTRAL_LARGE,
        name: "mistral",
        description: MISTRAL_LARGE_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/mistral_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.MISTRAL_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.MISTRAL_MEDIUM,
        name: "mistral-medium",
        description: MISTRAL_MEDIUM_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/mistral_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.MISTRAL_SMALL:
      return {
        sId: GLOBAL_AGENTS_SID.MISTRAL_SMALL,
        name: "mistral-small",
        description: MISTRAL_SMALL_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/mistral_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GEMINI_PRO:
      return {
        sId: GLOBAL_AGENTS_SID.GEMINI_PRO,
        name: "gemini-pro",
        description: GEMINI_2_5_PRO_MODEL_CONFIG.description,
        pictureUrl: "/static/systemavatar/gemini_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.SLACK:
      return {
        sId: GLOBAL_AGENTS_SID.SLACK,
        name: "slack",
        description: "An agent with context on your Slack Channels.",
        pictureUrl: "/static/systemavatar/slack_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GOOGLE_DRIVE:
      return {
        sId: GLOBAL_AGENTS_SID.GOOGLE_DRIVE,
        name: "googledrive",
        description: "An agent with context on your Google Drives.",
        pictureUrl: "/static/systemavatar/drive_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.NOTION:
      return {
        sId: GLOBAL_AGENTS_SID.NOTION,
        name: "notion",
        description: "An agent with context on your Notion Spaces.",
        pictureUrl: "/static/systemavatar/notion_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.GITHUB:
      return {
        sId: GLOBAL_AGENTS_SID.GITHUB,
        name: "github",
        description:
          "An agent with context on your Github Issues and Discussions.",
        pictureUrl: "/static/systemavatar/github_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.INTERCOM:
      return {
        sId: GLOBAL_AGENTS_SID.INTERCOM,
        name: "intercom",
        description: "An agent with context on your Intercom Help Center data.",
        pictureUrl: "/static/systemavatar/intercom_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.DUST_EDGE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_EDGE,
        name: "uday-edge",
        description:
          "Same as Uday but running Claude Opus 5 to experiment internally.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_QUICK:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_QUICK,
        name: "uday-quick",
        description:
          "Same as Uday but running Gemini 3 with minimal reasoning for faster responses.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI,
        name: "uday-oai",
        description: "Same as Uday but running GPT-5.6 Sol.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI_MEDIUM,
        name: "uday-oai-medium",
        description:
          "Same as the Uday OAI variant but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI_HIGH,
        name: "uday-oai-high",
        description:
          "Same as the Uday OAI variant but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI_LUNA:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI_LUNA,
        name: "uday-oai-luna",
        description: "Same as Uday but running GPT-5.6 Luna.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI_LUNA_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI_LUNA_MEDIUM,
        name: "uday-oai-luna-medium",
        description:
          "Same as the Uday OAI Luna variant but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI_LUNA_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI_LUNA_HIGH,
        name: "uday-oai-luna-high",
        description:
          "Same as the Uday OAI Luna variant but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OAI_NANO_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OAI_NANO_HIGH,
        name: "uday-oai-nano-high",
        description:
          "Same as Uday but running GPT-5.4 Nano with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_NEXT:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_NEXT,
        name: "uday-next",
        description:
          "Same as Uday but running a custom model for internal testing.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_NEXT_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_NEXT_MEDIUM,
        name: "uday-next-medium",
        description: "Same as uday-next but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_NEXT_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_NEXT_HIGH,
        name: "uday-next-high",
        description: "Same as uday-next but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_CHAWI:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_CHAWI,
        name: "uday-chawi",
        description:
          "Same as Uday but running a custom model for internal testing.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_CHAWI_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_CHAWI_MEDIUM,
        name: "uday-chawi-medium",
        description: "Same as uday-chawi but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_CHAWI_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_CHAWI_HIGH,
        name: "uday-chawi-high",
        description: "Same as uday-chawi but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SOUPINOU:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SOUPINOU,
        name: "uday-soupinou",
        description:
          "Same as Uday but running a custom model for internal testing.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SOUPINOU_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SOUPINOU_MEDIUM,
        name: "uday-soupinou-medium",
        description: "Same as uday-soupinou but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SOUPINOU_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SOUPINOU_HIGH,
        name: "uday-soupinou-high",
        description: "Same as uday-soupinou but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SOUPINOU_NONE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SOUPINOU_NONE,
        name: "uday-soupinou-none",
        description: "Same as uday-soupinou but with no reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SUNDAE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SUNDAE,
        name: "uday-sundae",
        description:
          "Same as Uday but running a custom model for internal testing.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SUNDAE_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SUNDAE_MEDIUM,
        name: "uday-sundae-medium",
        description: "Same as uday-sundae but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_SUNDAE_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_SUNDAE_HIGH,
        name: "uday-sundae-high",
        description: "Same as uday-sundae but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_PISTACHE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_PISTACHE,
        name: "uday-pistache",
        description: "Same as Uday but running GLM-5.2.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_PISTACHE_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_PISTACHE_MEDIUM,
        name: "uday-pistache-medium",
        description: "Same as uday-pistache but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_PISTACHE_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_PISTACHE_HIGH,
        name: "uday-pistache-high",
        description: "Same as uday-pistache but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_CHALOM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_CHALOM,
        name: "uday-chalom",
        description:
          "Same as Uday but running a custom model for internal testing.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_CHALOM_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_CHALOM_MEDIUM,
        name: "uday-chalom-medium",
        description: "Same as uday-chalom but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_CHALOM_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_CHALOM_HIGH,
        name: "uday-chalom-high",
        description: "Same as uday-chalom but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_LIONEL:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_LIONEL,
        name: "uday-lionel",
        description: "Same as Uday but running Claude Fable 5.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_LIONEL_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_LIONEL_MEDIUM,
        name: "uday-lionel-medium",
        description: "Same as uday-lionel but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_LIONEL_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_LIONEL_HIGH,
        name: "uday-lionel-high",
        description: "Same as uday-lionel but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG,
        name: "uday-goog",
        description: "Same as Uday but running Gemini 3.5 Flash.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG_MEDIUM,
        name: "uday-goog-medium",
        description: "Same as uday-goog but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG_HIGH,
        name: "uday-goog-high",
        description: "Same as uday-goog but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG_LITE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG_LITE,
        name: "uday-goog-lite",
        description: "Same as Uday but running Gemini 3.1 Flash Lite.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG_PRO:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG_PRO,
        name: "uday-goog-pro",
        description: "Same as Uday but running Gemini 3.1 Pro.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG_PRO_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG_PRO_MEDIUM,
        name: "uday-goog-pro-medium",
        description: "Same as uday-goog-pro but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GOOG_PRO_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GOOG_PRO_HIGH,
        name: "uday-goog-pro-high",
        description: "Same as uday-goog-pro but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT,
        name: "uday-ant",
        description: "Same as Uday but running Claude Opus 5.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT_MEDIUM,
        name: "uday-ant-medium",
        description: "Same as uday-ant but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT_HIGH,
        name: "uday-ant-high",
        description: "Same as uday-ant but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT_MEDIUM_OMITTED:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT_MEDIUM_OMITTED,
        name: "uday-ant-medium-omitted",
        description:
          "Same as uday-ant-medium but with omitted reasoning summaries.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT_HIGH_OMITTED:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT_HIGH_OMITTED,
        name: "uday-ant-high-omitted",
        description:
          "Same as uday-ant-high but with omitted reasoning summaries.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT_SONNET_EDGE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT_SONNET_EDGE,
        name: "uday-ant-sonnet-edge",
        description:
          "Same as Uday but running Claude Sonnet 5 to experiment internally.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_ANT_SONNET_EDGE_LIGHT:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_ANT_SONNET_EDGE_LIGHT,
        name: "uday-ant-sonnet-edge-light",
        description:
          "Same as uday-ant-sonnet-edge but with light reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_HAIKU:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_HAIKU,
        name: "uday-haiku",
        description: "Same as Uday but running Claude 4.5 Haiku.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_LIGHT:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_LIGHT,
        name: "uday-light",
        description: "Same as Uday but running Claude Sonnet 4.6.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_KIMI:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_KIMI,
        name: "uday-kimi",
        description: "Same as Uday but running Kimi K3.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_KIMI_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_KIMI_MEDIUM,
        name: "uday-kimi-medium",
        description: "Same as uday-kimi but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_KIMI_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_KIMI_HIGH,
        name: "uday-kimi-high",
        description: "Same as uday-kimi but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GLM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GLM,
        name: "uday-glm",
        description: "Same as Uday but running GLM-5.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GLM_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GLM_MEDIUM,
        name: "uday-glm-medium",
        description: "Same as uday-glm but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_GLM_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_GLM_HIGH,
        name: "uday-glm-high",
        description: "Same as uday-glm but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_MINIMAX:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_MINIMAX,
        name: "uday-minimax",
        description: "Same as Uday but running MiniMax M2.5.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_MINIMAX_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_MINIMAX_MEDIUM,
        name: "uday-minimax-medium",
        description: "Same as uday-minimax but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_MINIMAX_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_MINIMAX_HIGH,
        name: "uday-minimax-high",
        description: "Same as uday-minimax but with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_DEEPSEEK:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_DEEPSEEK,
        name: "uday-deepseek",
        description: "Same as Uday but running DeepSeek V4 Pro.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_MISTRAL_MEDIUM_NONE:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_MISTRAL_MEDIUM_NONE,
        name: "uday-mistral-medium-none",
        description:
          "Same as Uday but running Mistral Medium 3.5 with no reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_MISTRAL_MEDIUM_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_MISTRAL_MEDIUM_HIGH,
        name: "uday-mistral-medium-high",
        description:
          "Same as Uday but running Mistral Medium 3.5 with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_QUICK_MEDIUM:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_QUICK_MEDIUM,
        name: "uday-quick-medium",
        description: "Same as uday-quick but with medium reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST:
      return {
        sId: GLOBAL_AGENTS_SID.DUST,
        name: "Uday",
        description: "An agent with context on your company data.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_HIGH:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_HIGH,
        name: "uday-high",
        description:
          "An agent with context on your company data, with high reasoning effort.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_OMITTED:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_OMITTED,
        name: "uday-omitted",
        description:
          "An agent with context on your company data, with omitted reasoning summaries.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_HIGH_OMITTED:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_HIGH_OMITTED,
        name: "uday-high-omitted",
        description:
          "An agent with context on your company data, with high reasoning effort and omitted reasoning summaries.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DEEP_DIVE:
      return {
        sId: GLOBAL_AGENTS_SID.DEEP_DIVE,
        name: DEEP_DIVE_NAME,
        description: DEEP_DIVE_DESC,
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.DUST_TASK:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_TASK,
        name: "uday-task",
        description:
          "Task sub-agent for focused research using company data, web search, browsing, and data warehouses.",
        pictureUrl: "/static/systemavatar/dust-task_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.DUST_BROWSER_SUMMARY:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_BROWSER_SUMMARY,
        name: "uday-browser-summary",
        description: "A agent that summarizes web page content.",
        pictureUrl: "/static/systemavatar/dust-task_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.DUST_PLANNING:
      return {
        sId: GLOBAL_AGENTS_SID.DUST_PLANNING,
        name: "uday-planning",
        description: "A agent that plans research tasks.",
        pictureUrl: "/static/systemavatar/dust-task_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.SIDEKICK:
      return {
        sId: GLOBAL_AGENTS_SID.SIDEKICK,
        name: "Sidekick",
        description: "An agent that suggests improvements for another agent.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.REINFORCEMENT:
      return {
        sId: GLOBAL_AGENTS_SID.REINFORCEMENT,
        name: "Reinforcement",
        description:
          "Internal agent used as a placeholder for reinforcement conversations.",
        pictureUrl: DUST_AVATAR_URL,
      };
    case GLOBAL_AGENTS_SID.NOOP:
      return {
        sId: GLOBAL_AGENTS_SID.NOOP,
        name: "noop",
        description: "A no-op agent that does nothing.",
        pictureUrl: "/static/systemavatar/dust-task_avatar_full.png",
      };
    case GLOBAL_AGENTS_SID.ANALYST:
      return {
        sId: GLOBAL_AGENTS_SID.ANALYST,
        name: "analyst",
        description:
          "Admin-only agent that answers questions about how your workspace " +
          "is being used.",
        pictureUrl: DUST_AVATAR_URL,
        audience: "admins",
      };
    default:
      assertNever(sId);
  }
}

import type { DustStreamEndpointConstructor } from "@app/lib/llms/stream/dust_stream_endpoint";
import { DustAnthropicClaudeFableFiveEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_fable_five_eu_agent_platform";
import { DustAnthropicClaudeFableFiveGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_fable_five_global_anthropic";
import { DustAnthropicClaudeFableFiveGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_fable_five_global_litellm";
import { DustAnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_haiku_four_dot_five_eu_agent_platform";
import { DustAnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_haiku_four_dot_five_global_anthropic";
import { DustAnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_haiku_four_dot_five_global_litellm";
import { DustAnthropicClaudeOpusFiveGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_five_global_anthropic";
import { DustAnthropicClaudeOpusFiveGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_five_global_litellm";
import { DustAnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_eight_eu_agent_platform";
import { DustAnthropicClaudeOpusFourDotEightGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_eight_global_anthropic";
import { DustAnthropicClaudeOpusFourDotEightGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_eight_global_litellm";
import { DustAnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_seven_eu_agent_platform";
import { DustAnthropicClaudeOpusFourDotSevenGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_seven_global_anthropic";
import { DustAnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_seven_global_litellm";
import { DustAnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_six_eu_agent_platform";
import { DustAnthropicClaudeOpusFourDotSixGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_six_global_anthropic";
import { DustAnthropicClaudeOpusFourDotSixGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_opus_four_dot_six_global_litellm";
import { DustAnthropicClaudeSonnetFiveEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_five_eu_agent_platform";
import { DustAnthropicClaudeSonnetFiveGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_five_global_anthropic";
import { DustAnthropicClaudeSonnetFiveGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_five_global_litellm";
import { DustAnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_six_eu_agent_platform";
import { DustAnthropicClaudeSonnetFourDotSixGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_anthropic";
import { DustAnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm";
import { DustDeepSeekDeepSeekChatGlobalDeepseekStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_chat_global_deepseek";
import { DustDeepSeekDeepSeekChatGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_chat_global_litellm";
import { DustDeepSeekDeepSeekV3P2GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_v3p2_global_litellm";
import { DustDeepSeekDeepSeekV4ProGlobalFireworksStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_v4_pro_global_fireworks";
import { DustDeepSeekDeepSeekV4ProGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_v4_pro_global_litellm";
import { DustGoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_1_flash_lite_global_agent_platform";
import { DustGoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_1_flash_lite_global_google_ai_studio";
import { DustGoogleGeminiThreeDotOneProGlobalAgentPlatformStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_1_pro_global_agent_platform";
import { DustGoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_1_pro_global_google_ai_studio";
import { DustGoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_5_flash_global_agent_platform";
import { DustGoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_5_flash_global_google_ai_studio";
import { DustGoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_5_flash_lite_global_agent_platform";
import { DustGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_5_flash_lite_global_google_ai_studio";
import { DustGoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_6_flash_global_agent_platform";
import { DustGoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream } from "@app/lib/llms/stream/endpoints/google_gemini_3_6_flash_global_google_ai_studio";
import { DustMistralCodestralEuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_codestral_eu_mistral";
import { DustMistralCodestralGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/mistral_codestral_global_litellm";
import { DustMistralMistralLargeEuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_large_eu_mistral";
import { DustMistralMistralLargeGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_large_global_litellm";
import { DustMistralMistralMedium35EuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_medium_3_5_eu_mistral";
import { DustMistralMistralMedium35GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_medium_3_5_global_litellm";
import { DustMistralMistralSmallEuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_small_eu_mistral";
import { DustMistralMistralSmallGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_small_global_litellm";
import { DustMoonshotAiKimiK2Dot5GlobalFireworksStream } from "@app/lib/llms/stream/endpoints/moonshot_ai_kimi_k2_dot_five_global_fireworks";
import { DustMoonshotAiKimiK2Dot6GlobalFireworksStream } from "@app/lib/llms/stream/endpoints/moonshot_ai_kimi_k2_dot_six_global_fireworks";
import { DustMoonshotAiKimiK3GlobalFireworksStream } from "@app/lib/llms/stream/endpoints/moonshot_ai_kimi_k3_global_fireworks";
import { DustNoopNoopGlobalNoopStream } from "@app/lib/llms/stream/endpoints/noop_noop_global_noop";
import { DustOpenAIGptFiveDotFiveEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_five_eu_openai_responses";
import { DustOpenAIGptFiveDotFiveGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_five_global_openai_responses";
import { DustOpenAIGptFiveDotFourEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_four_eu_openai_responses";
import { DustOpenAIGptFiveDotFourGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_four_global_openai_responses";
import { DustOpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_four_mini_eu_openai_responses";
import { DustOpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_four_mini_global_openai_responses";
import { DustOpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_four_nano_eu_openai_responses";
import { DustOpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_four_nano_global_openai_responses";
import { DustOpenAIGptFiveDotOneEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_one_eu_openai_responses";
import { DustOpenAIGptFiveDotOneGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_one_global_openai_responses";
import { DustOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_six_luna_eu_openai_responses";
import { DustOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_six_luna_global_openai_responses";
import { DustOpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_six_sol_eu_openai_responses";
import { DustOpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_six_sol_global_openai_responses";
import { DustOpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_six_terra_eu_openai_responses";
import { DustOpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_six_terra_global_openai_responses";
import { DustOpenAIGptFiveDotTwoEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_two_eu_openai_responses";
import { DustOpenAIGptFiveDotTwoGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_dot_two_global_openai_responses";
import { DustOpenAIGptFiveEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_eu_openai_responses";
import { DustOpenAIGptFiveGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_global_openai_responses";
import { DustOpenAIGptFiveMiniEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_mini_eu_openai_responses";
import { DustOpenAIGptFiveMiniGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_mini_global_openai_responses";
import { DustOpenAIGptFiveNanoEuropeOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_nano_eu_openai_responses";
import { DustOpenAIGptFiveNanoGlobalOpenAIResponsesStream } from "@app/lib/llms/stream/endpoints/openai_gpt_five_nano_global_openai_responses";
import { DustXaiGrokFourDotFiveGlobalXaiStream } from "@app/lib/llms/stream/endpoints/xai_grok_four_dot_five_global_xai";
import { DustZAiGlmFiveDotTwoGlobalFireworksStream } from "@app/lib/llms/stream/endpoints/z_ai_glm_five_dot_two_global_fireworks";
import { isEndpointAvailable } from "@app/lib/llms/stream/utils/is_endpoint_available";
import type {
  EndpointConfig,
  Where,
  WorkspaceConfig,
} from "@app/lib/llms/types/filter";
import type { StreamEndpointId } from "@app/lib/model_constructors/stream";

export const DUST_STREAM_ENDPOINTS = {
  [DustAnthropicClaudeFableFiveEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeFableFiveEuropeAgentPlatformStream,
  [DustAnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream,
  [DustAnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream,
  [DustAnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream,
  [DustAnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream,
  [DustAnthropicClaudeSonnetFiveEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeSonnetFiveEuropeAgentPlatformStream,
  [DustAnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream.id]:
    DustAnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream,
  [DustGoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream.id]:
    DustGoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream,
  [DustGoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream.id]:
    DustGoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream,
  [DustGoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream.id]:
    DustGoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream,
  [DustGoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream.id]:
    DustGoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream,
  [DustGoogleGeminiThreeDotOneProGlobalAgentPlatformStream.id]:
    DustGoogleGeminiThreeDotOneProGlobalAgentPlatformStream,
  [DustAnthropicClaudeFableFiveGlobalAnthropicStream.id]:
    DustAnthropicClaudeFableFiveGlobalAnthropicStream,
  [DustAnthropicClaudeFableFiveGlobalLiteLLMStream.id]:
    DustAnthropicClaudeFableFiveGlobalLiteLLMStream,
  [DustAnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream.id]:
    DustAnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream,
  [DustAnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream.id]:
    DustAnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream,
  [DustAnthropicClaudeOpusFiveGlobalAnthropicStream.id]:
    DustAnthropicClaudeOpusFiveGlobalAnthropicStream,
  [DustAnthropicClaudeOpusFiveGlobalLiteLLMStream.id]:
    DustAnthropicClaudeOpusFiveGlobalLiteLLMStream,
  [DustAnthropicClaudeOpusFourDotEightGlobalAnthropicStream.id]:
    DustAnthropicClaudeOpusFourDotEightGlobalAnthropicStream,
  [DustAnthropicClaudeOpusFourDotEightGlobalLiteLLMStream.id]:
    DustAnthropicClaudeOpusFourDotEightGlobalLiteLLMStream,
  [DustAnthropicClaudeOpusFourDotSevenGlobalAnthropicStream.id]:
    DustAnthropicClaudeOpusFourDotSevenGlobalAnthropicStream,
  [DustAnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream.id]:
    DustAnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream,
  [DustAnthropicClaudeOpusFourDotSixGlobalAnthropicStream.id]:
    DustAnthropicClaudeOpusFourDotSixGlobalAnthropicStream,
  [DustAnthropicClaudeOpusFourDotSixGlobalLiteLLMStream.id]:
    DustAnthropicClaudeOpusFourDotSixGlobalLiteLLMStream,
  [DustAnthropicClaudeSonnetFiveGlobalAnthropicStream.id]:
    DustAnthropicClaudeSonnetFiveGlobalAnthropicStream,
  [DustAnthropicClaudeSonnetFiveGlobalLiteLLMStream.id]:
    DustAnthropicClaudeSonnetFiveGlobalLiteLLMStream,
  [DustAnthropicClaudeSonnetFourDotSixGlobalAnthropicStream.id]:
    DustAnthropicClaudeSonnetFourDotSixGlobalAnthropicStream,
  [DustAnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream.id]:
    DustAnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream,

  [DustDeepSeekDeepSeekV4ProGlobalFireworksStream.id]:
    DustDeepSeekDeepSeekV4ProGlobalFireworksStream,

  [DustDeepSeekDeepSeekChatGlobalDeepseekStream.id]:
    DustDeepSeekDeepSeekChatGlobalDeepseekStream,
  [DustDeepSeekDeepSeekChatGlobalLiteLLMStream.id]:
    DustDeepSeekDeepSeekChatGlobalLiteLLMStream,
  [DustDeepSeekDeepSeekV3P2GlobalLiteLLMStream.id]:
    DustDeepSeekDeepSeekV3P2GlobalLiteLLMStream,
  [DustDeepSeekDeepSeekV4ProGlobalLiteLLMStream.id]:
    DustDeepSeekDeepSeekV4ProGlobalLiteLLMStream,

  [DustZAiGlmFiveDotTwoGlobalFireworksStream.id]:
    DustZAiGlmFiveDotTwoGlobalFireworksStream,

  [DustMoonshotAiKimiK2Dot5GlobalFireworksStream.id]:
    DustMoonshotAiKimiK2Dot5GlobalFireworksStream,
  [DustMoonshotAiKimiK2Dot6GlobalFireworksStream.id]:
    DustMoonshotAiKimiK2Dot6GlobalFireworksStream,
  [DustMoonshotAiKimiK3GlobalFireworksStream.id]:
    DustMoonshotAiKimiK3GlobalFireworksStream,

  [DustGoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream.id]:
    DustGoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream,
  [DustGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream.id]:
    DustGoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream,
  [DustGoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream.id]:
    DustGoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream,
  [DustGoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream.id]:
    DustGoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream,
  [DustGoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream.id]:
    DustGoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream,

  [DustMistralCodestralEuropeMistralStream.id]:
    DustMistralCodestralEuropeMistralStream,
  [DustMistralCodestralGlobalLiteLLMStream.id]:
    DustMistralCodestralGlobalLiteLLMStream,
  [DustMistralMistralLargeEuropeMistralStream.id]:
    DustMistralMistralLargeEuropeMistralStream,
  [DustMistralMistralLargeGlobalLiteLLMStream.id]:
    DustMistralMistralLargeGlobalLiteLLMStream,
  [DustMistralMistralMedium35EuropeMistralStream.id]:
    DustMistralMistralMedium35EuropeMistralStream,
  [DustMistralMistralMedium35GlobalLiteLLMStream.id]:
    DustMistralMistralMedium35GlobalLiteLLMStream,
  [DustMistralMistralSmallEuropeMistralStream.id]:
    DustMistralMistralSmallEuropeMistralStream,
  [DustMistralMistralSmallGlobalLiteLLMStream.id]:
    DustMistralMistralSmallGlobalLiteLLMStream,

  [DustNoopNoopGlobalNoopStream.id]: DustNoopNoopGlobalNoopStream,

  [DustOpenAIGptFiveDotFiveEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFiveEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFourEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFourEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotOneEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotOneEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotTwoEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotTwoEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveMiniEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveMiniEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveNanoEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveNanoEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveEuropeOpenAIResponsesStream.id]:
    DustOpenAIGptFiveEuropeOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFiveGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFiveGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotFourGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotFourGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotOneGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotOneGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveDotTwoGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveDotTwoGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveMiniGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveMiniGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveNanoGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveNanoGlobalOpenAIResponsesStream,
  [DustOpenAIGptFiveGlobalOpenAIResponsesStream.id]:
    DustOpenAIGptFiveGlobalOpenAIResponsesStream,
  [DustXaiGrokFourDotFiveGlobalXaiStream.id]:
    DustXaiGrokFourDotFiveGlobalXaiStream,
} as const satisfies Record<StreamEndpointId, DustStreamEndpointConstructor>;

export function getStreamEndpoints(
  workspaceConfiguration: WorkspaceConfig,
  inputCondition: Where<EndpointConfig>
) {
  return Object.values(DUST_STREAM_ENDPOINTS).filter((constructor) =>
    isEndpointAvailable(constructor, workspaceConfiguration, inputCondition)
  );
}

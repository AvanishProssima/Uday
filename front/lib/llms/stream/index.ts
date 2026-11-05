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
import { DustAnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_five_global_litellm";
import { DustAnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_six_eu_agent_platform";
import { DustAnthropicClaudeSonnetFourDotSixGlobalAnthropicStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_anthropic";
import { DustAnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm";
import { DustBedrockDevstral2123bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_devstral_2_123b_global_litellm";
import { DustBedrockGemma34bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_gemma_3_4b_global_litellm";
import { DustBedrockGemma312bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_gemma_3_12b_global_litellm";
import { DustBedrockGemma327bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_gemma_3_27b_global_litellm";
import { DustBedrockGlm47FlashGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_glm_4_7_flash_global_litellm";
import { DustBedrockGlm47GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_glm_4_7_global_litellm";
import { DustBedrockGlm5GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_glm_5_global_litellm";
import { DustBedrockGptOss20bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_gpt_oss_20b_global_litellm";
import { DustBedrockGptOss120bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_gpt_oss_120b_global_litellm";
import { DustBedrockKimiK2ThinkingGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_kimi_k2_thinking_global_litellm";
import { DustBedrockKimiK2p5GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_kimi_k2p5_global_litellm";
import { DustBedrockMagistralSmall2509GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_magistral_small_2509_global_litellm";
import { DustBedrockMinimaxM2GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_minimax_m2_global_litellm";
import { DustBedrockMinimaxM2p1GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_minimax_m2p1_global_litellm";
import { DustBedrockMinimaxM2p5GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_minimax_m2p5_global_litellm";
import { DustBedrockMinistral33bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_ministral_3_3b_global_litellm";
import { DustBedrockMinistral38bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_ministral_3_8b_global_litellm";
import { DustBedrockMinistral314bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_ministral_3_14b_global_litellm";
import { DustBedrockMistral7bInstructGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_mistral_7b_instruct_global_litellm";
import { DustBedrockMistralLarge2402GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_mistral_large_2402_global_litellm";
import { DustBedrockMixtral8x7bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_mixtral_8x7b_global_litellm";
import { DustBedrockNemotronNano330bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nemotron_nano_3_30b_global_litellm";
import { DustBedrockNemotronNano9bV2GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nemotron_nano_9b_v2_global_litellm";
import { DustBedrockNemotronNano12bV2GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nemotron_nano_12b_v2_global_litellm";
import { DustBedrockNemotronSuper3120bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nemotron_super_3_120b_global_litellm";
import { DustBedrockNova2LiteGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nova_2_lite_global_litellm";
import { DustBedrockNovaLiteGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nova_lite_global_litellm";
import { DustBedrockNovaMicroGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nova_micro_global_litellm";
import { DustBedrockNovaProGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_nova_pro_global_litellm";
import { DustBedrockQwen332bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_32b_global_litellm";
import { DustBedrockQwen3235bA22bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_235b_a22b_global_litellm";
import { DustBedrockQwen3Coder30bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_coder_30b_global_litellm";
import { DustBedrockQwen3Coder480bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_coder_480b_global_litellm";
import { DustBedrockQwen3CoderNextGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_coder_next_global_litellm";
import { DustBedrockQwen3Next80bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_next_80b_global_litellm";
import { DustBedrockQwen3Vl235bGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/bedrock_qwen3_vl_235b_global_litellm";
import { DustDeepSeekDeepSeekChatGlobalDeepseekStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_chat_global_deepseek";
import { DustDeepSeekDeepSeekChatGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_chat_global_litellm";
import { DustDeepSeekDeepSeekV3P2GlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_v3p2_global_litellm";
import { DustDeepSeekDeepSeekV4ProGlobalFireworksStream } from "@app/lib/llms/stream/endpoints/deepseek_deepseek_v4_pro_global_fireworks";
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
import { DustMistralMistralLargeEuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_large_eu_mistral";
import { DustMistralMistralLargeGlobalLiteLLMStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_large_global_litellm";
import { DustMistralMistralMedium35EuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_medium_3_5_eu_mistral";
import { DustMistralMistralSmallEuropeMistralStream } from "@app/lib/llms/stream/endpoints/mistral_mistral_small_eu_mistral";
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
import { DustZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/llms/stream/endpoints/z_ai_glm_5p3_global_z_ai";
import { DustZAiGlmFiveDotThreeFlashGlobalZaiStream } from "@app/lib/llms/stream/endpoints/z_ai_glm_5p3flash_global_z_ai";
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

  [DustZAiGlmFiveDotTwoGlobalFireworksStream.id]:
    DustZAiGlmFiveDotTwoGlobalFireworksStream,
  [DustZAiGlmFiveDotThreeGlobalZaiStream.id]:
    DustZAiGlmFiveDotThreeGlobalZaiStream,
  [DustZAiGlmFiveDotThreeFlashGlobalZaiStream.id]:
    DustZAiGlmFiveDotThreeFlashGlobalZaiStream,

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
  [DustMistralMistralLargeEuropeMistralStream.id]:
    DustMistralMistralLargeEuropeMistralStream,
  [DustMistralMistralLargeGlobalLiteLLMStream.id]:
    DustMistralMistralLargeGlobalLiteLLMStream,
  [DustMistralMistralMedium35EuropeMistralStream.id]:
    DustMistralMistralMedium35EuropeMistralStream,
  [DustMistralMistralSmallEuropeMistralStream.id]:
    DustMistralMistralSmallEuropeMistralStream,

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
  [DustBedrockNovaProGlobalLiteLLMStream.id]:
    DustBedrockNovaProGlobalLiteLLMStream,
  [DustBedrockNovaLiteGlobalLiteLLMStream.id]:
    DustBedrockNovaLiteGlobalLiteLLMStream,
  [DustBedrockNovaMicroGlobalLiteLLMStream.id]:
    DustBedrockNovaMicroGlobalLiteLLMStream,
  [DustBedrockNova2LiteGlobalLiteLLMStream.id]:
    DustBedrockNova2LiteGlobalLiteLLMStream,
  [DustBedrockGemma34bGlobalLiteLLMStream.id]:
    DustBedrockGemma34bGlobalLiteLLMStream,
  [DustBedrockGemma312bGlobalLiteLLMStream.id]:
    DustBedrockGemma312bGlobalLiteLLMStream,
  [DustBedrockGemma327bGlobalLiteLLMStream.id]:
    DustBedrockGemma327bGlobalLiteLLMStream,
  [DustBedrockMinimaxM2GlobalLiteLLMStream.id]:
    DustBedrockMinimaxM2GlobalLiteLLMStream,
  [DustBedrockMinimaxM2p1GlobalLiteLLMStream.id]:
    DustBedrockMinimaxM2p1GlobalLiteLLMStream,
  [DustBedrockMinimaxM2p5GlobalLiteLLMStream.id]:
    DustBedrockMinimaxM2p5GlobalLiteLLMStream,
  [DustBedrockDevstral2123bGlobalLiteLLMStream.id]:
    DustBedrockDevstral2123bGlobalLiteLLMStream,
  [DustBedrockMagistralSmall2509GlobalLiteLLMStream.id]:
    DustBedrockMagistralSmall2509GlobalLiteLLMStream,
  [DustBedrockMinistral33bGlobalLiteLLMStream.id]:
    DustBedrockMinistral33bGlobalLiteLLMStream,
  [DustBedrockMinistral38bGlobalLiteLLMStream.id]:
    DustBedrockMinistral38bGlobalLiteLLMStream,
  [DustBedrockMinistral314bGlobalLiteLLMStream.id]:
    DustBedrockMinistral314bGlobalLiteLLMStream,
  [DustBedrockMistral7bInstructGlobalLiteLLMStream.id]:
    DustBedrockMistral7bInstructGlobalLiteLLMStream,
  [DustBedrockMistralLarge2402GlobalLiteLLMStream.id]:
    DustBedrockMistralLarge2402GlobalLiteLLMStream,
  [DustBedrockMixtral8x7bGlobalLiteLLMStream.id]:
    DustBedrockMixtral8x7bGlobalLiteLLMStream,
  [DustBedrockKimiK2ThinkingGlobalLiteLLMStream.id]:
    DustBedrockKimiK2ThinkingGlobalLiteLLMStream,
  [DustBedrockKimiK2p5GlobalLiteLLMStream.id]:
    DustBedrockKimiK2p5GlobalLiteLLMStream,
  [DustBedrockNemotronNano12bV2GlobalLiteLLMStream.id]:
    DustBedrockNemotronNano12bV2GlobalLiteLLMStream,
  [DustBedrockNemotronNano330bGlobalLiteLLMStream.id]:
    DustBedrockNemotronNano330bGlobalLiteLLMStream,
  [DustBedrockNemotronNano9bV2GlobalLiteLLMStream.id]:
    DustBedrockNemotronNano9bV2GlobalLiteLLMStream,
  [DustBedrockNemotronSuper3120bGlobalLiteLLMStream.id]:
    DustBedrockNemotronSuper3120bGlobalLiteLLMStream,
  [DustBedrockGptOss120bGlobalLiteLLMStream.id]:
    DustBedrockGptOss120bGlobalLiteLLMStream,
  [DustBedrockGptOss20bGlobalLiteLLMStream.id]:
    DustBedrockGptOss20bGlobalLiteLLMStream,
  [DustBedrockQwen3235bA22bGlobalLiteLLMStream.id]:
    DustBedrockQwen3235bA22bGlobalLiteLLMStream,
  [DustBedrockQwen332bGlobalLiteLLMStream.id]:
    DustBedrockQwen332bGlobalLiteLLMStream,
  [DustBedrockQwen3Coder30bGlobalLiteLLMStream.id]:
    DustBedrockQwen3Coder30bGlobalLiteLLMStream,
  [DustBedrockQwen3Coder480bGlobalLiteLLMStream.id]:
    DustBedrockQwen3Coder480bGlobalLiteLLMStream,
  [DustBedrockQwen3CoderNextGlobalLiteLLMStream.id]:
    DustBedrockQwen3CoderNextGlobalLiteLLMStream,
  [DustBedrockQwen3Next80bGlobalLiteLLMStream.id]:
    DustBedrockQwen3Next80bGlobalLiteLLMStream,
  [DustBedrockQwen3Vl235bGlobalLiteLLMStream.id]:
    DustBedrockQwen3Vl235bGlobalLiteLLMStream,
  [DustBedrockGlm47GlobalLiteLLMStream.id]: DustBedrockGlm47GlobalLiteLLMStream,
  [DustBedrockGlm47FlashGlobalLiteLLMStream.id]:
    DustBedrockGlm47FlashGlobalLiteLLMStream,
  [DustBedrockGlm5GlobalLiteLLMStream.id]: DustBedrockGlm5GlobalLiteLLMStream,
  [DustAnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream.id]:
    DustAnthropicClaudeSonnetFourDotFiveGlobalLiteLLMStream,
} as const satisfies Record<StreamEndpointId, DustStreamEndpointConstructor>;

export function getStreamEndpoints(
  workspaceConfiguration: WorkspaceConfig,
  inputCondition: Where<EndpointConfig>
) {
  return Object.values(DUST_STREAM_ENDPOINTS).filter((constructor) =>
    isEndpointAvailable(constructor, workspaceConfiguration, inputCondition)
  );
}

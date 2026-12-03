import type { StreamEndpointConstructor } from "@app/lib/model_constructors/stream/configuration";
import { AnthropicClaudeFableFiveEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_fable_five_eu_agent_platform";
import { AnthropicClaudeFableFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_fable_five_global_anthropic";
import { AnthropicClaudeFableFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_fable_five_global_litellm";
import { AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_haiku_four_dot_five_eu_agent_platform";
import { AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_haiku_four_dot_five_global_anthropic";
import { AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_haiku_four_dot_five_global_litellm";
import { AnthropicClaudeOpusFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_five_global_anthropic";
import { AnthropicClaudeOpusFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_five_global_litellm";
import { AnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_eight_eu_agent_platform";
import { AnthropicClaudeOpusFourDotEightGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_eight_global_anthropic";
import { AnthropicClaudeOpusFourDotEightGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_eight_global_litellm";
import { AnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_seven_eu_agent_platform";
import { AnthropicClaudeOpusFourDotSevenGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_seven_global_anthropic";
import { AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_seven_global_litellm";
import { AnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_six_eu_agent_platform";
import { AnthropicClaudeOpusFourDotSixGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_six_global_anthropic";
import { AnthropicClaudeOpusFourDotSixGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_opus_four_dot_six_global_litellm";
import { AnthropicClaudeSonnetFiveEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_five_eu_agent_platform";
import { AnthropicClaudeSonnetFiveGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_five_global_anthropic";
import { AnthropicClaudeSonnetFiveGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_five_global_litellm";
import { AnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_six_eu_agent_platform";
import { AnthropicClaudeSonnetFourDotSixGlobalAnthropicStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_anthropic";
import { AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm";
import { BedrockDeepSeekV3GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_deepseek_v3_global_litellm";
import { BedrockDevstral2123bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_devstral_2_123b_global_litellm";
import { BedrockErgo1GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ergo_1_global_litellm";
import { BedrockGemma34bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gemma_3_4b_global_litellm";
import { BedrockGemma312bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gemma_3_12b_global_litellm";
import { BedrockGemma327bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gemma_3_27b_global_litellm";
import { BedrockGlm47FlashGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_4_7_flash_global_litellm";
import { BedrockGlm47GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_4_7_global_litellm";
import { BedrockGlm5GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_glm_5_global_litellm";
import { BedrockGptOss20bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gpt_oss_20b_global_litellm";
import { BedrockGptOss120bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_gpt_oss_120b_global_litellm";
import { BedrockKimiK2ThinkingGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k2_thinking_global_litellm";
import { BedrockKimiK2p5GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k2p5_global_litellm";
import { BedrockKimiK3BedrockGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k3_bedrock_global_litellm";
import { BedrockKimiK31BedrockGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_kimi_k31_bedrock_global_litellm";
import { BedrockMagistralSmall2509GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_magistral_small_2509_global_litellm";
import { BedrockMinimaxM2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2_global_litellm";
import { BedrockMinimaxM2p1GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2p1_global_litellm";
import { BedrockMinimaxM2p5GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_minimax_m2p5_global_litellm";
import { BedrockMinistral33bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ministral_3_3b_global_litellm";
import { BedrockMinistral38bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ministral_3_8b_global_litellm";
import { BedrockMinistral314bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_ministral_3_14b_global_litellm";
import { BedrockMistralLarge2402GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_mistral_large_2402_global_litellm";
import { BedrockNemotronNano330bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_3_30b_global_litellm";
import { BedrockNemotronNano9bV2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_9b_v2_global_litellm";
import { BedrockNemotronNano12bV2GlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_nano_12b_v2_global_litellm";
import { BedrockNemotronSuper3120bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nemotron_super_3_120b_global_litellm";
import { BedrockNova2LiteGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_2_lite_global_litellm";
import { BedrockNovaLiteGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_lite_global_litellm";
import { BedrockNovaMicroGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_micro_global_litellm";
import { BedrockNovaProGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_nova_pro_global_litellm";
import { BedrockQwen332bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_32b_global_litellm";
import { BedrockQwen3235bA22bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_235b_a22b_global_litellm";
import { BedrockQwen3Coder30bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_30b_global_litellm";
import { BedrockQwen3Coder480bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_480b_global_litellm";
import { BedrockQwen3CoderNextGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_coder_next_global_litellm";
import { BedrockQwen3Next80bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_next_80b_global_litellm";
import { BedrockQwen3Vl235bGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/bedrock_qwen3_vl_235b_global_litellm";
import { DeepSeekDeepSeekChatGlobalDeepseekStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_deepseek";
import { DeepSeekDeepSeekChatGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_litellm";
import { DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4p1_flash_1017_global_fireworks";
import { DeepSeekDeepSeekV4p1FlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/deepseek_deepseek_v4p1_flash_global_fireworks";
import { FireworksEmber1GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_ember_1_global_fireworks";
import { FireworksHy4FlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_hy4_flash_global_fireworks";
import { FireworksInkling2MiniGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_inkling_2_mini_global_fireworks";
import { FireworksInkling2SmallGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_inkling_2_small_global_fireworks";
import { FireworksMinimaxM3GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_minimax_m3_global_fireworks";
import { FireworksMinimaxM3p1FlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_minimax_m3p1_flash_global_fireworks";
import { FireworksMuseSparkOpenGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_muse_spark_open_global_fireworks";
import { FireworksNemotron3UltraGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_nemotron_3_ultra_nvfp4_global_fireworks";
import { FireworksNemotronLightning35GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_nemotron_lightning_3p5_30b_a3b_global_fireworks";
import { FireworksQwen3p8A95bGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen3p8_2p4t_a95b_global_fireworks";
import { FireworksQwen3p8MaxGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen3p8_max_global_fireworks";
import { FireworksQwen4MaxGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/fireworks_qwen4_max_global_fireworks";
import { GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_flash_lite_global_agent_platform";
import { GoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_flash_lite_global_google_ai_studio";
import { GoogleGeminiThreeDotOneProGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_pro_global_agent_platform";
import { GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_1_pro_global_google_ai_studio";
import { GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_5_flash_global_agent_platform";
import { GoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_5_flash_global_google_ai_studio";
import { GoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_5_flash_lite_global_agent_platform";
import { GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_5_flash_lite_global_google_ai_studio";
import { GoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_6_flash_global_agent_platform";
import { GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream } from "@app/lib/model_constructors/stream/endpoints/google_gemini_3_6_flash_global_google_ai_studio";
import { MistralCodestralEuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_codestral_eu_mistral";
import { MistralMistralLargeEuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_large_eu_mistral";
import { MistralMistralLargeGlobalLiteLLMStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_large_global_litellm";
import { MistralMistralMedium35EuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_medium_3_5_eu_mistral";
import { MistralMistralSmallEuropeMistralStream } from "@app/lib/model_constructors/stream/endpoints/mistral_mistral_small_eu_mistral";
import { MoonshotAiKimiK3GlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k3_global_fireworks";
import { MoonshotAiKimiK3p1ProGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/moonshot_ai_kimi_k3p1_pro_global_fireworks";
import { NoopNoopGlobalNoopStream } from "@app/lib/model_constructors/stream/endpoints/noop_noop_global_noop";
import { OpenAIGptFiveDotFiveEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_five_eu_openai_responses";
import { OpenAIGptFiveDotFiveGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_five_global_openai_responses";
import { OpenAIGptFiveDotFourEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_eu_openai_responses";
import { OpenAIGptFiveDotFourGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_global_openai_responses";
import { OpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_mini_eu_openai_responses";
import { OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_mini_global_openai_responses";
import { OpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_nano_eu_openai_responses";
import { OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_four_nano_global_openai_responses";
import { OpenAIGptFiveDotOneEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_one_eu_openai_responses";
import { OpenAIGptFiveDotOneGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_one_global_openai_responses";
import { OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_luna_eu_openai_responses";
import { OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_luna_global_openai_responses";
import { OpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_sol_eu_openai_responses";
import { OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_sol_global_openai_responses";
import { OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_terra_eu_openai_responses";
import { OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_six_terra_global_openai_responses";
import { OpenAIGptFiveDotTwoEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_two_eu_openai_responses";
import { OpenAIGptFiveDotTwoGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_dot_two_global_openai_responses";
import { OpenAIGptFiveEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_eu_openai_responses";
import { OpenAIGptFiveGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_global_openai_responses";
import { OpenAIGptFiveMiniEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_mini_eu_openai_responses";
import { OpenAIGptFiveMiniGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_mini_global_openai_responses";
import { OpenAIGptFiveNanoEuropeOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_nano_eu_openai_responses";
import { OpenAIGptFiveNanoGlobalOpenAIResponsesStream } from "@app/lib/model_constructors/stream/endpoints/openai_gpt_five_nano_global_openai_responses";
import { XaiGrokFourDotFiveGlobalXaiStream } from "@app/lib/model_constructors/stream/endpoints/xai_grok_four_dot_five_global_xai";
import { ZAiGlmFiveDotThreeFlashGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_flash_global_fireworks";
import { ZAiGlmFiveDotThreeGlobalFireworksStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_fireworks";
import { ZAiGlmFiveDotThreeGlobalZaiStream } from "@app/lib/model_constructors/stream/endpoints/z_ai_glm_5p3_global_z_ai";

export const STREAM_ENDPOINTS = {
  [AnthropicClaudeFableFiveEuropeAgentPlatformStream.id]:
    AnthropicClaudeFableFiveEuropeAgentPlatformStream,
  [AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream.id]:
    AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream,
  [AnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream.id]:
    AnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream,
  [AnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream.id]:
    AnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream,
  [AnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream.id]:
    AnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream,
  [AnthropicClaudeSonnetFiveEuropeAgentPlatformStream.id]:
    AnthropicClaudeSonnetFiveEuropeAgentPlatformStream,
  [AnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream.id]:
    AnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream,
  [GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream,
  [GoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream,
  [GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream,
  [GoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream,
  [GoogleGeminiThreeDotOneProGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotOneProGlobalAgentPlatformStream,
  [AnthropicClaudeFableFiveGlobalAnthropicStream.id]:
    AnthropicClaudeFableFiveGlobalAnthropicStream,
  [AnthropicClaudeFableFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeFableFiveGlobalLiteLLMStream,
  [AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream.id]:
    AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream,
  [AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream,
  [AnthropicClaudeOpusFiveGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFiveGlobalAnthropicStream,
  [AnthropicClaudeOpusFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFiveGlobalLiteLLMStream,
  [AnthropicClaudeOpusFourDotEightGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFourDotEightGlobalAnthropicStream,
  [AnthropicClaudeOpusFourDotEightGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFourDotEightGlobalLiteLLMStream,
  [AnthropicClaudeOpusFourDotSevenGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFourDotSevenGlobalAnthropicStream,
  [AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream,
  [AnthropicClaudeOpusFourDotSixGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFourDotSixGlobalAnthropicStream,
  [AnthropicClaudeOpusFourDotSixGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFourDotSixGlobalLiteLLMStream,
  [AnthropicClaudeSonnetFiveGlobalAnthropicStream.id]:
    AnthropicClaudeSonnetFiveGlobalAnthropicStream,
  [AnthropicClaudeSonnetFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeSonnetFiveGlobalLiteLLMStream,
  [AnthropicClaudeSonnetFourDotSixGlobalAnthropicStream.id]:
    AnthropicClaudeSonnetFourDotSixGlobalAnthropicStream,
  [AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream.id]:
    AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream,
  [DeepSeekDeepSeekChatGlobalDeepseekStream.id]:
    DeepSeekDeepSeekChatGlobalDeepseekStream,
  [DeepSeekDeepSeekChatGlobalLiteLLMStream.id]:
    DeepSeekDeepSeekChatGlobalLiteLLMStream,
  [ZAiGlmFiveDotThreeGlobalZaiStream.id]: ZAiGlmFiveDotThreeGlobalZaiStream,
  [MoonshotAiKimiK3GlobalFireworksStream.id]:
    MoonshotAiKimiK3GlobalFireworksStream,
  [FireworksHy4FlashGlobalFireworksStream.id]:
    FireworksHy4FlashGlobalFireworksStream,
  [FireworksMuseSparkOpenGlobalFireworksStream.id]:
    FireworksMuseSparkOpenGlobalFireworksStream,
  [FireworksInkling2MiniGlobalFireworksStream.id]:
    FireworksInkling2MiniGlobalFireworksStream,
  [FireworksInkling2SmallGlobalFireworksStream.id]:
    FireworksInkling2SmallGlobalFireworksStream,
  [FireworksEmber1GlobalFireworksStream.id]:
    FireworksEmber1GlobalFireworksStream,
  [DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream.id]:
    DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream,
  [DeepSeekDeepSeekV4p1FlashGlobalFireworksStream.id]:
    DeepSeekDeepSeekV4p1FlashGlobalFireworksStream,
  [FireworksQwen3p8A95bGlobalFireworksStream.id]:
    FireworksQwen3p8A95bGlobalFireworksStream,
  [FireworksQwen4MaxGlobalFireworksStream.id]:
    FireworksQwen4MaxGlobalFireworksStream,
  [FireworksQwen3p8MaxGlobalFireworksStream.id]:
    FireworksQwen3p8MaxGlobalFireworksStream,
  [MoonshotAiKimiK3p1ProGlobalFireworksStream.id]:
    MoonshotAiKimiK3p1ProGlobalFireworksStream,
  [FireworksNemotronLightning35GlobalFireworksStream.id]:
    FireworksNemotronLightning35GlobalFireworksStream,
  [FireworksNemotron3UltraGlobalFireworksStream.id]:
    FireworksNemotron3UltraGlobalFireworksStream,
  [FireworksMinimaxM3p1FlashGlobalFireworksStream.id]:
    FireworksMinimaxM3p1FlashGlobalFireworksStream,
  [FireworksMinimaxM3GlobalFireworksStream.id]:
    FireworksMinimaxM3GlobalFireworksStream,
  [ZAiGlmFiveDotThreeFlashGlobalFireworksStream.id]:
    ZAiGlmFiveDotThreeFlashGlobalFireworksStream,
  [ZAiGlmFiveDotThreeGlobalFireworksStream.id]:
    ZAiGlmFiveDotThreeGlobalFireworksStream,
  [GoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream,
  [GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream,
  [GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream,
  [GoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream,
  [GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream,
  [MistralCodestralEuropeMistralStream.id]: MistralCodestralEuropeMistralStream,
  [MistralMistralLargeEuropeMistralStream.id]:
    MistralMistralLargeEuropeMistralStream,
  [MistralMistralLargeGlobalLiteLLMStream.id]:
    MistralMistralLargeGlobalLiteLLMStream,
  [MistralMistralMedium35EuropeMistralStream.id]:
    MistralMistralMedium35EuropeMistralStream,
  [MistralMistralSmallEuropeMistralStream.id]:
    MistralMistralSmallEuropeMistralStream,
  [NoopNoopGlobalNoopStream.id]: NoopNoopGlobalNoopStream,
  [OpenAIGptFiveDotFiveEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFiveEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotFourEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotOneEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotOneEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotTwoEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotTwoEuropeOpenAIResponsesStream,
  [OpenAIGptFiveMiniEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveMiniEuropeOpenAIResponsesStream,
  [OpenAIGptFiveNanoEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveNanoEuropeOpenAIResponsesStream,
  [OpenAIGptFiveEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveEuropeOpenAIResponsesStream,
  [OpenAIGptFiveDotFiveGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFiveGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotFourGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotOneGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotOneGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream,
  [OpenAIGptFiveDotTwoGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotTwoGlobalOpenAIResponsesStream,
  [OpenAIGptFiveMiniGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveMiniGlobalOpenAIResponsesStream,
  [OpenAIGptFiveNanoGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveNanoGlobalOpenAIResponsesStream,
  [OpenAIGptFiveGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveGlobalOpenAIResponsesStream,
  [XaiGrokFourDotFiveGlobalXaiStream.id]: XaiGrokFourDotFiveGlobalXaiStream,
  [BedrockNovaProGlobalLiteLLMStream.id]: BedrockNovaProGlobalLiteLLMStream,
  [BedrockNovaLiteGlobalLiteLLMStream.id]: BedrockNovaLiteGlobalLiteLLMStream,
  [BedrockNovaMicroGlobalLiteLLMStream.id]: BedrockNovaMicroGlobalLiteLLMStream,
  [BedrockNova2LiteGlobalLiteLLMStream.id]: BedrockNova2LiteGlobalLiteLLMStream,
  [BedrockGemma34bGlobalLiteLLMStream.id]: BedrockGemma34bGlobalLiteLLMStream,
  [BedrockGemma312bGlobalLiteLLMStream.id]: BedrockGemma312bGlobalLiteLLMStream,
  [BedrockGemma327bGlobalLiteLLMStream.id]: BedrockGemma327bGlobalLiteLLMStream,
  [BedrockMinimaxM2GlobalLiteLLMStream.id]: BedrockMinimaxM2GlobalLiteLLMStream,
  [BedrockMinimaxM2p1GlobalLiteLLMStream.id]:
    BedrockMinimaxM2p1GlobalLiteLLMStream,
  [BedrockMinimaxM2p5GlobalLiteLLMStream.id]:
    BedrockMinimaxM2p5GlobalLiteLLMStream,
  [BedrockDevstral2123bGlobalLiteLLMStream.id]:
    BedrockDevstral2123bGlobalLiteLLMStream,
  [BedrockMagistralSmall2509GlobalLiteLLMStream.id]:
    BedrockMagistralSmall2509GlobalLiteLLMStream,
  [BedrockMinistral33bGlobalLiteLLMStream.id]:
    BedrockMinistral33bGlobalLiteLLMStream,
  [BedrockMinistral38bGlobalLiteLLMStream.id]:
    BedrockMinistral38bGlobalLiteLLMStream,
  [BedrockMinistral314bGlobalLiteLLMStream.id]:
    BedrockMinistral314bGlobalLiteLLMStream,
  [BedrockMistralLarge2402GlobalLiteLLMStream.id]:
    BedrockMistralLarge2402GlobalLiteLLMStream,
  [BedrockKimiK2ThinkingGlobalLiteLLMStream.id]:
    BedrockKimiK2ThinkingGlobalLiteLLMStream,
  [BedrockKimiK2p5GlobalLiteLLMStream.id]: BedrockKimiK2p5GlobalLiteLLMStream,
  [BedrockNemotronNano12bV2GlobalLiteLLMStream.id]:
    BedrockNemotronNano12bV2GlobalLiteLLMStream,
  [BedrockNemotronNano330bGlobalLiteLLMStream.id]:
    BedrockNemotronNano330bGlobalLiteLLMStream,
  [BedrockNemotronNano9bV2GlobalLiteLLMStream.id]:
    BedrockNemotronNano9bV2GlobalLiteLLMStream,
  [BedrockNemotronSuper3120bGlobalLiteLLMStream.id]:
    BedrockNemotronSuper3120bGlobalLiteLLMStream,
  [BedrockGptOss120bGlobalLiteLLMStream.id]:
    BedrockGptOss120bGlobalLiteLLMStream,
  [BedrockGptOss20bGlobalLiteLLMStream.id]: BedrockGptOss20bGlobalLiteLLMStream,
  [BedrockQwen3235bA22bGlobalLiteLLMStream.id]:
    BedrockQwen3235bA22bGlobalLiteLLMStream,
  [BedrockQwen332bGlobalLiteLLMStream.id]: BedrockQwen332bGlobalLiteLLMStream,
  [BedrockQwen3Coder30bGlobalLiteLLMStream.id]:
    BedrockQwen3Coder30bGlobalLiteLLMStream,
  [BedrockQwen3Coder480bGlobalLiteLLMStream.id]:
    BedrockQwen3Coder480bGlobalLiteLLMStream,
  [BedrockQwen3CoderNextGlobalLiteLLMStream.id]:
    BedrockQwen3CoderNextGlobalLiteLLMStream,
  [BedrockQwen3Next80bGlobalLiteLLMStream.id]:
    BedrockQwen3Next80bGlobalLiteLLMStream,
  [BedrockQwen3Vl235bGlobalLiteLLMStream.id]:
    BedrockQwen3Vl235bGlobalLiteLLMStream,
  [BedrockGlm47GlobalLiteLLMStream.id]: BedrockGlm47GlobalLiteLLMStream,
  [BedrockGlm47FlashGlobalLiteLLMStream.id]:
    BedrockGlm47FlashGlobalLiteLLMStream,
  [BedrockGlm5GlobalLiteLLMStream.id]: BedrockGlm5GlobalLiteLLMStream,
  [BedrockKimiK31BedrockGlobalLiteLLMStream.id]:
    BedrockKimiK31BedrockGlobalLiteLLMStream,
  [BedrockKimiK3BedrockGlobalLiteLLMStream.id]:
    BedrockKimiK3BedrockGlobalLiteLLMStream,
  [BedrockDeepSeekV3GlobalLiteLLMStream.id]:
    BedrockDeepSeekV3GlobalLiteLLMStream,
  [BedrockErgo1GlobalLiteLLMStream.id]: BedrockErgo1GlobalLiteLLMStream,
} as const satisfies Record<string, StreamEndpointConstructor>;

export type StreamEndpointId = keyof typeof STREAM_ENDPOINTS;

// Completeness map: every stream endpoint must have a corresponding test
// setup here. The `satisfies Record<StreamEndpointId, StreamSetup>` fails to
// type-check when a new endpoint is added to `STREAM_ENDPOINTS` without a
// matching test file exporting its `setup`, forcing the test to be written.
import type { StreamEndpointId } from "@app/lib/model_constructors/stream";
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
import { AnthropicClaudeFableFiveEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_fable_five_eu_agent_platform.test";
import { AnthropicClaudeFableFiveGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_fable_five_global_anthropic.test";
import { AnthropicClaudeFableFiveGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_fable_five_global_litellm.test";
import { AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_haiku_four_dot_five_eu_agent_platform.test";
import { AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_haiku_four_dot_five_global_anthropic.test";
import { AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_haiku_four_dot_five_global_litellm.test";
import { AnthropicClaudeOpusFiveGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_five_global_anthropic.test";
import { AnthropicClaudeOpusFiveGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_five_global_litellm.test";
import { AnthropicClaudeOpusFourDotEightEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_eight_eu_agent_platform.test";
import { AnthropicClaudeOpusFourDotEightGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_eight_global_anthropic.test";
import { AnthropicClaudeOpusFourDotEightGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_eight_global_litellm.test";
import { AnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_seven_eu_agent_platform.test";
import { AnthropicClaudeOpusFourDotSevenGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_seven_global_anthropic.test";
import { AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_seven_global_litellm.test";
import { AnthropicClaudeOpusFourDotSixEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_six_eu_agent_platform.test";
import { AnthropicClaudeOpusFourDotSixGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_six_global_anthropic.test";
import { AnthropicClaudeOpusFourDotSixGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_opus_four_dot_six_global_litellm.test";
import { AnthropicClaudeSonnetFiveEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_sonnet_five_eu_agent_platform.test";
import { AnthropicClaudeSonnetFiveGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_sonnet_five_global_anthropic.test";
import { AnthropicClaudeSonnetFiveGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_sonnet_five_global_litellm.test";
import { AnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_sonnet_four_dot_six_eu_agent_platform.test";
import { AnthropicClaudeSonnetFourDotSixGlobalAnthropicStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_sonnet_four_dot_six_global_anthropic.test";
import { AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/anthropic_claude_sonnet_four_dot_six_global_litellm.test";
import { BedrockDeepSeekV3GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_deepseek_v3_global_litellm.test";
import { BedrockDevstral2123bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_devstral_2_123b_global_litellm.test";
import { BedrockErgo1GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_ergo_1_global_litellm.test";
import { BedrockGemma34bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_gemma_3_4b_global_litellm.test";
import { BedrockGemma312bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_gemma_3_12b_global_litellm.test";
import { BedrockGemma327bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_gemma_3_27b_global_litellm.test";
import { BedrockGlm47FlashGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_glm_4_7_flash_global_litellm.test";
import { BedrockGlm47GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_glm_4_7_global_litellm.test";
import { BedrockGlm5GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_glm_5_global_litellm.test";
import { BedrockGptOss20bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_gpt_oss_20b_global_litellm.test";
import { BedrockGptOss120bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_gpt_oss_120b_global_litellm.test";
import { BedrockKimiK2ThinkingGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_kimi_k2_thinking_global_litellm.test";
import { BedrockKimiK2p5GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_kimi_k2p5_global_litellm.test";
import { BedrockKimiK3BedrockGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_kimi_k3_bedrock_global_litellm.test";
import { BedrockKimiK31BedrockGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_kimi_k31_bedrock_global_litellm.test";
import { BedrockMagistralSmall2509GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_magistral_small_2509_global_litellm.test";
import { BedrockMinimaxM2GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_minimax_m2_global_litellm.test";
import { BedrockMinimaxM2p1GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_minimax_m2p1_global_litellm.test";
import { BedrockMinimaxM2p5GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_minimax_m2p5_global_litellm.test";
import { BedrockMinistral33bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_ministral_3_3b_global_litellm.test";
import { BedrockMinistral38bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_ministral_3_8b_global_litellm.test";
import { BedrockMinistral314bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_ministral_3_14b_global_litellm.test";
import { BedrockMistralLarge2402GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_mistral_large_2402_global_litellm.test";
import { BedrockNemotronNano330bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nemotron_nano_3_30b_global_litellm.test";
import { BedrockNemotronNano9bV2GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nemotron_nano_9b_v2_global_litellm.test";
import { BedrockNemotronNano12bV2GlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nemotron_nano_12b_v2_global_litellm.test";
import { BedrockNemotronSuper3120bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nemotron_super_3_120b_global_litellm.test";
import { BedrockNova2LiteGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nova_2_lite_global_litellm.test";
import { BedrockNovaLiteGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nova_lite_global_litellm.test";
import { BedrockNovaMicroGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nova_micro_global_litellm.test";
import { BedrockNovaProGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_nova_pro_global_litellm.test";
import { BedrockQwen332bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_32b_global_litellm.test";
import { BedrockQwen3235bA22bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_235b_a22b_global_litellm.test";
import { BedrockQwen3Coder30bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_coder_30b_global_litellm.test";
import { BedrockQwen3Coder480bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_coder_480b_global_litellm.test";
import { BedrockQwen3CoderNextGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_coder_next_global_litellm.test";
import { BedrockQwen3Next80bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_next_80b_global_litellm.test";
import { BedrockQwen3Vl235bGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/bedrock_qwen3_vl_235b_global_litellm.test";
import { DeepSeekDeepSeekChatGlobalDeepseekStreamSetup } from "@app/lib/model_constructors/test/endpoints/deepseek_deepseek_chat_global_deepseek.test";
import { DeepSeekDeepSeekChatGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/deepseek_deepseek_chat_global_litellm.test";
import { DeepSeekDeepSeekV4p1Flash1017Setup } from "@app/lib/model_constructors/test/endpoints/deepseek_deepseek_v4p1_flash_1017_global_fireworks.test";
import { DeepSeekDeepSeekV4p1FlashSetup } from "@app/lib/model_constructors/test/endpoints/deepseek_deepseek_v4p1_flash_global_fireworks.test";
import { FireworksEmber1Setup } from "@app/lib/model_constructors/test/endpoints/fireworks_ember_1_global_fireworks.test";
import { FireworksHy4FlashSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_hy4_flash_global_fireworks.test";
import { FireworksInkling2MiniSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_inkling_2_mini_global_fireworks.test";
import { FireworksInkling2SmallSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_inkling_2_small_global_fireworks.test";
import { FireworksMinimaxM3Setup } from "@app/lib/model_constructors/test/endpoints/fireworks_minimax_m3_global_fireworks.test";
import { FireworksMinimaxM3p1FlashSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_minimax_m3p1_flash_global_fireworks.test";
import { FireworksMuseSparkOpenSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_muse_spark_open_global_fireworks.test";
import { FireworksNemotron3UltraSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_nemotron_3_ultra_nvfp4_global_fireworks.test";
import { FireworksNemotronLightning35Setup } from "@app/lib/model_constructors/test/endpoints/fireworks_nemotron_lightning_3p5_30b_a3b_global_fireworks.test";
import { FireworksQwen3p8A95bSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_qwen3p8_2p4t_a95b_global_fireworks.test";
import { FireworksQwen3p8MaxSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_qwen3p8_max_global_fireworks.test";
import { FireworksQwen4MaxSetup } from "@app/lib/model_constructors/test/endpoints/fireworks_qwen4_max_global_fireworks.test";
import { GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_1_flash_lite_global_agent_platform.test";
import { GoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_1_flash_lite_global_google_ai_studio.test";
import { GoogleGeminiThreeDotOneProGlobalAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_1_pro_global_agent_platform.test";
import { GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_1_pro_global_google_ai_studio.test";
import { GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_5_flash_global_agent_platform.test";
import { GoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_5_flash_global_google_ai_studio.test";
import { GoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_5_flash_lite_global_agent_platform.test";
import { GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_5_flash_lite_global_google_ai_studio.test";
import { GoogleGeminiThreeDotSixFlashGlobalAgentPlatformStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_6_flash_global_agent_platform.test";
import { GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStreamSetup } from "@app/lib/model_constructors/test/endpoints/google_gemini_3_6_flash_global_google_ai_studio.test";
import { MistralCodestralEuropeMistralStreamSetup } from "@app/lib/model_constructors/test/endpoints/mistral_codestral_eu_mistral.test";
import { MistralMistralLargeEuropeMistralStreamSetup } from "@app/lib/model_constructors/test/endpoints/mistral_mistral_large_eu_mistral.test";
import { MistralMistralLargeGlobalLiteLLMStreamSetup } from "@app/lib/model_constructors/test/endpoints/mistral_mistral_large_global_litellm.test";
import { MistralMistralMedium35EuropeMistralStreamSetup } from "@app/lib/model_constructors/test/endpoints/mistral_mistral_medium_3_5_eu_mistral.test";
import { MistralMistralSmallEuropeMistralStreamSetup } from "@app/lib/model_constructors/test/endpoints/mistral_mistral_small_eu_mistral.test";
import { MoonshotAiKimiK3GlobalFireworksStreamSetup } from "@app/lib/model_constructors/test/endpoints/moonshot_ai_kimi_k3_global_fireworks.test";
import { MoonshotAiKimiK3p1ProSetup } from "@app/lib/model_constructors/test/endpoints/moonshot_ai_kimi_k3p1_pro_global_fireworks.test";
import { NoopNoopGlobalNoopStreamSetup } from "@app/lib/model_constructors/test/endpoints/noop_noop_global_noop.test";
import { OpenAIGptFiveDotFiveEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_five_eu_openai_responses.test";
import { OpenAIGptFiveDotFiveGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_five_global_openai_responses.test";
import { OpenAIGptFiveDotFourEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_four_eu_openai_responses.test";
import { OpenAIGptFiveDotFourGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_four_global_openai_responses.test";
import { OpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_four_mini_eu_openai_responses.test";
import { OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_four_mini_global_openai_responses.test";
import { OpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_four_nano_eu_openai_responses.test";
import { OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_four_nano_global_openai_responses.test";
import { OpenAIGptFiveDotOneEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_one_eu_openai_responses.test";
import { OpenAIGptFiveDotOneGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_one_global_openai_responses.test";
import { OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_six_luna_eu_openai_responses.test";
import { OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_six_luna_global_openai_responses.test";
import { OpenAIGptFiveDotSixSolEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_six_sol_eu_openai_responses.test";
import { OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_six_sol_global_openai_responses.test";
import { OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_six_terra_eu_openai_responses.test";
import { OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_six_terra_global_openai_responses.test";
import { OpenAIGptFiveDotTwoEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_two_eu_openai_responses.test";
import { OpenAIGptFiveDotTwoGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_dot_two_global_openai_responses.test";
import { OpenAIGptFiveEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_eu_openai_responses.test";
import { OpenAIGptFiveGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_global_openai_responses.test";
import { OpenAIGptFiveMiniEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_mini_eu_openai_responses.test";
import { OpenAIGptFiveMiniGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_mini_global_openai_responses.test";
import { OpenAIGptFiveNanoEuropeOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_nano_eu_openai_responses.test";
import { OpenAIGptFiveNanoGlobalOpenAIResponsesStreamSetup } from "@app/lib/model_constructors/test/endpoints/openai_gpt_five_nano_global_openai_responses.test";
import { XaiGrokFourDotFiveGlobalXaiStreamSetup } from "@app/lib/model_constructors/test/endpoints/xai_grok_four_dot_five_global_xai.test";
import { ZAiGlmFiveDotThreeFlashSetup } from "@app/lib/model_constructors/test/endpoints/z_ai_glm_5p3_flash_global_fireworks.test";
import { ZAiGlmFiveDotThreeSetup } from "@app/lib/model_constructors/test/endpoints/z_ai_glm_5p3_global_fireworks.test";
import { ZAiGlmFiveDotThreeGlobalZaiStreamSetup } from "@app/lib/model_constructors/test/endpoints/z_ai_glm_5p3_global_z_ai.test";
import type { StreamSetup } from "@app/lib/model_constructors/test/setup";

export const STREAM_ENDPOINT_SETUPS = {
  [AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStream.id]:
    AnthropicClaudeHaikuFourDotFiveEuropeAgentPlatformStreamSetup,
  [AnthropicClaudeOpusFourDotEightEuropeAgentPlatformStream.id]:
    AnthropicClaudeOpusFourDotEightEuropeAgentPlatformStreamSetup,
  [AnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStream.id]:
    AnthropicClaudeOpusFourDotSevenEuropeAgentPlatformStreamSetup,
  [AnthropicClaudeOpusFourDotSixEuropeAgentPlatformStream.id]:
    AnthropicClaudeOpusFourDotSixEuropeAgentPlatformStreamSetup,
  [AnthropicClaudeSonnetFiveEuropeAgentPlatformStream.id]:
    AnthropicClaudeSonnetFiveEuropeAgentPlatformStreamSetup,
  [AnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStream.id]:
    AnthropicClaudeSonnetFourDotSixEuropeAgentPlatformStreamSetup,
  [GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotFiveFlashGlobalAgentPlatformStreamSetup,
  [GoogleGeminiThreeDotSixFlashGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotSixFlashGlobalAgentPlatformStreamSetup,
  [GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotOneFlashLiteGlobalAgentPlatformStreamSetup,
  [GoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotFiveFlashLiteGlobalAgentPlatformStreamSetup,
  [GoogleGeminiThreeDotOneProGlobalAgentPlatformStream.id]:
    GoogleGeminiThreeDotOneProGlobalAgentPlatformStreamSetup,
  [AnthropicClaudeFableFiveEuropeAgentPlatformStream.id]:
    AnthropicClaudeFableFiveEuropeAgentPlatformStreamSetup,
  [AnthropicClaudeFableFiveGlobalAnthropicStream.id]:
    AnthropicClaudeFableFiveGlobalAnthropicStreamSetup,
  [AnthropicClaudeFableFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeFableFiveGlobalLiteLLMStreamSetup,
  [AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStream.id]:
    AnthropicClaudeHaikuFourDotFiveGlobalAnthropicStreamSetup,
  [AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeHaikuFourDotFiveGlobalLiteLLMStreamSetup,
  [AnthropicClaudeOpusFiveGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFiveGlobalAnthropicStreamSetup,
  [AnthropicClaudeOpusFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFiveGlobalLiteLLMStreamSetup,
  [AnthropicClaudeOpusFourDotEightGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFourDotEightGlobalAnthropicStreamSetup,
  [AnthropicClaudeOpusFourDotEightGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFourDotEightGlobalLiteLLMStreamSetup,
  [AnthropicClaudeOpusFourDotSevenGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFourDotSevenGlobalAnthropicStreamSetup,
  [AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFourDotSevenGlobalLiteLLMStreamSetup,
  [AnthropicClaudeOpusFourDotSixGlobalAnthropicStream.id]:
    AnthropicClaudeOpusFourDotSixGlobalAnthropicStreamSetup,
  [AnthropicClaudeOpusFourDotSixGlobalLiteLLMStream.id]:
    AnthropicClaudeOpusFourDotSixGlobalLiteLLMStreamSetup,
  [AnthropicClaudeSonnetFiveGlobalAnthropicStream.id]:
    AnthropicClaudeSonnetFiveGlobalAnthropicStreamSetup,
  [AnthropicClaudeSonnetFiveGlobalLiteLLMStream.id]:
    AnthropicClaudeSonnetFiveGlobalLiteLLMStreamSetup,
  [AnthropicClaudeSonnetFourDotSixGlobalAnthropicStream.id]:
    AnthropicClaudeSonnetFourDotSixGlobalAnthropicStreamSetup,
  [AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStream.id]:
    AnthropicClaudeSonnetFourDotSixGlobalLiteLLMStreamSetup,
  [DeepSeekDeepSeekChatGlobalDeepseekStream.id]:
    DeepSeekDeepSeekChatGlobalDeepseekStreamSetup,
  [DeepSeekDeepSeekChatGlobalLiteLLMStream.id]:
    DeepSeekDeepSeekChatGlobalLiteLLMStreamSetup,
  [ZAiGlmFiveDotThreeGlobalZaiStream.id]:
    ZAiGlmFiveDotThreeGlobalZaiStreamSetup,
  [MoonshotAiKimiK3GlobalFireworksStream.id]:
    MoonshotAiKimiK3GlobalFireworksStreamSetup,
  [FireworksHy4FlashGlobalFireworksStream.id]: FireworksHy4FlashSetup,
  [FireworksMuseSparkOpenGlobalFireworksStream.id]: FireworksMuseSparkOpenSetup,
  [FireworksInkling2MiniGlobalFireworksStream.id]: FireworksInkling2MiniSetup,
  [FireworksInkling2SmallGlobalFireworksStream.id]: FireworksInkling2SmallSetup,
  [FireworksEmber1GlobalFireworksStream.id]: FireworksEmber1Setup,
  [DeepSeekDeepSeekV4p1Flash1017GlobalFireworksStream.id]:
    DeepSeekDeepSeekV4p1Flash1017Setup,
  [DeepSeekDeepSeekV4p1FlashGlobalFireworksStream.id]:
    DeepSeekDeepSeekV4p1FlashSetup,
  [FireworksQwen3p8A95bGlobalFireworksStream.id]: FireworksQwen3p8A95bSetup,
  [FireworksQwen4MaxGlobalFireworksStream.id]: FireworksQwen4MaxSetup,
  [FireworksQwen3p8MaxGlobalFireworksStream.id]: FireworksQwen3p8MaxSetup,
  [MoonshotAiKimiK3p1ProGlobalFireworksStream.id]: MoonshotAiKimiK3p1ProSetup,
  [FireworksNemotronLightning35GlobalFireworksStream.id]:
    FireworksNemotronLightning35Setup,
  [FireworksNemotron3UltraGlobalFireworksStream.id]:
    FireworksNemotron3UltraSetup,
  [FireworksMinimaxM3p1FlashGlobalFireworksStream.id]:
    FireworksMinimaxM3p1FlashSetup,
  [FireworksMinimaxM3GlobalFireworksStream.id]: FireworksMinimaxM3Setup,
  [ZAiGlmFiveDotThreeFlashGlobalFireworksStream.id]:
    ZAiGlmFiveDotThreeFlashSetup,
  [ZAiGlmFiveDotThreeGlobalFireworksStream.id]: ZAiGlmFiveDotThreeSetup,
  [GoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotOneFlashLiteGlobalGoogleAiStudioStreamSetup,
  [GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotFiveFlashLiteGlobalGoogleAiStudioStreamSetup,
  [GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotOneProGlobalGoogleAiStudioStreamSetup,
  [GoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotFiveFlashGlobalGoogleAiStudioStreamSetup,
  [GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStream.id]:
    GoogleGeminiThreeDotSixFlashGlobalGoogleAiStudioStreamSetup,
  [MistralCodestralEuropeMistralStream.id]:
    MistralCodestralEuropeMistralStreamSetup,
  [MistralMistralLargeEuropeMistralStream.id]:
    MistralMistralLargeEuropeMistralStreamSetup,
  [MistralMistralLargeGlobalLiteLLMStream.id]:
    MistralMistralLargeGlobalLiteLLMStreamSetup,
  [MistralMistralMedium35EuropeMistralStream.id]:
    MistralMistralMedium35EuropeMistralStreamSetup,
  [MistralMistralSmallEuropeMistralStream.id]:
    MistralMistralSmallEuropeMistralStreamSetup,
  [NoopNoopGlobalNoopStream.id]: NoopNoopGlobalNoopStreamSetup,
  [OpenAIGptFiveDotFiveEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFiveEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourMiniEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourNanoEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFourEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotOneEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotOneEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixLunaEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotSixSolEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixSolEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixTerraEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotTwoEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveDotTwoEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveMiniEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveMiniEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveNanoEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveNanoEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveEuropeOpenAIResponsesStream.id]:
    OpenAIGptFiveEuropeOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFiveGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFiveGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourMiniGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourNanoGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotFourGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotFourGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotOneGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotOneGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixLunaGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixSolGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotSixTerraGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveDotTwoGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveDotTwoGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveMiniGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveMiniGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveNanoGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveNanoGlobalOpenAIResponsesStreamSetup,
  [OpenAIGptFiveGlobalOpenAIResponsesStream.id]:
    OpenAIGptFiveGlobalOpenAIResponsesStreamSetup,
  [XaiGrokFourDotFiveGlobalXaiStream.id]:
    XaiGrokFourDotFiveGlobalXaiStreamSetup,
  [BedrockNovaProGlobalLiteLLMStream.id]:
    BedrockNovaProGlobalLiteLLMStreamSetup,
  [BedrockNovaLiteGlobalLiteLLMStream.id]:
    BedrockNovaLiteGlobalLiteLLMStreamSetup,
  [BedrockNovaMicroGlobalLiteLLMStream.id]:
    BedrockNovaMicroGlobalLiteLLMStreamSetup,
  [BedrockNova2LiteGlobalLiteLLMStream.id]:
    BedrockNova2LiteGlobalLiteLLMStreamSetup,
  [BedrockGemma34bGlobalLiteLLMStream.id]:
    BedrockGemma34bGlobalLiteLLMStreamSetup,
  [BedrockGemma312bGlobalLiteLLMStream.id]:
    BedrockGemma312bGlobalLiteLLMStreamSetup,
  [BedrockGemma327bGlobalLiteLLMStream.id]:
    BedrockGemma327bGlobalLiteLLMStreamSetup,
  [BedrockMinimaxM2GlobalLiteLLMStream.id]:
    BedrockMinimaxM2GlobalLiteLLMStreamSetup,
  [BedrockMinimaxM2p1GlobalLiteLLMStream.id]:
    BedrockMinimaxM2p1GlobalLiteLLMStreamSetup,
  [BedrockMinimaxM2p5GlobalLiteLLMStream.id]:
    BedrockMinimaxM2p5GlobalLiteLLMStreamSetup,
  [BedrockDevstral2123bGlobalLiteLLMStream.id]:
    BedrockDevstral2123bGlobalLiteLLMStreamSetup,
  [BedrockMagistralSmall2509GlobalLiteLLMStream.id]:
    BedrockMagistralSmall2509GlobalLiteLLMStreamSetup,
  [BedrockMinistral33bGlobalLiteLLMStream.id]:
    BedrockMinistral33bGlobalLiteLLMStreamSetup,
  [BedrockMinistral38bGlobalLiteLLMStream.id]:
    BedrockMinistral38bGlobalLiteLLMStreamSetup,
  [BedrockMinistral314bGlobalLiteLLMStream.id]:
    BedrockMinistral314bGlobalLiteLLMStreamSetup,
  [BedrockMistralLarge2402GlobalLiteLLMStream.id]:
    BedrockMistralLarge2402GlobalLiteLLMStreamSetup,
  [BedrockKimiK2ThinkingGlobalLiteLLMStream.id]:
    BedrockKimiK2ThinkingGlobalLiteLLMStreamSetup,
  [BedrockKimiK2p5GlobalLiteLLMStream.id]:
    BedrockKimiK2p5GlobalLiteLLMStreamSetup,
  [BedrockNemotronNano12bV2GlobalLiteLLMStream.id]:
    BedrockNemotronNano12bV2GlobalLiteLLMStreamSetup,
  [BedrockNemotronNano330bGlobalLiteLLMStream.id]:
    BedrockNemotronNano330bGlobalLiteLLMStreamSetup,
  [BedrockNemotronNano9bV2GlobalLiteLLMStream.id]:
    BedrockNemotronNano9bV2GlobalLiteLLMStreamSetup,
  [BedrockNemotronSuper3120bGlobalLiteLLMStream.id]:
    BedrockNemotronSuper3120bGlobalLiteLLMStreamSetup,
  [BedrockGptOss120bGlobalLiteLLMStream.id]:
    BedrockGptOss120bGlobalLiteLLMStreamSetup,
  [BedrockGptOss20bGlobalLiteLLMStream.id]:
    BedrockGptOss20bGlobalLiteLLMStreamSetup,
  [BedrockQwen3235bA22bGlobalLiteLLMStream.id]:
    BedrockQwen3235bA22bGlobalLiteLLMStreamSetup,
  [BedrockQwen332bGlobalLiteLLMStream.id]:
    BedrockQwen332bGlobalLiteLLMStreamSetup,
  [BedrockQwen3Coder30bGlobalLiteLLMStream.id]:
    BedrockQwen3Coder30bGlobalLiteLLMStreamSetup,
  [BedrockQwen3Coder480bGlobalLiteLLMStream.id]:
    BedrockQwen3Coder480bGlobalLiteLLMStreamSetup,
  [BedrockQwen3CoderNextGlobalLiteLLMStream.id]:
    BedrockQwen3CoderNextGlobalLiteLLMStreamSetup,
  [BedrockQwen3Next80bGlobalLiteLLMStream.id]:
    BedrockQwen3Next80bGlobalLiteLLMStreamSetup,
  [BedrockQwen3Vl235bGlobalLiteLLMStream.id]:
    BedrockQwen3Vl235bGlobalLiteLLMStreamSetup,
  [BedrockGlm47GlobalLiteLLMStream.id]: BedrockGlm47GlobalLiteLLMStreamSetup,
  [BedrockGlm47FlashGlobalLiteLLMStream.id]:
    BedrockGlm47FlashGlobalLiteLLMStreamSetup,
  [BedrockGlm5GlobalLiteLLMStream.id]: BedrockGlm5GlobalLiteLLMStreamSetup,
  [BedrockKimiK31BedrockGlobalLiteLLMStream.id]:
    BedrockKimiK31BedrockGlobalLiteLLMStreamSetup,
  [BedrockKimiK3BedrockGlobalLiteLLMStream.id]:
    BedrockKimiK3BedrockGlobalLiteLLMStreamSetup,
  [BedrockDeepSeekV3GlobalLiteLLMStream.id]:
    BedrockDeepSeekV3GlobalLiteLLMStreamSetup,
  [BedrockErgo1GlobalLiteLLMStream.id]: BedrockErgo1GlobalLiteLLMStreamSetup,
} satisfies Record<StreamEndpointId, StreamSetup>;

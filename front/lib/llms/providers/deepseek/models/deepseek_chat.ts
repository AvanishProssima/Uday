import { DEEPSEEK_CHAT_MODEL_CONFIG } from "@app/types/assistant/models/deepseek";

export function WithDustDeepSeekChatConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class DustDeepSeekChat extends Base {
    static readonly displayName = "DeepSeek (V3)";
    static readonly description =
      "DeepSeek's V3 chat model (64k context), served via the DeepSeek API.";
    static readonly byok = false;

    // Nest the legacy model config under a single `modelConfig` static (see
    // `DustStreamEndpointConfiguration`) so consumers can retrieve the full
    // `ModelConfigurationType` off the endpoint without spreading its fields
    // onto the class statics.
    static readonly modelConfig = DEEPSEEK_CHAT_MODEL_CONFIG;
  }

  return DustDeepSeekChat;
}

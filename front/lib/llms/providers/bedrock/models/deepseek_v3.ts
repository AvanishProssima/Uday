import { DEEPSEEKV3_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayDeepSeekV3Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayDeepSeekV3 extends Base {
    static readonly displayName = "DeepSeek V3";
    static readonly description =
      "DeepSeek V3 (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    static readonly modelConfig = DEEPSEEKV3_MODEL_CONFIG;
  }

  return UdayDeepSeekV3;
}

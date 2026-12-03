import { KIMIK3BEDROCK_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayKimiK3Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayKimiK3 extends Base {
    static readonly displayName = "Kimi K3 (Bedrock)";
    static readonly description =
      "Kimi K3 (Bedrock) (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    static readonly modelConfig = KIMIK3BEDROCK_MODEL_CONFIG;
  }

  return UdayKimiK3;
}

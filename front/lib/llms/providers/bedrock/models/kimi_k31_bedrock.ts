import { KIMIK31BEDROCK_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayKimiK31Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayKimiK31 extends Base {
    static readonly displayName = "Kimi K3.1 (Bedrock)";
    static readonly description =
      "Kimi K3.1 (Bedrock) (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    static readonly modelConfig = KIMIK31BEDROCK_MODEL_CONFIG;
  }

  return UdayKimiK31;
}

import { ERGO1_MODEL_CONFIG } from "@app/types/assistant/models/bedrock";

export function WithUdayErgo1Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayErgo1 extends Base {
    static readonly displayName = "Ergo 1";
    static readonly description =
      "Ergo 1 (128k context). Served on AWS Bedrock.";
    static readonly byok = false;

    static readonly modelConfig = ERGO1_MODEL_CONFIG;
  }

  return UdayErgo1;
}

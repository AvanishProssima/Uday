import { FIREWORKS_INKLING2SMALL_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksInkling2SmallConfig<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksInkling2SmallGlobalFireworksStream extends Base {
    static readonly displayName = "Inkling 2 Small (Fireworks)";
    static readonly description =
      "Fireworks' small efficient model for everyday agentic tasks (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_INKLING2SMALL_MODEL_CONFIG;
  }

  return UdayFireworksInkling2SmallGlobalFireworksStream;
}

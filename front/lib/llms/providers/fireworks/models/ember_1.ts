import { FIREWORKS_EMBER1_MODEL_CONFIG } from "@app/types/assistant/models/fireworks";

export function WithUdayFireworksEmber1Config<
  TBase extends abstract new (
    ...args: any[]
  ) => object,
>(Base: TBase) {
  abstract class UdayFireworksEmber1GlobalFireworksStream extends Base {
    static readonly displayName = "Ember-1 (Fireworks)";
    static readonly description =
      "Fireworks' flagship in-house model for agentic work (1M context, served via Fireworks).";
    static readonly byok = false;

    static readonly modelConfig = FIREWORKS_EMBER1_MODEL_CONFIG;
  }

  return UdayFireworksEmber1GlobalFireworksStream;
}

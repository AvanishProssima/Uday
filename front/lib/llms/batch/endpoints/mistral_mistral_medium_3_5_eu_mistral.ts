import { defineUdayBatchEndpoint } from "@app/lib/llms/batch/uday_batch_endpoint";
import { MistralMistralMedium35EuropeMistralBatch } from "@app/lib/model_constructors/batch/endpoints/mistral_mistral_medium_3_5_eu_mistral";
import { MISTRAL_MEDIUM_3_5_MODEL_CONFIG } from "@app/types/assistant/models/mistral";

export class UdayMistralMistralMedium35EuropeMistralBatch extends MistralMistralMedium35EuropeMistralBatch {
  static readonly endpointFilter = {};
  static readonly modelConfig = MISTRAL_MEDIUM_3_5_MODEL_CONFIG;
}

defineUdayBatchEndpoint(UdayMistralMistralMedium35EuropeMistralBatch);

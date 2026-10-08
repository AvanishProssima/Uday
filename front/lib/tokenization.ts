import { concurrentExecutor } from "@app/lib/utils/async_utils";
import logger from "@app/logger/logger";
import { DEFAULT_TOKEN_COUNT_ADJUSTMENT } from "@app/types/assistant/assistant";
import { CoreAPI } from "@app/types/core/core_api";
import type { CredentialsType } from "@app/types/provider";
import type { LLMCredentialsType } from "@app/types/provider_credential";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { safeSubstring } from "@app/types/shared/utils/string_utils";
import type { TokenizerConfig } from "@app/types/tokenizer";
import chunk from "lodash/chunk";
import config from "./api/config";

// Tokenizing large text payloads causes memory stress in core API, leading to OOM issues.
// We limit batch size to 50 texts per request to prevent memory exhaustion.
const MAX_BATCH_SIZE = 50;

// Limit concurrent requests to core API to avoid overloading.
const TOKENIZATION_CONCURRENCY = 3;

// The provider ids core's ProviderID enum accepts. Models served through the
// LiteLLM proxy (e.g. bedrock-hosted models) carry provider ids core does not
// know; core's tokenize endpoint only uses the provider to instantiate its LLM
// wrapper — the actual counting comes from the tokenizer config — so unknown
// providers are mapped to `openai` (identical tiktoken behavior) instead of
// failing the whole conversation render.
const CORE_KNOWN_PROVIDER_IDS = new Set([
  "openai",
  "azure_openai",
  "anthropic",
  "mistral",
  "google_ai_studio",
  "deepseek",
  "fireworks",
  "xai",
  "noop",
]);

function coreProviderIdForTokenization(providerId: string): string {
  return CORE_KNOWN_PROVIDER_IDS.has(providerId) ? providerId : "openai";
}

export async function tokenCountForTexts(
  texts: string[],
  model: {
    providerId: string;
    modelId: string;
    tokenCountAdjustment?: number;
    tokenizer: TokenizerConfig;
  },
  credentials: CredentialsType
): Promise<Result<Array<number>, Error>> {
  try {
    const coreAPI = new CoreAPI(config.getCoreAPIConfig(), logger);
    // Split texts into batches to prevent OOM in core API.
    const batches = chunk(texts, MAX_BATCH_SIZE);

    const batchResults = await concurrentExecutor(
      batches,
      async (batch) =>
        coreAPI.tokenizeBatchCount({
          texts: batch,
          providerId: coreProviderIdForTokenization(model.providerId),
          modelId: model.modelId,
          tokenizer: model.tokenizer,
          credentials,
        }),
      { concurrency: TOKENIZATION_CONCURRENCY }
    );

    const counts: number[] = [];
    for (const res of batchResults) {
      if (res.isErr()) {
        return new Err(
          new Error(`Error tokenizing model message: ${res.error.message}`)
        );
      }
      for (const count of res.value.counts) {
        counts.push(
          Math.round(
            count *
              (model.tokenCountAdjustment ?? DEFAULT_TOKEN_COUNT_ADJUSTMENT)
          )
        );
      }
    }

    return new Ok(counts);
  } catch (err) {
    return new Err(new Error(`Error tokenizing model message: ${err}`));
  }
}

export async function tokenSplit(
  text: string,
  model: { providerId: string; modelId: string; tokenizer: TokenizerConfig },
  splitAt: number,
  credentials: LLMCredentialsType
): Promise<Result<string, Error>> {
  try {
    const coreAPI = new CoreAPI(config.getCoreAPIConfig(), logger);
    const res = await coreAPI.tokenize({
      text,
      providerId: coreProviderIdForTokenization(model.providerId),
      modelId: model.modelId,
      tokenizer: model.tokenizer,
      credentials,
    });
    if (res.isErr()) {
      return new Err(
        new Error(`Error tokenizing model message: ${res.error.message}`)
      );
    }
    const remainingText = res.value.tokens
      .slice(0, splitAt)
      .map(([, tokenText]) => tokenText)
      .join("");
    return new Ok(safeSubstring(remainingText, 0, remainingText.length));
  } catch (err) {
    return new Err(new Error(`Error tokenizing model message: ${err}`));
  }
}

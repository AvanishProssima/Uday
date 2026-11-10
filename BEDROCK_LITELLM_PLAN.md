# Plan: Route existing model families through Amazon Bedrock via a LiteLLM proxy sidecar

## Goal (final)
Serve Uday's **existing** model families that also exist on Bedrock — **Anthropic
Claude, Mistral, DeepSeek** — through **Amazon Bedrock**, via a self-hosted
**LiteLLM proxy sidecar**. Bedrock becomes the **default host** (env-gated, off by
default); native endpoints stay as **automatic fallback**. No new model dropdown
entries — same models, alternate host. (Bedrock-native families like
Llama/Nova/Titan are explicitly out of scope; the LiteLLM infra makes adding them
later trivial.)

## Why LiteLLM proxy (not direct SDK)
The Direct-Bedrock-SDK approach only works for Claude (the `@anthropic-ai/bedrock-sdk`
is Claude-only). For multiple families, each Bedrock family has an **incompatible**
`InvokeModel` body shape and streaming chunk schema, and tool-calling is native
**only on Claude** (Llama/Mistral/etc. need Bedrock's separate `Converse` API).
LiteLLM collapses all of that into one OpenAI-compatible `/v1/chat/completions` and
normalizes tool-calling via Converse under the hood. Uday already has 4
OpenAI-compatible clients (openai/deepseek/fireworks/xai) that are ~50 lines each —
a LiteLLM client is the same pattern.

## Decisions locked with the user
- **Deployment:** LiteLLM proxy sidecar (self-hosted), holding AWS creds +
  `config.yaml` of Bedrock model aliases, exposing an OpenAI-compatible API on
  port 4000. Uday adds ONE new OpenAI-shaped client pointed at it.
- **Model catalog:** Bedrock for existing families only (Claude, Mistral,
  DeepSeek). No new dropdown entries — Bedrock is an alternate HOST for existing
  models.
- **Cutover:** Bedrock-default, native fallback via an env flag.

---

## Phase 1 — Foundation: types, host, credential plumbing

### 1.1 Add `LITELLM_HOST`
`front/lib/model_constructors/types/hosts.ts`: add
`export const LITELLM_HOST = "litellm" as const;` and include it in `HOSTS`.
(Labs stay as `ANTHROPIC_LAB`/`MISTRAL_LAB`/`DEEPSEEK_LAB` — Bedrock is a host,
not a lab. Same pattern as Fireworks hosting DeepSeek-lab models.)

### 1.2 Add `LITELLM_API_KEY` to the `Credentials` type
`front/lib/model_constructors/types/credentials.ts`: add `LITELLM_API_KEY?: string;`.

### 1.3 Wire `LITELLM_API_KEY` into Uday-managed credentials
`front/lib/api/provider_credentials.ts`: add
`LITELLM_API_KEY: env("UDAY_MANAGED_LITELLM_API_KEY")` to
`UDAY_MANAGED_OTHER_PROVIDERS_API_KEYS` (the non-BYOK map, line ~61). LiteLLM auth
is a single proxy master key (not per-workspace), so BYOK stays untouched.

### 1.4 Add env config getters
Add to `EnvironmentConfig` (or wherever `getVertexAiProjectId` lives):
- `getLiteLLMBaseUrl()` reading `LITELLM_BASE_URL`
  (default `http://litellm-proxy:4000/v1`).
- `getPreferredLlmHost()` reading `PREFERRED_LLM_HOST` (default unset → null).

---

## Phase 2 — The LiteLLM stream client

### 2.1 New client: `front/lib/model_constructors/stream/clients/litellm.ts`
Modeled directly on `deepseek.ts` and `fireworks.ts` (both are OpenAI-compatible
chat-completions clients):

```ts
import OpenAI from "openai";
import { WithOpenAICompletionsInputConverter } from "@app/lib/model_constructors/sdk/openai_completions/converters/input";
import { StreamEndpoint } from "@app/lib/model_constructors/stream/endpoint";
// ... output converter + rawOutputToEvents ...
import { EnvironmentConfig } from "@app/types/shared/utils/config";

const LITELLM_BASE_URL = EnvironmentConfig.getEnvVariable("LITELLM_BASE_URL");

export abstract class LiteLLMStream extends WithOpenAICompletionsInputConverter(
  StreamEndpoint<ChatCompletionCreateParamsStreaming, ChatCompletionChunk, InputConfig>
) {
  private readonly client: OpenAI;

  constructor({ LITELLM_API_KEY }: Credentials) {
    super();
    this.client = new OpenAI({ apiKey: LITELLM_API_KEY, baseURL: LITELLM_BASE_URL });
  }

  // Map Uday model id → LiteLLM model alias (defined in the proxy's config.yaml).
  // Default to identity: the alias matches the Uday model id (e.g. "claude-sonnet-5").
  // Endpoints may override to use a different alias.
  modelToHostModel = (modelId: Model): string => modelId;

  async buildRequestPayload(payload, config) {
    return {
      ...(await super.buildRequestPayload(payload, config)),
      stream: true,
      stream_options: { include_usage: true },
    };
  }

  async *streamRaw(input) {
    const stream = await this.client.chat.completions.create(input);
    for await (const chunk of stream) yield chunk;
  }

  async *rawStreamOutputToEvents(stream) {
    yield* rawOutputToEvents(stream, this.metadata());
  }
}
```

`static readonly host = LITELLM_HOST;`. `lab` is set per-endpoint
(Claude/Mistral/DeepSeek). The entire OpenAI-completions converter (messages,
tools, `tool_choice`, `reasoning_effort`, `response_format`) is **reused
unchanged** — LiteLLM accepts standard OpenAI request shape and translates to each
Bedrock family.

---

## Phase 3 — Endpoint classes (one per in-scope model)

For each model in the overlap (Claude × 8, Mistral × 4, DeepSeek × 3) create a
parallel `*_global_litellm.ts` endpoint that mixes the **same per-model config
mixin** into `LiteLLMStream`. Each endpoint sets the lab, Bedrock pricing, and (if
needed) a `modelToHostModel` override mapping to the LiteLLM alias.

### New files (15 total — see note on phased rollout below)

**Claude** (lab = `ANTHROPIC_LAB`, host = `LITELLM_HOST`):
- `anthropic_claude_sonnet_five_global_litellm.ts`
- `anthropic_claude_fable_five_global_litellm.ts`
- `anthropic_claude_opus_five_global_litellm.ts`
- `anthropic_claude_opus_four_dot_eight_global_litellm.ts`
- `anthropic_claude_opus_four_dot_seven_global_litellm.ts`
- `anthropic_claude_opus_four_dot_six_global_litellm.ts`
- `anthropic_claude_sonnet_four_dot_six_global_litellm.ts`
- `anthropic_claude_haiku_four_dot_five_global_litellm.ts`

**Mistral** (lab = `MISTRAL_LAB`):
- `mistral_mistral_large_global_litellm.ts`
- `mistral_mistral_medium_3_5_global_litellm.ts`
- `mistral_mistral_small_global_litellm.ts`
- `mistral_codestral_global_litellm.ts`

**DeepSeek** (lab = `DEEPSEEK_LAB`):
- `deepseek_deepseek_chat_global_litellm.ts`
- `deepseek_deepseek_v3p2_global_litellm.ts`
- `deepseek_deepseek_v4_pro_global_litellm.ts`

Each endpoint shape (e.g. `anthropic_claude_sonnet_five_global_litellm.ts`):

```ts
export class AnthropicClaudeSonnetFiveGlobalLiteLLMStream
  extends WithAnthropicClaudeSonnetFiveConfig(LiteLLMStream) {
  static readonly lab = ANTHROPIC_LAB;
  static readonly tokenPricing = { /* Bedrock on-demand rates for sonnet-5 */ };
  static readonly region = GLOBAL;
  static readonly id = this.buildId();   // → "anthropic/claude-sonnet-5/global/litellm"
}
```

**Note:** each config mixin (`WithAnthropicClaudeSonnetFiveConfig`,
`WithMistralLargeConfig`, `WithDeepSeekChatConfig`) currently narrows the
configSchema to the **native** provider's quirks. Through LiteLLM→Bedrock the
*effective* capabilities may differ slightly (e.g. Bedrock Claude cache-diagnostics
beta isn't supported). Reuse the mixins as-is for v1 and only override
`configSchema` per-endpoint if a Bedrock-side limitation surfaces during testing.
The `model` field is reused verbatim, so request-time endpoint resolution
(`{ model: { eq } }`) finds both native and LiteLLM endpoints for the same model —
which is what enables the fallback.

> **Phased rollout:** Implement **Claude Sonnet 5 + Mistral Large + DeepSeek Chat**
> first (one per family), wire + register + test, and confirm the proxy path
> end-to-end before fanning out to the remaining 12. This de-risks the architecture
> early.

---

## Phase 4 — Registration (4 completeness-checked spots)

For each new endpoint:
1. `front/lib/model_constructors/stream/index.ts` — import + add to `STREAM_ENDPOINTS`.
2. `front/lib/llms/stream/index.ts` — add matching `Uday*` wrapper to
   `UDAY_STREAM_ENDPOINTS` (the `satisfies Record<StreamEndpointId, …>` guard
   enforces this).
3. `front/lib/model_constructors/test/endpoints/setups.ts` — register a
   `…GlobalLiteLLMStreamSetup`.
4. `front/lib/model_constructors/test/endpoints/<lab>_<model>_global_litellm.test.ts`
   — one contract test per endpoint (see Phase 7).

**No model-config / dropdown changes** — the models already appear via
`SUPPORTED_MODEL_CONFIGS`. The new endpoints are alternate hosts for existing
models.

---

## Phase 5 — "Bedrock-default, native fallback" routing

### 5.1 Host-preference tiebreaker in the sort
`front/lib/llms/utils/sort_endpoints.ts`: extend `sortEndpointsByPreferredRegion`
to accept an optional `preferredHost` and add a stable secondary sort key:

```ts
return sortBy(endpoints,
  (e) => e.region !== preferredRegion,
  (e) => preferredHost && e.host !== preferredHost ? 1 : 0,
);
```

`sortBy` is stable: when both native + LiteLLM endpoints exist for a model and
`preferredHost=litellm`, LiteLLM wins; when LiteLLM isn't registered/available for
a model, native is already first. **This is the fallback mechanism — no explicit
fallback code.**

### 5.2 Thread the preference through
`front/lib/api/llm/selectPreferredEndpointForWorkspace.ts`: read
`getPreferredLlmHost()` alongside `getCurrentRegion()`; pass both to the sort.
(Same helper is used by the batch resolver, so batch endpoints benefit too.)

### 5.3 Off by default
`PREFERRED_LLM_HOST` unset → null → current behavior. Set
`PREFERRED_LLM_HOST=litellm` in `.env` to flip the default. Fully inert unless the
operator opts in.

---

## Phase 6 — LiteLLM proxy sidecar

### 6.1 Proxy config file: `litellm/config.yaml` (new, repo-root level)
Maps Uday model aliases → Bedrock inference profile ids + region. Example:

```yaml
# Region is LOCKED to ap-southeast-2 — see Production Grade/ADR-002-aws-region-ap-southeast-2.md.
# ids below are the VERIFIED forms (B2 gate, 2026-08-11), not placeholders.
model_list:
  # Claude (Anthropic) — au.*/global.* cross-region inference profiles
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/au.anthropic.claude-sonnet-5
      aws_region_name: ap-southeast-2
  # ... one entry per in-scope model ...
  # (Mistral models have no Bedrock equivalent in ap-southeast-2 and are served
  #  by their native host — no LiteLLM alias. See ADR-002 §Consequences.)
  - model_name: deepseek-chat
    litellm_params:
      model: bedrock/deepseek.v3-v1:0          # native foundation model in ap-southeast-2
      aws_region_name: ap-southeast-2

general_settings:
  master_key: os.environ/LITELLM_MASTER_KEY
```

The alias (`model_name`) matches the Uday model id exactly, so `modelToHostModel`
can stay identity. AWS creds come from env
(`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`) — **not** in this file. **Exact
Bedrock inference-profile ids must be verified against the target AWS account at
implementation time** (via the Bedrock console or
`aws bedrock list-inference-profiles`) — the ids above are the expected shape.

### 6.2 Local-dev sidecar: `tools/process-compose.yaml`
Add an `infra-litellm` process (alongside `infra-redis`, `infra-elasticsearch`,
etc.):

```yaml
infra-litellm:
  command: |
    docker run --rm -p 4000:4000 \
      -e AWS_ACCESS_KEY_ID=$AWS_ACCESS_KEY_ID \
      -e AWS_SECRET_ACCESS_KEY=$AWS_SECRET_ACCESS_KEY \
      -e AWS_REGION=$AWS_REGION \
      -e LITELLM_MASTER_KEY=$LITELLM_MASTER_KEY \
      -v $(pwd)/litellm/config.yaml:/app/config.yaml \
      ghcr.io/berriai/litellm:main-latest \
      --config /app/config.yaml --port 4000 --num_workers 4
  is_daemon: true
  depends_on: { infra-db: { condition: service_healthy } }
```

And add `LITELLM_BASE_URL=http://localhost:4000/v1` to the `front-api` environment
block so the Uday client finds the proxy.

### 6.3 Production
For prod, the LiteLLM sidecar deploys alongside front-api (ECS task sidecar / k8s
sidecar / equivalent). Out of scope for code — documented in the work-history note.
Same `config.yaml`, same env vars.

---

## Phase 7 — Tests

### 7.1 Contract tests (no live AWS) — one per endpoint
`front/lib/model_constructors/test/endpoints/<lab>_<model>_global_litellm.test.ts`,
mirroring the existing `…_global_anthropic.test.ts` / `…_global_deepseek.test.ts`
structure. Assertions:
- `buildRequestPayload` produces a valid OpenAI ChatCompletion request with
  `model` = the LiteLLM alias (e.g. `claude-sonnet-5`) — confirming the alias
  identity mapping.
- `configSchema` accepts/rejects the same shapes as the native endpoint.
- Uses the shared `runStream` harness (`test/stream.ts`) with
  `LITELLM_API_KEY=test`.
- One assertion that the host metadata is `litellm`.

### 7.2 Live smoke test (manual, gated)
With the proxy running + real AWS creds, run one Claude, one Mistral, one
DeepSeek endpoint live through `runStream` to confirm: LiteLLM handshake,
streaming, tool-calling, and that `ModelResponseEvent` conversion is correct
end-to-end. Documented in the work-history note.

### 7.3 Typecheck
`npx tsgo --noEmit` across front-api/front/connectors. The
`satisfies Record<…>` guards catch any registration gap.

---

## Phase 8 — Documentation
Append an `AGENTS.md` work-history section (mirroring the DeepSeek/RDS notes):
what was added, the LiteLLM-proxy architecture, env vars (`AWS_*`,
`LITELLM_BASE_URL`, `LITELLM_MASTER_KEY`, `PREFERRED_LLM_HOST`,
`UDAY_MANAGED_LITELLM_API_KEY`), how to run the sidecar locally, the
host-preference fallback behavior, and the Bedrock model-id verification TODOs.

---

## What is NOT changed (intentional)
- **Model dropdown / model configs** — same models, no UI changes.
- **Native Anthropic/Mistral/DeepSeek endpoints** — stay registered as fallback.
- **Existing converters** (native Anthropic Messages API, native Mistral SDK) —
  untouched; the LiteLLM client uses the OpenAI-completions converter instead.
- **BYOK system** — untouched (LiteLLM uses one proxy master key, not
  per-workspace keys).
- **Bedrock-native families (Llama/Nova/Titan/Cohere/AI21)** — out of scope. The
  LiteLLM infra makes adding them later a pure config + endpoint-class addition
  (no client changes).

---

## Risks & open items (flagged)
1. **Bedrock inference-profile ids** — must be verified per region/account against
   the target AWS account. The `config.yaml` ids are the expected shape; confirm
   before relying on them.
2. **Bedrock feature parity** — cache-diagnostics beta, prompt-caching TTLs, and
   reasoning/thinking configs may differ per family on Bedrock vs native. LiteLLM
   passes through what it can; the contract tests + live smoke test will surface
   gaps. If a feature is unsupported, the LiteLLM endpoint's `configSchema` gets
   narrowed.
3. **Pricing** — Bedrock on-demand rates usually match the native provider but
   vary by region. `tokenPricing` per endpoint will be set conservatively and
   marked TODO for verification.
4. **LiteLLM proxy operation** — a new service to run/monitor. Locally it's a
   `docker run` in process-compose; in prod it's a sidecar. This is the accepted
   trade-off vs. writing 6+ incompatible Bedrock body converters by hand.
5. **Tool-calling on non-Claude families** — LiteLLM routes these through
   Bedrock's Converse API under the hood; if a specific Mistral/DeepSeek Bedrock
   model lacks Converse support for tools, those endpoints' `configSchema` get
   `disableToolUse`. Smoke test will confirm.

---

## Execution order
1. **Phase 1** (types/host/credential plumbing) — quick, unblocks everything.
2. **Phase 6.1** (`config.yaml`) + **Phase 6.2** (process-compose sidecar) — get
   the proxy running locally first.
3. **Phase 2** (LiteLLMStream client).
4. **Phases 3-4-7 for one model per family** (claude-sonnet-5,
   mistral-large-latest, deepseek-chat) — validate end-to-end with a live smoke
   test.
5. **Phase 5** (host-preference routing) — verify fallback ordering.
6. **Fan out to the remaining 12 endpoints** (Phases 3-4-7).
7. **Phase 8** (docs), **Phase 7.3** (full typecheck).

---

## Reference files (templates to copy during implementation)
- `front/lib/model_constructors/stream/clients/deepseek.ts` — primary client
  template (OpenAI-compatible chat-completions).
- `front/lib/model_constructors/stream/clients/fireworks.ts` — model-id prefixing
  pattern.
- `front/lib/model_constructors/stream/endpoints/deepseek_deepseek_chat_global_deepseek.ts`
  — endpoint template.
- `front/lib/model_constructors/sdk/openai_completions/converters/input/index.ts`
  — the input-converter mixin the LiteLLM client composes unchanged.
- `front/lib/model_constructors/types/credentials.ts` — add `LITELLM_API_KEY`.
- `front/lib/model_constructors/types/hosts.ts` — add `LITELLM_HOST`.
- `front/lib/api/provider_credentials.ts` — wire `UDAY_MANAGED_LITELLM_API_KEY`.
- `front/lib/llms/utils/sort_endpoints.ts` — add host-preference tiebreaker.
- `front/lib/api/llm/selectPreferredEndpointForWorkspace.ts` — thread
  `preferredHost` through.
- `front/lib/api/regions/config.ts` — add `getPreferredLlmHost()` / `getLiteLLMBaseUrl()`.
- `tools/process-compose.yaml` — add `infra-litellm` sidecar process.

**Do NOT copy** (wrong shape — native protocols, kept for fallback):
- `front/lib/model_constructors/stream/clients/anthropic.ts` (native Messages API).
- `front/lib/model_constructors/stream/clients/mistral.ts` (native Mistral SDK).

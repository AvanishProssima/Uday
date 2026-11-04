// Z.ai serves GLM through an OpenAI-compatible chat-completions API with
// reasoning controlled via effort levels (`thinking` on the wire; the shared
// OpenAI-completions converter maps effort for us). `none` means no reasoning
// and is dropped before the request. Per-model schemas narrow this set.
export const ZAI_SUPPORTED_REASONING_EFFORTS = [
  "none",
  "low",
  "medium",
  "high",
  "maximal",
] as const;

export type ZaiSupportedReasoningEffort =
  (typeof ZAI_SUPPORTED_REASONING_EFFORTS)[number];

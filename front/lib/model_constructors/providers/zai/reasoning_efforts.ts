// Z.ai serves GLM through an OpenAI-compatible chat-completions API with
// reasoning controlled via effort levels (`thinking` on the wire; the shared
// OpenAI-completions converter maps effort for us). `none` means no reasoning
// and is sent as `reasoning_effort: "none"` (not dropped — toReasoningEffortParam
// passes it through; whether Z.ai accepts the explicit none value is a #397
// probe question). Per-model schemas narrow this set.
export const ZAI_SUPPORTED_REASONING_EFFORTS = [
  "none",
  "low",
  "medium",
  "high",
  "maximal",
] as const;

export type ZAISupportedReasoningEffort =
  (typeof ZAI_SUPPORTED_REASONING_EFFORTS)[number];

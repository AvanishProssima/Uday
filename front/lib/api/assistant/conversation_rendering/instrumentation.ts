/**
 * Metrics derivation for conversation pruning. The pruning code itself only produces
 * ConversationPruningStats as plain data. This module derives summary metrics from that
 * data so the decision logic stays free of I/O and tests can assert on data.
 */

import type { ConversationPruningStats } from "@app/lib/api/assistant/conversation_rendering/window_types";

export type { ConversationPruningStats } from "@app/lib/api/assistant/conversation_rendering/window_types";

export type ConversationRenderingOutcome = "fits" | "pruned";

export type ConversationRenderingMetrics = {
  outcome: ConversationRenderingOutcome;
  // True when the rendered context remains above the proactive pruning budget. This can happen
  // because the remaining tool results are pending, less than one pruning checkpoint is eligible,
  // or non-tool history alone exceeds the budget.
  saturated: boolean;
  overBudget: boolean;
  tokensOverBudget: number;
  prunedTokens: number;
};

export function computeConversationRenderingMetrics(
  stats: ConversationPruningStats
): ConversationRenderingMetrics {
  const prunedTokens = stats.totalTokensBefore - stats.totalTokensAfterPruning;
  const tokensOverBudget = Math.max(
    stats.totalTokensAfterPruning - stats.budgetForInteractions,
    0
  );

  return {
    outcome: prunedTokens > 0 ? "pruned" : "fits",
    saturated: stats.totalTokensAfterPruning > stats.pruningBudget,
    overBudget: tokensOverBudget > 0,
    tokensOverBudget,
    prunedTokens,
  };
}

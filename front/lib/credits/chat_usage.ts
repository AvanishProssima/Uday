import {
  decreaseProgrammaticCredits,
  maybeLaunchCreditLowBalanceAlert,
} from "@app/lib/api/programmatic_usage/tracking";
import type { Authenticator } from "@app/lib/auth";
import { hasFeatureFlag } from "@app/lib/auth";
import { CreditResource } from "@app/lib/resources/credit_resource";
import type { Logger } from "@app/logger/logger";
import logger from "@app/logger/logger";
import type { UserMessageOrigin } from "@app/types/assistant/conversation";

/**
 * Chat (non-programmatic) usage draws from the workspace prepaid credit
 * wallet (spec #251 / ticket #257): every assistant message's computed cost
 * is debited through the SAME decrease path programmatic usage takes
 * (free → committed → payg, earliest-expiry-first, excess rows for
 * over-consumption bookkeeping).
 *
 * Workspaces without active credits are untouched — the default free
 * workspace sees zero behavior change (no rows, no alerts).
 */
export async function debitChatUsageCredits(
  auth: Authenticator,
  {
    amountMicroUsd,
    userMessageOrigin,
  }: {
    amountMicroUsd: number;
    userMessageOrigin: UserMessageOrigin;
  },
  parentLogger?: Logger
): Promise<void> {
  const localLogger = parentLogger ?? logger;
  if (amountMicroUsd <= 0) {
    return;
  }

  const activeCredits = await CreditResource.listActive(auth);
  if (activeCredits.length === 0) {
    return;
  }

  const debited = await decreaseProgrammaticCredits(
    auth,
    { amountMicroUsd, userMessageOrigin },
    localLogger
  );

  // Low-balance notification at the shared 80% threshold convention.
  await maybeLaunchCreditLowBalanceAlert(auth, {
    activeCredits: debited.activeCredits,
    totalInitialMicroUsd: debited.totalInitialMicroUsd,
    totalConsumedMicroUsd: debited.totalConsumedMicroUsd,
    userMessageOrigin,
  });
}

/**
 * Chat blocking is OPT-IN per workspace via the `chat_credit_enforcement`
 * feature flag (default OFF = warn mode: usage is debited and low-balance
 * alerts fire, but a paying workspace is never more restricted than the
 * currently-unlimited free plan). When ON, an exhausted wallet blocks chat
 * with the same credits-exhausted semantics the credit-priced plans use.
 */
export async function isChatBlockedByCredits(
  auth: Authenticator
): Promise<boolean> {
  if (!(await hasFeatureFlag(auth, "chat_credit_enforcement"))) {
    return false;
  }
  const remainingMicroUsd = await CreditResource.getRemainingMicroUsd(auth);
  return remainingMicroUsd <= 0;
}

import { getAgentConfiguration } from "@app/lib/api/assistant/configuration/agent";
import { isRetiredGlobalAgent } from "@app/lib/api/assistant/global_agents/global_agents";
import { type Authenticator, getFeatureFlags } from "@app/lib/auth";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import { resolveDefaultAgentId } from "@app/types/user";

/**
 * The WhatsApp Agent's resolution (ticket #462; CONTEXT.md "WhatsApp Agent";
 * decision #429) — the Slack bot's order (connectors/src/connectors/slack/bot.ts):
 *
 * 1. the workspace's EXPLICIT designation (an admin's choice, stored on the
 *    WhatsApp Connection);
 * 2. the workspace default agent (`resolveDefaultAgentId`, the rule the task
 *    conversations use);
 * 3. the global default (the first entry of the Slack bot's DEFAULT_AGENTS).
 *
 * Every candidate is validated for the CALLER: it must resolve to an active
 * agent this user can invoke — an archived or deleted designation, or an
 * agent in a space the sender cannot access, falls through to the next tier
 * instead of failing the teammate's message. `none` means nothing answered
 * and the caller owes the teammate an honest reply.
 */

export type WhatsAppAgentResolutionSource =
  | "designated"
  | "workspace_default"
  | "global_default";

export type WhatsAppAgentResolution =
  | {
      kind: "agent";
      agentConfigurationId: string;
      source: WhatsAppAgentResolutionSource;
    }
  | { kind: "none" };

/**
 * Whether `agentId` resolves, for THIS user, to an agent that can be invoked:
 * active, and not a retired global. The narrow seam the resolver depends on
 * (injected so the "nothing is usable" path is testable without standing up
 * a workspace with no agents at all).
 */
export type WhatsAppAgentUsabilityLookup = (
  auth: Authenticator,
  agentConfigurationId: string
) => Promise<boolean>;

export async function isUsableWhatsAppAgent(
  auth: Authenticator,
  agentConfigurationId: string
): Promise<boolean> {
  const agent = await getAgentConfiguration(auth, {
    agentId: agentConfigurationId,
    variant: "extra_light",
  });
  return (
    agent !== null &&
    agent.status === "active" &&
    !isRetiredGlobalAgent(agent.sId)
  );
}

export async function resolveWhatsAppAgent(
  auth: Authenticator,
  {
    isAgentUsable = isUsableWhatsAppAgent,
  }: { isAgentUsable?: WhatsAppAgentUsabilityLookup } = {}
): Promise<WhatsAppAgentResolution> {
  const connection = await WhatsAppConnectionResource.fetchForWorkspace(auth);
  const designatedId = connection?.whatsappAgentConfigurationId ?? null;

  const featureFlags = await getFeatureFlags(auth);
  const workspaceDefaultId = resolveDefaultAgentId({
    owner: auth.getNonNullableWorkspace(),
    // Two-way chat is not a pod conversation: there is no pod default.
    podDefaultAgentId: null,
    hasWorkspaceDefaultAgentFeature: featureFlags.includes(
      "workspace_default_agent"
    ),
    hasPodDefaultAgentFeature: false,
  });

  const candidates: {
    agentConfigurationId: string;
    source: WhatsAppAgentResolutionSource;
  }[] = [];
  if (designatedId !== null) {
    candidates.push({
      agentConfigurationId: designatedId,
      source: "designated",
    });
  }
  if (workspaceDefaultId !== null && workspaceDefaultId !== designatedId) {
    candidates.push({
      agentConfigurationId: workspaceDefaultId,
      source: "workspace_default",
    });
  }
  if (
    !candidates.some(
      (candidate) => candidate.agentConfigurationId === GLOBAL_AGENTS_SID.UDAY
    )
  ) {
    candidates.push({
      agentConfigurationId: GLOBAL_AGENTS_SID.UDAY,
      source: "global_default",
    });
  }

  // At most 3 lookups over a FIXED candidate list (it does not grow with
  // data), stopping at the first usable agent — not an N+1 pattern.
  for (const candidate of candidates) {
    if (await isAgentUsable(auth, candidate.agentConfigurationId)) {
      return {
        kind: "agent",
        agentConfigurationId: candidate.agentConfigurationId,
        source: candidate.source,
      };
    }
  }
  return { kind: "none" };
}

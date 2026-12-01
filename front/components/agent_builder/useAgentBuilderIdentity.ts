import type { AgentBuilderFormData } from "@app/components/agent_builder/AgentBuilderFormContext";
import { useWatch } from "react-hook-form";

interface AgentBuilderIdentity {
  displayName: string;
  scope: "hidden" | "visible" | undefined;
  pictureUrl: string | undefined;
}

// Single source for the live agent identity shown in the editor, so the top
// bar breadcrumb and the left panel identity header always agree.
export function useAgentBuilderIdentity(
  fallback: string
): AgentBuilderIdentity {
  const watchedName = useWatch<AgentBuilderFormData, "agentSettings.name">({
    name: "agentSettings.name",
  });
  const watchedScope = useWatch<AgentBuilderFormData, "agentSettings.scope">({
    name: "agentSettings.scope",
  });
  const watchedPictureUrl = useWatch<
    AgentBuilderFormData,
    "agentSettings.pictureUrl"
  >({
    name: "agentSettings.pictureUrl",
  });

  return {
    displayName: watchedName?.trim() || fallback,
    scope: watchedScope,
    pictureUrl: watchedPictureUrl,
  };
}

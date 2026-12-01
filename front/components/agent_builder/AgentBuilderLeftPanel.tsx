import { useAgentBuilderContext } from "@app/components/agent_builder/AgentBuilderContext";
import type { AgentBuilderFormData } from "@app/components/agent_builder/AgentBuilderFormContext";
import { AgentBuilderSpacesBlock } from "@app/components/agent_builder/AgentBuilderSpacesBlock";
import { AgentBuilderInstructionsBlock } from "@app/components/agent_builder/instructions/AgentBuilderInstructionsBlock";
import { AgentBuilderSettingsBlock } from "@app/components/agent_builder/settings/AgentBuilderSettingsBlock";
import { AgentBuilderCapabilitiesBlock } from "@app/components/agent_builder/skills/AgentBuilderCapabilitiesBlock";
import { AgentBuilderTriggersBlock } from "@app/components/agent_builder/triggers/AgentBuilderTriggersBlock";
import { Avatar, ScrollArea } from "@uday-tt/sparkle";
import type { ReactNode } from "react";
import { useWatch } from "react-hook-form";

interface AgentBuilderLeftPanelProps {
  title: string;
  agentConfigurationId: string | null;
  editorGateMessage?: ReactNode;
  isTriggersLoading?: boolean;
  initialRequestedSpaceIds?: string[];
  isEditorGateVisible: boolean;
  isAddingSelfAsEditor: boolean;
  onAddSelfAsEditor: () => void;
}

export function AgentBuilderLeftPanel({
  title,
  agentConfigurationId,
  editorGateMessage,
  isTriggersLoading,
  initialRequestedSpaceIds,
  isEditorGateVisible,
  isAddingSelfAsEditor,
  onAddSelfAsEditor,
}: AgentBuilderLeftPanelProps) {
  const { owner } = useAgentBuilderContext();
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

  const displayName = watchedName?.trim() || title;
  const scopeSubtitle =
    watchedScope === "visible"
      ? `Visible to everyone in ${owner.name}`
      : "Only visible to editors";

  return (
    <div className="flex h-full w-full flex-col">
      <ScrollArea className="flex-1">
        <div
          data-editor-form=""
          className="mx-auto max-w-[760px] px-5 pb-24 pt-8 sm:px-10"
        >
          <div className="flex items-center gap-3">
            <Avatar
              name={displayName}
              visual={watchedPictureUrl}
              size="md"
              className="h-11 w-11 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.01em] text-foreground notranslate">
                {displayName}
              </h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {scopeSubtitle}
              </p>
            </div>
          </div>

          <div className="mt-8 space-y-8">
            {editorGateMessage}
            <AgentBuilderInstructionsBlock
              agentConfigurationId={agentConfigurationId}
            />
            <AgentBuilderSpacesBlock
              initialRequestedSpaceIds={initialRequestedSpaceIds}
            />
            <AgentBuilderCapabilitiesBlock
              initialRequestedSpaceIds={initialRequestedSpaceIds}
            />
            <AgentBuilderTriggersBlock
              owner={owner}
              isTriggersLoading={isTriggersLoading}
              agentConfigurationId={agentConfigurationId}
            />
            <AgentBuilderSettingsBlock
              agentConfigurationId={agentConfigurationId}
              isEditorGateVisible={isEditorGateVisible}
              isAddingSelfAsEditor={isAddingSelfAsEditor}
              onAddSelfAsEditor={onAddSelfAsEditor}
            />
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

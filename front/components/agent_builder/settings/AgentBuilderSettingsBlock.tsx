import { AgentBuilderSectionContainer } from "@app/components/agent_builder/AgentBuilderSectionContainer";
import { AccessSection } from "@app/components/agent_builder/settings/AccessSection";
import { AgentBuilderAvatarSection } from "@app/components/agent_builder/settings/AgentBuilderAvatarSection";
import { AgentBuilderDescriptionSection } from "@app/components/agent_builder/settings/AgentBuilderDescriptionSection";
import { AgentBuilderNameSection } from "@app/components/agent_builder/settings/AgentBuilderNameSection";
import { TagsSection } from "@app/components/agent_builder/settings/TagsSection";

interface AgentBuilderSettingsBlockProps {
  agentConfigurationId: string | null;
  isEditorGateVisible: boolean;
  isAddingSelfAsEditor: boolean;
  onAddSelfAsEditor: () => void;
}

export function AgentBuilderSettingsBlock({
  agentConfigurationId,
  isEditorGateVisible,
  isAddingSelfAsEditor,
  onAddSelfAsEditor,
}: AgentBuilderSettingsBlockProps) {
  const isCreatingNew = !agentConfigurationId;
  return (
    <AgentBuilderSectionContainer
      title="Settings"
      description="Identity, access and tags."
    >
      <div className="space-y-4">
        <div className="flex items-end gap-6">
          <div className="flex-grow">
            <AgentBuilderNameSection isCreatingNew={isCreatingNew} />
          </div>
          <AgentBuilderAvatarSection isCreatingNew={isCreatingNew} />
        </div>
        <AgentBuilderDescriptionSection isCreatingNew={isCreatingNew} />
        <div className="border-t border-border pt-1">
          <AccessSection
            isEditorGateVisible={isEditorGateVisible}
            isAddingSelfAsEditor={isAddingSelfAsEditor}
            onAddSelfAsEditor={onAddSelfAsEditor}
          />
          <TagsSection />
        </div>
      </div>
    </AgentBuilderSectionContainer>
  );
}

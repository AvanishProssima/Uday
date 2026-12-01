import { useAgentBuilderContext } from "@app/components/agent_builder/AgentBuilderContext";
import type {
  AgentBuilderFormData,
  AgentBuilderSkillsType,
} from "@app/components/agent_builder/AgentBuilderFormContext";
import { AgentBuilderSectionContainer } from "@app/components/agent_builder/AgentBuilderSectionContainer";
import { CapabilitiesSheet } from "@app/components/agent_builder/capabilities/capabilities_sheet/CapabilitiesSheet";
import { KnowledgeConfigurationSheet } from "@app/components/agent_builder/capabilities/knowledge/KnowledgeConfigurationSheet";
import { validateMCPActionConfiguration } from "@app/components/agent_builder/capabilities/mcp/utils/formValidation";
import type { SelectedTool } from "@app/components/agent_builder/capabilities/shared/types";
import { usePresetActionHandler } from "@app/components/agent_builder/capabilities/usePresetActionHandler";
import { useSpacesContext } from "@app/components/agent_builder/SpacesContext";
import { getSheetStateForActionEdit } from "@app/components/agent_builder/skills/sheetRouting";
import { useSkillsAndActionsState } from "@app/components/agent_builder/skills/skillsAndActionsState";
import type { SheetState } from "@app/components/agent_builder/skills/types";
import { isCapabilitiesSheetOpen } from "@app/components/agent_builder/skills/types";
import { getDefaultMCPAction } from "@app/components/agent_builder/types";
import { useSkillsContext } from "@app/components/shared/skills/SkillsContext";
import { useMCPServerViewsContext } from "@app/components/shared/tools_picker/MCPServerViewsContext";
import type { BuilderAction } from "@app/components/shared/tools_picker/types";
import { useActionDisplay } from "@app/components/shared/tools_picker/useActionDisplay";
import { BACKGROUND_IMAGE_STYLE_PROPS } from "@app/components/shared/tools_picker/util";
import { useSendNotification } from "@app/hooks/useNotification";
import { getSkillIcon } from "@app/lib/skill";
import { useSkillWithRelations } from "@app/lib/swr/skill_configurations";
import type { TemplateActionPreset } from "@app/types/assistant/templates";
import {
  BookOpen01,
  Button,
  EmptyCTA,
  Hoverable,
  Icon,
  Plus,
  ShapesPlus,
  Spinner,
  Tooltip,
  XClose,
} from "@uday-tt/sparkle";
import { useCallback, useState } from "react";
import { useFieldArray, useFormContext } from "react-hook-form";

interface CapabilityChipProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  description?: string | null;
  onClick: () => void;
  onRemove: () => void;
}

function CapabilityChip({
  icon,
  label,
  description,
  onClick,
  onRemove,
}: CapabilityChipProps) {
  const chip = (
    <div
      role="button"
      tabIndex={0}
      data-cap-chip=""
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) {
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className="inline-flex h-[34px] max-w-full cursor-pointer items-center gap-2 rounded-[9px] border border-border-dark bg-panel-background px-2.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon
        visual={icon}
        size="xs"
        className="shrink-0 text-muted-foreground"
      />
      <span className="truncate">{label}</span>
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className="rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-muted-background hover:text-foreground"
      >
        <Icon visual={XClose} size="xs" />
      </button>
    </div>
  );

  if (!description) {
    return chip;
  }

  return <Tooltip tooltipTriggerAsChild label={description} trigger={chip} />;
}

interface SkillCardProps {
  skill: AgentBuilderSkillsType;
  onRemove: () => void;
  onClick: () => void;
}

function SkillCard({ skill, onRemove, onClick }: SkillCardProps) {
  return (
    <CapabilityChip
      icon={getSkillIcon(skill.icon)}
      label={skill.name}
      description={skill.description}
      onClick={onClick}
      onRemove={onRemove}
    />
  );
}

interface ToolCapabilityChipProps {
  action: BuilderAction;
  onClick: () => void;
  onRemove: () => void;
}

function ToolCapabilityChip({
  action,
  onClick,
  onRemove,
}: ToolCapabilityChipProps) {
  const { icon, displayName, description } = useActionDisplay(action);

  return (
    <CapabilityChip
      icon={icon}
      label={displayName}
      description={description}
      onClick={onClick}
      onRemove={onRemove}
    />
  );
}

interface ActionButtonsProps {
  onClickKnowledge: () => void;
  onClickCapability: () => void;
}

function ActionButtons({
  onClickKnowledge,
  onClickCapability,
}: ActionButtonsProps) {
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        onClick={onClickCapability}
        label="Add capabilities"
        icon={ShapesPlus}
        variant="primary"
      />
      <Button
        type="button"
        onClick={onClickKnowledge}
        label="Add knowledge"
        icon={BookOpen01}
        variant="outline"
      />
    </div>
  );
}

interface AgentBuilderCapabilitiesBlockProps {
  initialRequestedSpaceIds?: string[];
}

export function AgentBuilderCapabilitiesBlock({
  initialRequestedSpaceIds,
}: AgentBuilderCapabilitiesBlockProps) {
  const sendNotification = useSendNotification();
  const { owner } = useAgentBuilderContext();

  const { getValues } = useFormContext<AgentBuilderFormData>();
  const {
    fields: skillFields,
    remove: removeSkill,
    append: appendSkills,
  } = useFieldArray<AgentBuilderFormData, "skills">({
    name: "skills",
  });
  const {
    fields: actionFields,
    remove: removeAction,
    append: appendActions,
    update: updateAction,
  } = useFieldArray<AgentBuilderFormData, "actions">({
    name: "actions",
  });
  const {
    mcpServerViewsWithKnowledge,
    mcpServerViewsWithoutKnowledge,
    mcpServerViews,
  } = useMCPServerViewsContext();
  const { skills: allSkills, isSkillsLoading } = useSkillsContext();
  const { spaces } = useSpacesContext();

  const { alreadyAddedSkillIds } = useSkillsAndActionsState(
    skillFields,
    actionFields,
    mcpServerViews,
    allSkills,
    spaces
  );

  const [sheetState, setSheetState] = useState<SheetState>({ state: "closed" });

  // Handle preset actions from templates.
  const setKnowledgeActionFromPreset = useCallback(
    (
      actionData: {
        action: BuilderAction;
        index: number | null;
        presetData?: TemplateActionPreset;
      } | null
    ) => {
      if (actionData) {
        setSheetState({
          state: "knowledge",
          action: actionData.action,
          index: actionData.index,
          presetData: actionData.presetData,
        });
      }
    },
    []
  );

  usePresetActionHandler({
    fields: actionFields,
    append: appendActions,
    setKnowledgeAction: setKnowledgeActionFromPreset,
  });

  // Sheets own closing after save; this handler only upserts into the form state.
  const handleToolEditSave = (updatedAction: BuilderAction) => {
    if (
      (sheetState.state === "configuration" ||
        sheetState.state === "knowledge") &&
      sheetState.index !== null
    ) {
      updateAction(sheetState.index, updatedAction);
      return;
    }

    appendActions(updatedAction);
  };

  const handleActionEdit = (action: BuilderAction, index: number) => {
    setSheetState(
      getSheetStateForActionEdit({
        action,
        index,
        mcpServerViewsWithKnowledge,
        mcpServerViewsWithoutKnowledge,
      })
    );
  };

  const { fetchSkillWithRelations } = useSkillWithRelations(owner, {
    onSuccess: ({ skill }) =>
      setSheetState({
        state: "info",
        kind: "skill",
        capability: skill,
        hasPreviousPage: false,
      }),
  });

  const handleCapabilitiesSave = useCallback(
    ({
      skills,
      tools,
    }: {
      skills: AgentBuilderSkillsType[];
      tools: SelectedTool[];
    }) => {
      // Validate any configured tools before adding
      for (const tool of tools) {
        if (tool.configuredAction) {
          const validation = validateMCPActionConfiguration(
            tool.configuredAction,
            tool.view
          );

          if (!validation.isValid) {
            sendNotification({
              title: "Configuration validation failed",
              description: validation.errorMessage!,
              type: "error",
            });
            return;
          }
        }
      }
      const validatedActions = tools.map(
        (tool) => tool.configuredAction ?? getDefaultMCPAction(tool.view)
      );

      appendSkills(skills);
      appendActions(validatedActions);
    },
    [appendSkills, appendActions, sendNotification]
  );

  const handleClickKnowledge = () => {
    // We don't know which action will be selected so we will create a generic MCP action.
    const action = getDefaultMCPAction();

    setSheetState({
      state: "knowledge",
      action: {
        ...action,
        configurationRequired: true, // it's always required for knowledge
      },
      index: null,
    });
  };

  const handleClickCapability = () => {
    setSheetState({ state: "selection" });
  };

  const handleCloseSheet = useCallback(() => {
    setSheetState({ state: "closed" });
  }, []);

  const hasCapabilitiesConfigured =
    actionFields.length > 0 || skillFields.length > 0;

  return (
    <AgentBuilderSectionContainer
      title="Capabilities and knowledge"
      description={
        <>
          Add skills, tools, and knowledge to enhance your agent's abilities.
          Need help? Check our{" "}
          <Hoverable
            variant="primary"
            href="https://uday.prossimatech.com/docs/skills"
            target="_blank"
          >
            guide
          </Hoverable>
          .
        </>
      }
    >
      <div className="flex-1">
        {isSkillsLoading ? (
          <div className="flex h-40 w-full items-center justify-center">
            <Spinner />
          </div>
        ) : hasCapabilitiesConfigured ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {actionFields.map((field, index) => (
                <ToolCapabilityChip
                  key={field.id}
                  action={field}
                  onRemove={() => removeAction(index)}
                  onClick={() => handleActionEdit(field, index)}
                />
              ))}
              <button
                type="button"
                onClick={handleClickKnowledge}
                className="inline-flex h-[34px] items-center gap-1.5 rounded-[9px] border border-dashed border-border-dark bg-panel-background px-2.5 text-sm font-medium text-highlight transition-colors hover:bg-hover"
              >
                <Icon visual={Plus} size="xs" />
                <span>Add knowledge</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {skillFields.map((field, index) => (
                <SkillCard
                  key={field.id}
                  skill={field}
                  onRemove={() => removeSkill(index)}
                  onClick={() => {
                    void fetchSkillWithRelations(field.sId);
                  }}
                />
              ))}
              <button
                type="button"
                onClick={handleClickCapability}
                className="inline-flex h-[34px] items-center gap-1.5 rounded-[9px] border border-dashed border-border-dark bg-panel-background px-2.5 text-sm font-medium text-highlight transition-colors hover:bg-hover"
              >
                <Icon visual={Plus} size="xs" />
                <span>Add capabilities</span>
              </button>
            </div>
          </div>
        ) : (
          <EmptyCTA
            action={
              <ActionButtons
                onClickKnowledge={handleClickKnowledge}
                onClickCapability={handleClickCapability}
              />
            }
            className="pb-5"
            style={BACKGROUND_IMAGE_STYLE_PROPS}
          />
        )}
      </div>
      <KnowledgeConfigurationSheet
        onClose={handleCloseSheet}
        onSave={handleToolEditSave}
        action={sheetState.state === "knowledge" ? sheetState.action : null}
        actions={actionFields}
        isEditing={
          sheetState.state === "knowledge" && sheetState.index !== null
        }
        mcpServerViews={mcpServerViewsWithKnowledge}
        getAgentInstructions={() => getValues("instructions")}
        presetActionData={
          sheetState.state === "knowledge" ? sheetState.presetData : undefined
        }
        initialRequestedSpaceIds={initialRequestedSpaceIds}
      />
      <CapabilitiesSheet
        isOpen={isCapabilitiesSheetOpen(sheetState)}
        sheetState={
          isCapabilitiesSheetOpen(sheetState)
            ? sheetState
            : { state: "selection" }
        }
        onClose={handleCloseSheet}
        onCapabilitiesSave={handleCapabilitiesSave}
        onToolEditSave={handleToolEditSave}
        onStateChange={setSheetState}
        alreadyAddedSkillIds={alreadyAddedSkillIds}
        selectedActions={actionFields}
        getAgentInstructions={() => getValues("instructions")}
      />
    </AgentBuilderSectionContainer>
  );
}

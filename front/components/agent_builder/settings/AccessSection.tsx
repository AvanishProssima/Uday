import { useAgentBuilderContext } from "@app/components/agent_builder/AgentBuilderContext";
import type { AgentBuilderFormData } from "@app/components/agent_builder/AgentBuilderFormContext";
import { useDataSourceViewsContext } from "@app/components/agent_builder/DataSourceViewsContext";
import { SlackSettingsSheet } from "@app/components/agent_builder/settings/SlackSettingsSheet";
import { ManageUsersPanel } from "@app/components/assistant/conversation/space/ManageUsersPanel";
import { BecomeEditorButton } from "@app/components/shared/BecomeEditorButton";
import { useWorkspacePermissions } from "@app/lib/swr/permissions";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Eye,
  EyeOff,
  SlackLogo,
  Users01,
} from "@uday-tt/sparkle";
// biome-ignore lint/correctness/noUnusedImports: ignored using `--suppress`
import React, { useState } from "react";
import { useController } from "react-hook-form";

interface AccessSectionProps {
  isEditorGateVisible: boolean;
  isAddingSelfAsEditor: boolean;
  onAddSelfAsEditor: () => void;
}

export function AccessSection({
  isEditorGateVisible,
  isAddingSelfAsEditor,
  onAddSelfAsEditor,
}: AccessSectionProps) {
  const { field: scope } = useController<
    AgentBuilderFormData,
    "agentSettings.scope"
  >({
    name: "agentSettings.scope",
  });

  const {
    field: { value: slackProvider },
  } = useController<AgentBuilderFormData, "agentSettings.slackProvider">({
    name: "agentSettings.slackProvider",
  });

  const {
    field: { value: editors, onChange: onChangeEditors },
  } = useController<AgentBuilderFormData, "agentSettings.editors">({
    name: "agentSettings.editors",
  });

  const [showSlackSettings, setShowSlackSettings] = useState(false);
  const [isEditorsOpen, setIsEditorsOpen] = useState(false);

  const { supportedDataSourceViews } = useDataSourceViewsContext();
  const { owner } = useAgentBuilderContext();
  const { hasPermission } = useWorkspacePermissions();

  const canPublishAgent = hasPermission("publish", "agent");

  const getDisplayValue = () => {
    return scope.value === "visible" ? "Published" : "Unpublished";
  };

  const getDisplayIcon = () => {
    return scope.value === "visible" ? Eye : EyeOff;
  };

  const slackDataSource = slackProvider
    ? supportedDataSourceViews.find(
        (dsv) => dsv.dataSource.connectorProvider === slackProvider
      )?.dataSource
    : null;

  const buttonLabel =
    editors.length <= 1 ? "Add editors" : `${editors.length} editors`;

  return (
    <div
      data-setting-row=""
      className="flex min-h-[68px] flex-wrap items-center justify-between gap-4 border-b border-border py-2.5"
    >
      <div className="min-w-0">
        <div
          data-field-label=""
          className="text-[13.5px] font-medium text-foreground"
        >
          Editors & Access
        </div>
        <div className="mt-0.5 text-[13px] text-muted-foreground">
          {scope.value === "visible"
            ? "Everyone in the workspace can start a conversation with this agent."
            : "Only editors can see and use this agent."}
        </div>
      </div>
      <div className="flex flex-row flex-wrap items-center gap-2">
        {isEditorGateVisible ? (
          <BecomeEditorButton
            isLoading={isAddingSelfAsEditor}
            onClick={onAddSelfAsEditor}
          />
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              icon={Users01}
              label={buttonLabel}
              onClick={() => setIsEditorsOpen(true)}
              type="button"
            />
            <ManageUsersPanel
              isOpen={isEditorsOpen}
              setIsOpen={setIsEditorsOpen}
              owner={owner}
              mode="editors-only"
              editors={editors || []}
              onEditorsChange={onChangeEditors}
            />
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              icon={getDisplayIcon()}
              label={getDisplayValue()}
              isSelect
              type="button"
              disabled={!canPublishAgent}
              tooltip={
                !canPublishAgent
                  ? "You don’t have permission to publish agents."
                  : undefined
              }
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              label="Published"
              description="Visible & usable by all members of the workspace."
              icon={Eye}
              onClick={() => scope.onChange("visible")}
              disabled={!canPublishAgent}
            />
            <DropdownMenuItem
              label="Unpublished"
              description="Visible & usable by editors only."
              icon={EyeOff}
              onClick={() => scope.onChange("hidden")}
              disabled={!canPublishAgent}
            />
          </DropdownMenuContent>
        </DropdownMenu>

        {scope.value === "visible" && slackDataSource && canPublishAgent && (
          <>
            <Button
              variant="outline"
              label="Slack preferences"
              icon={SlackLogo}
              onClick={() => setShowSlackSettings(true)}
              type="button"
            />
            <SlackSettingsSheet
              isOpen={showSlackSettings}
              onOpenChange={() => setShowSlackSettings(false)}
              slackDataSource={slackDataSource}
            />
          </>
        )}
      </div>
    </div>
  );
}

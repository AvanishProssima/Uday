import { useAgentBuilderContext } from "@app/components/agent_builder/AgentBuilderContext";
import type { AgentBuilderTriggerType } from "@app/components/agent_builder/AgentBuilderFormContext";
import { getIcon } from "@app/components/resources/resources_icons";
import { useAuth } from "@app/lib/auth/AuthContext";
import { describeScheduleConfig } from "@app/lib/utils/schedule_description";
import { normalizeWebhookIcon } from "@app/lib/webhook_source";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type { WebhookSourceViewType } from "@app/types/triggers/webhooks";
import { CLIENT_SIDE_WEBHOOK_PRESETS } from "@app/types/triggers/webhooks_client_side";
import { Button, Clock, cn, Icon, XClose } from "@uday-tt/sparkle";
import { useMemo } from "react";

function getTriggerIconComponent(trigger: AgentBuilderTriggerType) {
  switch (trigger.kind) {
    case "schedule":
      return Clock;
    case "webhook":
      return getIcon(
        normalizeWebhookIcon(
          trigger.provider
            ? CLIENT_SIDE_WEBHOOK_PRESETS[trigger.provider].icon
            : null
        )
      );
    default:
      assertNever(trigger);
  }
}

function getWebhookCardDescription({
  webhookTrigger,
  webhookSourceView,
}: {
  webhookTrigger: AgentBuilderTriggerType & { kind: "webhook" };
  webhookSourceView: WebhookSourceViewType | undefined;
}) {
  return (
    "Triggered " +
    (webhookTrigger.configuration.event
      ? "by " + webhookTrigger.configuration.event + " events"
      : "") +
    " on " +
    (webhookSourceView?.customName ?? webhookSourceView?.webhookSource.name) +
    "'s source."
  );
}

interface TriggerCardProps {
  trigger: AgentBuilderTriggerType;
  webhookSourceView: WebhookSourceViewType | undefined;
  onRemove: () => void;
  onEdit?: () => void;
}

export function TriggerCard({
  trigger,
  webhookSourceView,
  onRemove,
  onEdit,
}: TriggerCardProps) {
  const { isAdmin } = useAgentBuilderContext();
  const { user } = useAuth();
  const isEditor = trigger.editor === user?.id;
  const description = useMemo(() => {
    switch (trigger.kind) {
      case "schedule":
        try {
          return `Runs ${describeScheduleConfig(trigger.configuration)}.`;
        } catch {
          return "";
        }
      case "webhook":
        return getWebhookCardDescription({
          webhookTrigger: trigger,
          webhookSourceView,
        });
    }
  }, [trigger, webhookSourceView]);

  const resolvedIcon = webhookSourceView?.provider
    ? getIcon(
        normalizeWebhookIcon(
          CLIENT_SIDE_WEBHOOK_PRESETS[webhookSourceView.provider].icon
        )
      )
    : getTriggerIconComponent(trigger);

  const isDisabled = trigger.status !== "enabled";
  const canRemove = isEditor || isAdmin;

  return (
    <div
      role={onEdit ? "button" : undefined}
      tabIndex={onEdit ? 0 : undefined}
      data-setting-row=""
      onClick={onEdit}
      onKeyDown={(e) => {
        if (!onEdit || e.target !== e.currentTarget) {
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onEdit();
        }
      }}
      className={cn(
        "flex min-h-[68px] items-center gap-4 border-b border-border py-2.5 last:border-b-0",
        onEdit &&
          "cursor-pointer rounded-lg px-2 -mx-2 transition-colors hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        isDisabled && "opacity-60"
      )}
    >
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] bg-highlight-50 text-highlight-600 dark:bg-muted-background dark:text-highlight-400">
        <Icon visual={resolvedIcon} size="sm" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">
          {trigger.name}
        </div>
        {(description || trigger.editorName) && (
          <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
            {description}
            {description && trigger.editorName && " · "}
            {trigger.editorName && <span>Managed by {trigger.editorName}</span>}
          </div>
        )}
      </div>
      {canRemove && (
        <Button
          type="button"
          icon={XClose}
          variant="ghost-secondary"
          size="xs"
          aria-label={`Remove ${trigger.name}`}
          tooltip="Remove trigger"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        />
      )}
    </div>
  );
}

import { useAgentBuilderContext } from "@app/components/agent_builder/AgentBuilderContext";
import { useAgentBuilderIdentity } from "@app/components/agent_builder/useAgentBuilderIdentity";
import { SCOPE_INFO } from "@app/components/assistant/details/AgentDetailsSheet";
import { UdayLogoSquare } from "@app/components/UdayBrand";
import { useAppRouter } from "@app/lib/platform";
import { PRODUCT_NAME } from "@app/lib/product";
import { getAgentBuilderRoute } from "@app/lib/utils/router";
import type { ButtonProps } from "@uday-tt/sparkle";
import { Button, ChevronRight, Chip, Icon } from "@uday-tt/sparkle";

interface AgentBuilderTopBarProps {
  fallbackTitle: string;
  isDirty: boolean;
  onCancel: () => void;
  saveButtonProps?: ButtonProps;
}

export function AgentBuilderTopBar({
  fallbackTitle,
  isDirty,
  onCancel,
  saveButtonProps,
}: AgentBuilderTopBarProps) {
  const { owner } = useAgentBuilderContext();
  const router = useAppRouter();
  const { displayName, scope } = useAgentBuilderIdentity(fallbackTitle);
  const scopeMeta = scope ? SCOPE_INFO[scope] : null;

  return (
    <header
      data-editor-topbar=""
      className="flex h-14 w-full flex-none items-center gap-3 border-b border-separator bg-panel-background pl-[22px] pr-5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex shrink-0 items-center gap-2">
          <UdayLogoSquare className="h-6 w-6" />
          <span className="hidden text-sm font-semibold tracking-tight text-foreground sm:inline">
            {PRODUCT_NAME}
          </span>
        </div>
        <nav
          aria-label="Agent breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-[13.5px] text-muted-foreground"
        >
          <button
            type="button"
            onClick={() =>
              router.push(getAgentBuilderRoute(owner.sId, "manage"))
            }
            className="shrink-0 rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            Agents
          </button>
          <Icon
            visual={ChevronRight}
            size="xs"
            className="shrink-0 text-faint"
          />
          <span className="truncate font-medium text-foreground notranslate">
            {displayName}
          </span>
          {scopeMeta && (
            <Chip
              size="xs"
              color={scopeMeta.color}
              label={scopeMeta.shortLabel}
              className="ml-1 shrink-0"
            />
          )}
        </nav>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {isDirty && (
          <span
            data-unsaved-indicator=""
            className="hidden text-xs text-muted-foreground sm:inline"
          >
            Unsaved changes
          </span>
        )}
        <Button
          variant="ghost"
          size="sm"
          label="Cancel"
          onClick={onCancel}
          type="button"
        />
        {saveButtonProps && (
          <Button type="button" size="sm" {...saveButtonProps} />
        )}
      </div>
    </header>
  );
}

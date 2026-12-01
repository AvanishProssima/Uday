import { SpaceBreadCrumbs } from "@app/components/spaces/SpaceBreadcrumb";
import { LinkWrapper } from "@app/lib/platform";
import { getSpaceIcon, getSpaceName } from "@app/lib/spaces";
import type { DataSourceViewCategory } from "@app/types/api/public/spaces";
import type { DataSourceViewType } from "@app/types/data_source_view";
import type { SpaceType } from "@app/types/space";
import type { LightWorkspaceType } from "@app/types/user";
import { Icon } from "@uday-tt/sparkle";
import React from "react";

export const ACTION_BUTTONS_CONTAINER_ID = "space-action-buttons-container";
export const TRIGGER_BUTTONS_CONTAINER_ID = "space-trigger-buttons-container";

interface SpacePageToolsProps {
  category: DataSourceViewCategory | undefined;
  dataSourceView: DataSourceViewType | undefined;
  owner: LightWorkspaceType;
  parentId: string | undefined;
  space: SpaceType;
}

function getSpaceSubtitle(space: SpaceType): string {
  if (space.kind === "global") {
    return "Company data · accessible to everyone in the workspace";
  }
  return space.isRestricted
    ? "Restricted space · limited to selected members"
    : "Open space · accessible to everyone in the workspace";
}

export function SpacePageHeader({
  category,
  dataSourceView,
  owner,
  parentId,
  space,
}: SpacePageToolsProps) {
  const description = React.useMemo(() => {
    if (space.kind === "system") {
      if (category === "managed" && !dataSourceView) {
        return (
          <>
            Here you can authorize Connections and control what data Uday can
            access. Once connected, data can be distributed to Open Spaces
            (accessible to all workspace members) or Restricted Spaces (limited
            access). <br />
            Need help? Check out our{" "}
            <LinkWrapper
              href="https://uday.prossimatech.com/docs/data"
              className="text-highlight"
              target="_blank"
            >
              guide
            </LinkWrapper>
            .
          </>
        );
      } else if (category === "triggers") {
        return (
          <>
            Here you can add new trigger sources to your workspace. Once
            created, those sources can be used in the Agent Builder to trigger
            Agents.
          </>
        );
      } else {
        return null;
      }
    }

    return null;
  }, [category, dataSourceView, space.kind]);

  const isRootSpace = !category && space.kind !== "system";
  const SpaceIcon = getSpaceIcon(space);

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex min-h-10 w-full flex-wrap items-start justify-between gap-4">
        {isRootSpace ? (
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-highlight-50 text-highlight-600 dark:bg-muted-background dark:text-highlight-400">
              <Icon visual={SpaceIcon} size="md" />
            </span>
            <div className="min-w-0">
              <h1 className="heading-2xl truncate text-foreground">
                {getSpaceName(space)}
              </h1>
              <p className="mt-1 text-[15px] leading-[1.45] text-muted-foreground">
                {getSpaceSubtitle(space)}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex min-h-9 items-center">
            <SpaceBreadCrumbs
              space={space}
              category={category}
              owner={owner}
              dataSourceView={dataSourceView}
              parentId={parentId}
            />
          </div>
        )}
        <div className="flex shrink-0 items-center [&_[data-button-size='sm']]:h-9 [&_[data-button-size='sm']]:rounded-[10px]">
          <div id={ACTION_BUTTONS_CONTAINER_ID} className="flex gap-2" />
          <div id={TRIGGER_BUTTONS_CONTAINER_ID} className="flex gap-2" />
        </div>
      </div>
      {description && (
        <div className="text-[15px] leading-[1.45] text-muted-foreground">
          {description}
        </div>
      )}
    </div>
  );
}

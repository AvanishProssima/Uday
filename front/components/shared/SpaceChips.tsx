import { getSpaceIcon, getSpaceName } from "@app/lib/spaces";
import type { SpaceType } from "@app/types/space";
import { Icon, XClose } from "@uday-tt/sparkle";

interface SpaceChipsProps {
  spaces: SpaceType[];
  onRemoveSpace?: (space: SpaceType) => void;
}

export function SpaceChips({ spaces, onRemoveSpace }: SpaceChipsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {spaces.map((space) => {
        const SpaceIcon = getSpaceIcon(space);
        const canRemove = space.kind !== "global" && Boolean(onRemoveSpace);

        return (
          <span
            key={space.sId}
            data-cap-chip=""
            className="inline-flex h-[34px] items-center gap-2 rounded-[9px] border border-border-dark bg-panel-background px-2.5 text-sm font-medium text-foreground shadow-xs"
          >
            <Icon
              visual={SpaceIcon}
              size="xs"
              className="shrink-0 text-muted-foreground"
            />
            <span className="truncate">{getSpaceName(space)}</span>
            {canRemove && onRemoveSpace && (
              <button
                type="button"
                aria-label={`Remove ${getSpaceName(space)}`}
                onClick={() => onRemoveSpace(space)}
                className="rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
              >
                <Icon visual={XClose} size="xs" />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

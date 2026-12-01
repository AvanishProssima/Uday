import { CapabilityChip } from "@app/components/shared/CapabilityChip";
import { getSpaceIcon, getSpaceName } from "@app/lib/spaces";
import type { SpaceType } from "@app/types/space";

interface SpaceChipsProps {
  spaces: SpaceType[];
  onRemoveSpace?: (space: SpaceType) => void;
}

export function SpaceChips({ spaces, onRemoveSpace }: SpaceChipsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {spaces.map((space) => (
        <CapabilityChip
          key={space.sId}
          icon={getSpaceIcon(space)}
          label={getSpaceName(space)}
          onRemove={
            space.kind !== "global" && onRemoveSpace
              ? () => onRemoveSpace(space)
              : undefined
          }
        />
      ))}
    </div>
  );
}

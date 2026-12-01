import type { EditedByUser } from "@app/types/user";
import { ANONYMOUS_USER_IMAGE_URL } from "@app/types/user";
import { Avatar, Icon, Tooltip } from "@uday-tt/sparkle";
import type React from "react";

interface SpaceSourceCardProps {
  label: string;
  icon: React.ComponentType;
  description?: string | null;
  editedByUser?: EditedByUser | null;
  syncStatus: React.ReactNode;
  usedBy: React.ReactNode;
  onClick?: () => void;
}

export function SpaceSourceCard({
  label,
  icon,
  description,
  editedByUser,
  syncStatus,
  usedBy,
  onClick,
}: SpaceSourceCardProps) {
  const avatarUrl = editedByUser?.imageUrl ?? ANONYMOUS_USER_IMAGE_URL;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) {
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
      className="flex cursor-pointer flex-col gap-3.5 rounded-2xl border border-border-dark bg-panel-background p-5 transition-shadow hover:shadow-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted-background">
          <Icon visual={icon} size="md" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">
            {label}
          </div>
        </div>
        {editedByUser?.fullName ? (
          <Tooltip
            label={`Managed by ${editedByUser.fullName}`}
            trigger={
              <Avatar
                visual={avatarUrl}
                size="xs"
                isRounded
                className="shrink-0"
              />
            }
          />
        ) : (
          <Avatar visual={avatarUrl} size="xs" isRounded className="shrink-0" />
        )}
      </div>

      {description && (
        <p className="line-clamp-2 text-[13px] leading-[1.45] text-muted-foreground">
          {description}
        </p>
      )}

      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <div>{syncStatus}</div>
        <div onClick={(e) => e.stopPropagation()}>{usedBy}</div>
      </div>
    </div>
  );
}

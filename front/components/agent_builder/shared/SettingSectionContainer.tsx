import { cn, Label } from "@uday-tt/sparkle";
import type { ReactNode } from "react";

interface SettingSectionContainerProps {
  title: string;
  children: ReactNode;
  className?: string;
}

export function SettingSectionContainer({
  title,
  children,
  className,
}: SettingSectionContainerProps) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label
        data-field-label=""
        className="text-[13.5px] font-medium text-foreground"
      >
        {title}
      </Label>
      {children}
    </div>
  );
}

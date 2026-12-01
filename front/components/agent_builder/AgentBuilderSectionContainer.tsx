import type { ReactNode } from "react";
// biome-ignore lint/correctness/noUnusedImports: ignored using `--suppress`
import React from "react";

interface AgentBuilderSectionContainerProps {
  title: string;
  description?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
}

export function AgentBuilderSectionContainer({
  title,
  description,
  headerActions,
  children,
}: AgentBuilderSectionContainerProps) {
  return (
    <section className="flex flex-col gap-3 border-t border-separator pt-7">
      <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-baseline">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold leading-snug text-foreground">
            {title}
          </h2>
          {description && (
            <div className="mt-0.5 text-[13.5px] leading-[1.45] text-muted-foreground">
              {description}
            </div>
          )}
        </div>
        {headerActions && (
          <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto">
            <div className="flex items-center gap-2">{headerActions}</div>
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

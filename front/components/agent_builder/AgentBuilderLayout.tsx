import { usePreviewPanelContext } from "@app/components/agent_builder/PreviewPanelContext";
import { useIsMobile } from "@app/lib/swr/useIsMobile";
import {
  cn,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@uday-tt/sparkle";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import type { ImperativePanelHandle } from "react-resizable-panels";

const COLLAPSED_RIGHT_PANEL_SIZE = 3;
const MIN_EXPANDED_RIGHT_PANEL_SIZE = 20;
const LEFT_PANEL_SIZE = 50;
const RIGHT_PANEL_SIZE = 50;

interface AgentBuilderLayoutProps {
  topBar?: React.ReactNode;
  leftPanel: React.ReactNode;
  rightPanel: React.ReactNode;
}

export function AgentBuilderLayout({
  topBar,
  leftPanel,
  rightPanel,
}: AgentBuilderLayoutProps) {
  const isMobile = useIsMobile();
  const { isPreviewPanelOpen, setIsPreviewPanelOpen } =
    usePreviewPanelContext();
  const previewPanelRef = useRef<ImperativePanelHandle>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (previewPanelRef.current) {
      if (isPreviewPanelOpen) {
        previewPanelRef.current.expand();
      } else {
        previewPanelRef.current.collapse();
      }
    }
  }, [isPreviewPanelOpen]);

  const handlePanelCollapse = () => {
    setIsPreviewPanelOpen(false);
  };

  const handlePanelExpand = () => {
    setIsPreviewPanelOpen(true);
  };

  return (
    <div className="flex h-dvh flex-col bg-panel-background text-foreground">
      {topBar}
      <div
        className={cn(
          "relative flex min-h-0 w-full flex-1 flex-col overflow-hidden",
          "bg-panel-background text-foreground"
        )}
      >
        <main className="flex h-full min-h-0 w-full flex-col items-center">
          {loaded && (
            <div className="flex h-full min-h-0 w-full">
              {isMobile ? (
                leftPanel
              ) : (
                <ResizablePanelGroup
                  id="agent-builder-layout"
                  autoSaveId="agent-builder-layout"
                  direction="horizontal"
                  className="h-full w-full"
                >
                  <ResizablePanel defaultSize={LEFT_PANEL_SIZE} minSize={30}>
                    <div className="h-full w-full overflow-y-auto bg-panel-background">
                      {leftPanel}
                    </div>
                  </ResizablePanel>

                  <ResizableHandle
                    withHandle={isPreviewPanelOpen}
                    disabled={!isPreviewPanelOpen}
                    onDragging={(isDragging) => setIsResizing(isDragging)}
                  />

                  <ResizablePanel
                    ref={previewPanelRef}
                    id="preview-panel"
                    defaultSize={RIGHT_PANEL_SIZE}
                    minSize={
                      isPreviewPanelOpen
                        ? MIN_EXPANDED_RIGHT_PANEL_SIZE
                        : COLLAPSED_RIGHT_PANEL_SIZE
                    }
                    collapsedSize={COLLAPSED_RIGHT_PANEL_SIZE}
                    collapsible={true}
                    onCollapse={handlePanelCollapse}
                    onExpand={handlePanelExpand}
                    className={
                      !isResizing
                        ? "overflow-hidden transition-all duration-300 ease-in-out"
                        : "overflow-hidden"
                    }
                  >
                    <div className="h-full w-full overflow-y-auto border-l border-separator bg-sidebar-background">
                      {rightPanel}
                    </div>
                  </ResizablePanel>
                </ResizablePanelGroup>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

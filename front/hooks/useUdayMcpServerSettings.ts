import { useSendNotification } from "@app/hooks/useNotification";
import type { UdayMcpServerSettings } from "@app/lib/api/mcp_server/uday_mcp_server_settings";
import { getUdayMcpServerSettingsFromMetadata } from "@app/lib/api/mcp_server/uday_mcp_server_settings";
import { clientFetch } from "@app/lib/egress/client";
import { useAuthContext } from "@app/lib/swr/workspaces";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { LightWorkspaceType } from "@app/types/user";
import { useEffect, useState } from "react";

interface UseUdayMcpServerSettingsProps {
  owner: LightWorkspaceType;
}

export function useUdayMcpServerSettings({
  owner,
}: UseUdayMcpServerSettingsProps) {
  const sendNotification = useSendNotification();
  const { mutateAuthContext } = useAuthContext({ workspaceId: owner.sId });
  const [settings, setSettings] = useState<UdayMcpServerSettings>(() =>
    getUdayMcpServerSettingsFromMetadata(owner.metadata)
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setSettings(getUdayMcpServerSettingsFromMetadata(owner.metadata));
  }, [owner.metadata]);

  const saveSettings = async (
    nextSettings: UdayMcpServerSettings
  ): Promise<boolean> => {
    setIsSaving(true);
    try {
      const res = await clientFetch(`/api/w/${owner.sId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          udayMcpServerSettings: nextSettings,
        }),
      });

      if (!res.ok) {
        throw new Error("Failed to update Uday MCP server settings");
      }

      setSettings(nextSettings);
      // Revalidation is best-effort; failure does not mean the save failed.
      await mutateAuthContext().catch(() => {
        // Non-critical — settings will sync on next navigation.
      });
      return true;
    } catch (error) {
      sendNotification({
        type: "error",
        title: "Failed to update Uday MCP server settings",
        description: normalizeError(error).message,
      });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  return {
    settings,
    isSaving,
    saveSettings,
  };
}

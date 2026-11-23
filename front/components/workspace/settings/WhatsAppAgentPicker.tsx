import { useSendNotification } from "@app/hooks/useNotification";
import { useAgentConfigurations } from "@app/lib/swr/assistants";
import {
  type PostWhatsAppConnectionAgentResponseBody,
  setWhatsAppConnectionAgent,
} from "@app/lib/swr/whatsapp";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@uday-tt/sparkle";
import { useState } from "react";

// The WhatsApp Agent picker (ticket #462): the admin control that chooses
// the one agent answering the workspace's inbound WhatsApp chats, or returns
// to the default-agent resolution. Lives inside WhatsAppConnectionCard.

interface WhatsAppAgentPickerProps {
  workspaceId: string;
  /** Called with the refreshed connection after a successful change. */
  onDesignated: (body: PostWhatsAppConnectionAgentResponseBody) => void;
}

export const WHATSAPP_AGENT_DEFAULT_OPTION_LABEL =
  "Use the default agent" as const;

export function WhatsAppAgentPicker({
  workspaceId,
  onDesignated,
}: WhatsAppAgentPickerProps) {
  const sendNotification = useSendNotification();
  const [isOpen, setIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Fetched only while the picker is open (REACT2: the agents list is not
  // needed until the admin goes looking for it).
  const { agentConfigurations, isAgentConfigurationsLoading } =
    useAgentConfigurations({
      workspaceId,
      agentsGetView: "list",
      sort: "alphabetical",
      disabled: !isOpen,
    });

  const designate = async (agentConfigurationId: string | null) => {
    setIsSaving(true);
    try {
      const res = await setWhatsAppConnectionAgent({
        workspaceId,
        agentConfigurationId,
      });
      if (res.isErr()) {
        sendNotification({
          type: "error",
          title: "Failed to set the WhatsApp Agent",
          description: res.error.message,
        });
      } else {
        onDesignated(res.value);
        sendNotification({
          type: "success",
          title:
            agentConfigurationId === null
              ? "WhatsApp Agent cleared"
              : "WhatsApp Agent updated",
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        setIsOpen(open);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="xs"
          label="Change"
          isSelect
          isLoading={isSaving || (isOpen && isAgentConfigurationsLoading)}
          disabled={isSaving}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          label={WHATSAPP_AGENT_DEFAULT_OPTION_LABEL}
          onClick={() => void designate(null)}
        />
        {agentConfigurations
          .filter((agent) => agent.status === "active")
          .map((agent) => (
            <DropdownMenuItem
              key={agent.sId}
              label={agent.name}
              onClick={() => void designate(agent.sId)}
            />
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

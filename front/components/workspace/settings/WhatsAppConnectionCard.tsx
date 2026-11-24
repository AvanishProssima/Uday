import { useSendNotification } from "@app/hooks/useNotification";
import { useFeatureFlags } from "@app/lib/auth/AuthContext";
import { useRegionContext } from "@app/lib/auth/RegionContext";
import {
  disconnectWhatsAppConnection,
  useWhatsAppConnection,
} from "@app/lib/swr/whatsapp";
import { WHATSAPP_BILLING_POINTER_TEXT } from "@app/lib/whatsapp/tool_text";
import { setupOAuthConnection } from "@app/types/oauth/client/setup";
import type { WorkspaceType } from "@app/types/user";
import type { WhatsAppCatalogEntryStateType } from "@app/types/whatsapp";
import { Button, ContextItem, MetaLogo } from "@uday-tt/sparkle";
import { useState } from "react";

import { WhatsAppAgentPicker } from "./WhatsAppAgentPicker";

// The WhatsApp Connection's admin surface (ticket #459): whether the
// workspace's number is connected, which number, and the connect flow's
// creation state (number registered, webhook subscription verified, the
// template catalog per-entry) — plus disconnect, and the WhatsApp Agent
// designation (ticket #462). Gated on the `whatsapp_integration` workspace
// flag (default OFF).

interface WhatsAppConnectionCardProps {
  owner: WorkspaceType;
}

const OUTCOME_LABEL: Record<WhatsAppCatalogEntryStateType["outcome"], string> =
  {
    created: "created",
    existed: "already present",
    failed: "failed",
  };

export function WhatsAppConnectionCard({ owner }: WhatsAppConnectionCardProps) {
  const { hasFeature } = useFeatureFlags();
  const regionContext = useRegionContext();
  const sendNotification = useSendNotification();
  const { connection, mutateWhatsAppConnection } = useWhatsAppConnection({
    workspaceId: owner.sId,
  });
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  if (!hasFeature("whatsapp_integration")) {
    return null;
  }

  const connect = async () => {
    setIsConnecting(true);
    try {
      const cRes = await setupOAuthConnection({
        owner,
        provider: "whatsapp",
        useCase: "platform_actions",
        extraConfig: {},
        regionInfo: regionContext.regionInfo,
      });
      if (cRes.isErr()) {
        sendNotification({
          type: "error",
          title: "Failed to connect WhatsApp",
          description: cRes.error.message,
        });
      } else {
        void mutateWhatsAppConnection();
        sendNotification({
          type: "success",
          title: "WhatsApp connected",
        });
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const disconnect = async () => {
    setIsDisconnecting(true);
    try {
      const dRes = await disconnectWhatsAppConnection({
        workspaceId: owner.sId,
      });
      if (dRes.isErr()) {
        sendNotification({
          type: "error",
          title: "Failed to disconnect WhatsApp",
          description: dRes.error.message,
        });
      } else {
        void mutateWhatsAppConnection();
        sendNotification({
          type: "success",
          title: "WhatsApp disconnected",
        });
      }
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <ContextItem
      title="WhatsApp"
      visual={<MetaLogo className="h-6 w-6" />}
      action={
        connection ? (
          <Button
            label={isDisconnecting ? "Disconnecting…" : "Disconnect"}
            disabled={isDisconnecting}
            onClick={() => void disconnect()}
          />
        ) : (
          <Button
            label={isConnecting ? "Connecting…" : "Connect WhatsApp"}
            disabled={isConnecting}
            variant="primary"
            onClick={() => void connect()}
          />
        )
      }
    >
      <ContextItem.Description>
        {connection ? (
          <div className="flex flex-col gap-1 pt-1 text-sm text-element-600">
            <span>
              Connected
              {connection.displayPhoneNumber
                ? ` as ${connection.displayPhoneNumber}`
                : ""}
              {connection.verifiedName ? ` (${connection.verifiedName})` : ""}.
              Number registered: yes · Webhook subscription verified: yes ·
              WhatsApp Account: {connection.wabaId}
            </span>
            <span>
              Template catalog ({connection.catalogState.length}):{" "}
              {connection.catalogState
                .map(
                  (entry) =>
                    `${entry.name}/${entry.language} — ${OUTCOME_LABEL[entry.outcome]}`
                )
                .join(" · ")}
            </span>
            {connection.monthlyCap ? (
              <span>
                This month: {connection.monthlyCap.usedThisMonth} of{" "}
                {connection.monthlyCap.limit} messages.{" "}
                {WHATSAPP_BILLING_POINTER_TEXT}
              </span>
            ) : null}
            <span className="flex items-center gap-2">
              <span>
                WhatsApp Agent (answers teammates' chats):{" "}
                {connection.whatsappAgent
                  ? connection.whatsappAgent.agentName
                  : "not set — the workspace default agent answers"}
              </span>
              <WhatsAppAgentPicker
                workspaceId={owner.sId}
                onDesignated={(body) => {
                  // The route returns the refreshed connection: put it
                  // straight into the cache the card renders from.
                  void mutateWhatsAppConnection({
                    connection: body.connection,
                  });
                }}
              />
            </span>
          </div>
        ) : (
          <span className="text-sm text-element-600">
            Connect the workspace's own WhatsApp number via Embedded Signup.
            Messages come from a number your team recognizes; messaging costs
            stay on your Meta account.
          </span>
        )}
      </ContextItem.Description>
    </ContextItem>
  );
}

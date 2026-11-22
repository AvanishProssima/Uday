import { useSendNotification } from "@app/hooks/useNotification";
import { useFeatureFlags } from "@app/lib/auth/AuthContext";
import {
  setMyWhatsAppToggle,
  useMyWhatsAppBinding,
} from "@app/lib/swr/whatsapp";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { LightWorkspaceType } from "@app/types/user";
import { ContentMessage, SettingsList, SliderToggle } from "@uday-tt/sparkle";
import { useState } from "react";

// The per-user WhatsApp toggle in notification preferences (ticket #460,
// user story 8) — and the Consent control (CONTEXT.md "Consent": revoked by
// the STOP keyword or the per-user toggle). ON = consent granted with the
// checkbox source (the preferred form); OFF = mute (consent revoked). A
// STOP-ed binding cannot be re-enabled here (the refusal message says why).
// Renders only when the workspace has the WhatsApp flag and the user has a
// Phone Binding (the admin enters the numbers).

interface WhatsAppNotificationToggleProps {
  owner: LightWorkspaceType;
}

export function WhatsAppNotificationToggle({
  owner,
}: WhatsAppNotificationToggleProps) {
  const { hasFeature } = useFeatureFlags();
  const sendNotification = useSendNotification();
  const { binding, mutateMyWhatsAppBinding } = useMyWhatsAppBinding({
    workspaceId: owner.sId,
  });
  const [isSaving, setIsSaving] = useState(false);

  if (!hasFeature("whatsapp_integration") || !binding) {
    return null;
  }

  const enabled = binding.whatsappEnabled;

  const onToggle = async () => {
    setIsSaving(true);
    try {
      const result = await setMyWhatsAppToggle({
        workspaceId: owner.sId,
        enabled: !enabled,
      });
      if (result.isErr()) {
        sendNotification({
          type: "error",
          title: "Could not update your WhatsApp preference",
          description: result.error.message,
        });
        return;
      }
      await mutateMyWhatsAppBinding();
    } catch (error) {
      sendNotification({
        type: "error",
        title: "Could not update your WhatsApp preference",
        description: normalizeError(error).message,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <SettingsList>
        <SettingsList.Row
          title="WhatsApp"
          description={
            binding.stoppedAt
              ? "You sent STOP to this workspace's number — no messages can be sent to it."
              : "Get task pings and reminders on WhatsApp"
          }
          action={
            <SliderToggle
              selected={enabled}
              disabled={isSaving || Boolean(binding.stoppedAt)}
              onClick={() => void onToggle()}
            />
          }
        />
      </SettingsList>
      {binding.consentState !== "granted" && !binding.stoppedAt ? (
        <ContentMessage variant="info">
          WhatsApp is currently off for your account. Turning it on is your
          consent to be messaged by this workspace on WhatsApp.
        </ContentMessage>
      ) : null}
    </div>
  );
}

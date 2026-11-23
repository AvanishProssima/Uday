import {
  buildTools,
  type ToolDefinition,
  type ToolHandlers,
} from "@app/lib/actions/mcp_internal_actions/tool_definition";
import type { ToolContext } from "@app/lib/actions/types";
import {
  SEND_DOCUMENT_REQUEST_TOOL_NAME,
  SEND_REMINDER_TOOL_NAME,
  WHATSAPP_TOOLS_METADATA,
} from "@app/lib/api/actions/servers/whatsapp/metadata";
import type { Authenticator } from "@app/lib/auth";
import { UserResource } from "@app/lib/resources/user_resource";
import {
  scheduleWhatsAppReminder,
  sendWhatsAppDocumentRequest,
} from "@app/lib/whatsapp/agent_tool";
import { resolveSendableBindingForUser } from "@app/lib/whatsapp/send_service";
import {
  describeSendOutcome,
  okText,
  whatsappTargetingGuidance,
} from "@app/lib/whatsapp/tool_text";
import type { Result } from "@app/types/shared/result";

/**
 * The WhatsApp tool handlers (ticket #461, scope (a) — the gmail/pod_tasks
 * mold). Thin on purpose: the logic lives in front/lib/whatsapp/agent_tool.ts
 * (schedule + immediate send) and every send executes on the workspace's
 * WhatsApp Connection through WA-1's boundary. Refusals surface as honest
 * TEXT the agent can relay — a skipped/failed send is never silent.
 */

/** Resolve the tool's userId (user sId) to a model id, with honest refusals. */
async function resolveToolUser(
  auth: Authenticator,
  userId: string
): Promise<{ userModelId: number } | { error: ReturnType<typeof okText> }> {
  const workspace = auth.getNonNullableWorkspace();
  const users = await UserResource.fetchByIds([userId]);
  const user = users[0];
  if (!user) {
    return {
      error: okText(
        `No user found for "${userId}". Pass the teammate's user sId (a workspace member with a WhatsApp Phone Binding).`
      ),
    };
  }
  const targeting = await resolveSendableBindingForUser(workspace.id, user.id);
  if (targeting.isErr()) {
    return {
      error: okText(
        `This teammate cannot be messaged on WhatsApp: ${whatsappTargetingGuidance(targeting.error.skipReason)}`
      ),
    };
  }
  return { userModelId: user.id };
}

export function createWhatsAppTools(
  auth: Authenticator,
  toolContext?: ToolContext
): ToolDefinition[] {
  const handlers: ToolHandlers<typeof WHATSAPP_TOOLS_METADATA> = {
    [SEND_REMINDER_TOOL_NAME]: async ({ userId, message, when }) => {
      const resolved = await resolveToolUser(auth, userId);
      if ("error" in resolved) {
        return resolved.error;
      }
      const requesterName = auth.user()?.fullName() ?? "A teammate via Uday";

      const result: Result<
        | {
            scheduled: true;
            dedupeKey: string;
            fireAtISO: string;
            releaseAtISO: string;
            quietHoursShifted: boolean;
          }
        | { scheduled: false; skipped: string },
        { code: string; message: string }
      > = await scheduleWhatsAppReminder({
        auth,
        userIdModelId: resolved.userModelId,
        message,
        when,
        requesterName,
      });
      if (result.isErr()) {
        return okText(
          `The reminder was NOT scheduled: ${result.error.message}`
        );
      }
      if (!result.value.scheduled) {
        return okText(
          `The reminder was not scheduled again: ${result.value.skipped}`
        );
      }
      const v = result.value;
      const shiftNote = v.quietHoursShifted
        ? " Quiet hours (21:00-08:00 Asia/Kolkata) hold it until 08:00."
        : "";
      return okText(
        `Reminder scheduled. It will be delivered around ${v.releaseAtISO} (requested: ${v.fireAtISO}).${shiftNote}\nIf the teammate revokes consent, mutes WhatsApp or sends STOP before delivery, the reminder is skipped and recorded.`
      );
    },

    [SEND_DOCUMENT_REQUEST_TOOL_NAME]: async ({
      userId,
      document,
      context,
      deadline,
    }) => {
      const resolved = await resolveToolUser(auth, userId);
      if ("error" in resolved) {
        return resolved.error;
      }

      const result = await sendWhatsAppDocumentRequest({
        auth,
        userIdModelId: resolved.userModelId,
        document,
        context,
        deadline,
      });
      if (result.isErr()) {
        return okText(
          `The document request was NOT sent: ${result.error.message}`
        );
      }
      return okText(describeSendOutcome(result.value, "Document request"));
    },
  };

  return buildTools(WHATSAPP_TOOLS_METADATA, handlers);
}

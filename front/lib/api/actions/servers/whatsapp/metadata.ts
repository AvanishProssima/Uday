import type { ServerMetadata } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { z } from "zod";

/**
 * The agent-facing WhatsApp tool server (ticket #461, scope (a); decision
 * #428: "agents via a WhatsApp tool — the gmail-server mold, executing on
 * the workspace connection"). Sends ride the workspace's WhatsApp
 * Connection (the platform_actions OAuth connection WA-3 stores) through
 * WA-1's send boundary — consent/STOP and the monthly cap are enforced
 * there, and refusals surface to the agent as honest, actionable text.
 *
 * The descriptions TEACH the model the contract: who is reachable (a
 * teammate with a consented, not-muted, non-STOP-ed Phone Binding), what a
 * send costs (the workspace's monthly cap; Meta bills the workspace's own
 * account), and that reminders are SCHEDULED (delivered at the requested
 * time in Asia/Kolkata, held past quiet hours to 08:00).
 */

export const WHATSAPP_SERVER_NAME = "whatsapp" as const;
export const SEND_REMINDER_TOOL_NAME = "send_reminder" as const;
export const SEND_DOCUMENT_REQUEST_TOOL_NAME = "send_document_request" as const;

const REACHABILITY_CONTRACT =
  "Reachable means: the person is a member of this workspace, has a WhatsApp Phone Binding (admin-entered), has consented (or an admin attested), has not muted WhatsApp, and has not sent STOP. Unreachable people are refused with the reason.";

const COST_CONTRACT =
  "Every message counts against the workspace's monthly WhatsApp send cap; messaging is billed by Meta on the workspace's own WhatsApp account. When the cap is exhausted the tool refuses and says so.";

export const WHATSAPP_TOOLS_METADATA = [
  {
    name: SEND_REMINDER_TOOL_NAME,
    description:
      "Schedule a one-off WhatsApp reminder to a teammate, delivered at a specific future time in the workspace's timezone (Asia/Kolkata). " +
      "Use this when a user asks to remind someone on WhatsApp (e.g. 'remind Ravi at 5 PM to send the GST certificate'). " +
      "The reminder arrives as a WhatsApp message from the workspace's WhatsApp number, naming you (the requester) and carrying your reminder text. " +
      `Delivery rules: ${REACHABILITY_CONTRACT} Messages scheduled inside quiet hours (21:00-08:00 Asia/Kolkata) are held and delivered at 08:00. ` +
      `Timing is scheduled: the message goes out at the requested time (within a minute or two). ${COST_CONTRACT}`,
    schema: {
      userId: z
        .string()
        .describe(
          "The sId of the teammate to remind (a workspace member with a WhatsApp Phone Binding)."
        ),
      message: z
        .string()
        .min(3)
        .max(400)
        .describe(
          "The reminder text, e.g. 'send the GST certificate to Priya by 5 PM'. Keep it specific and actionable."
        ),
      when: z
        .string()
        .describe(
          "When to deliver the reminder: ISO 8601 date or datetime, e.g. 2026-11-24T17:00:00 or 2026-11-24. Must be in the future. A time without an offset is read as Asia/Kolkata; a date alone delivers at 08:00 that morning."
        ),
    },
    stake: "medium",
    displayLabels: {
      running: "Scheduling WhatsApp reminder",
      done: "Schedule WhatsApp reminder",
    },
    toolCostCategory: "basic",
    freeUsage: true,
  },
  {
    name: SEND_DOCUMENT_REQUEST_TOOL_NAME,
    description:
      "Send a WhatsApp document-collection request to a teammate NOW, from the workspace's WhatsApp number: what document, for what, by when. " +
      "Use this to chase a document over WhatsApp as part of your work (e.g. collecting a GST certificate for a tender). " +
      `Delivery rules: ${REACHABILITY_CONTRACT} This message is sent immediately; quiet hours do not hold it. ` +
      `The recipient can reply on WhatsApp with the document. ${COST_CONTRACT}`,
    schema: {
      userId: z
        .string()
        .describe(
          "The sId of the teammate to ask (a workspace member with a WhatsApp Phone Binding)."
        ),
      document: z
        .string()
        .min(3)
        .max(200)
        .describe("The document to collect, e.g. 'the GST certificate'."),
      context: z
        .string()
        .min(3)
        .max(200)
        .describe(
          "What the document is needed for, e.g. 'tender IREPS/2026/041'."
        ),
      deadline: z
        .string()
        .describe(
          "By when the document is needed: ISO 8601 date or datetime, e.g. 2026-11-24 or 2026-11-24T17:00:00. A time without an offset is read as Asia/Kolkata."
        ),
    },
    stake: "medium",
    displayLabels: {
      running: "Sending WhatsApp document request",
      done: "Send WhatsApp document request",
    },
    toolCostCategory: "basic",
    freeUsage: true,
  },
] as const;

export const WHATSAPP_SERVER = {
  serverInfo: {
    name: WHATSAPP_SERVER_NAME,
    version: "1.0.0",
    description:
      "Send WhatsApp messages from the workspace's own WhatsApp number: one-off reminders and document-collection requests to teammates.",
    icon: "ActionChatBubbleBottomCenterTextIcon",
    authorization: null,
    documentationUrl: null,
  },
  tools: WHATSAPP_TOOLS_METADATA,
} as const satisfies ServerMetadata;

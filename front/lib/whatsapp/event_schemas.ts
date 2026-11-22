import type { WhatsAppNormalizedEventType } from "@app/types/whatsapp";
import { z } from "zod";

/**
 * The ingest contract for WA-2's normalized events as they cross from the
 * connectors forwarder into front (POST /api/whatsapp/events, ticket #460).
 * The canonical shapes live in the connectors webhook module
 * (connectors/src/api/webhooks/whatsapp_bot/events.ts) — front cannot import
 * that package, so this schema RE-STATES the contract and is the source of
 * truth for what front accepts. Validate before applying: the event
 * processor only ever sees parsed, typed events.
 */

const whatsappMediaRefSchema = z.object({
  id: z.string(),
  mimeType: z.string().optional(),
  sha256: z.string().optional(),
  caption: z.string().optional(),
});

const whatsappStatusPricingSchema = z.object({
  billable: z.boolean().optional(),
  pricingModel: z.string().optional(),
  category: z.string().optional(),
});

const whatsappInboundMessageEventSchema = z.object({
  kind: z.literal("message"),
  eventId: z.string().min(1),
  phoneNumberId: z.string().min(1),
  wamid: z.string().min(1),
  /** Sender's phone, no leading "+". */
  waId: z.string().regex(/^\d+$/),
  fromUserId: z.string().optional(),
  type: z.string().min(1),
  /** Epoch-seconds string as Meta reports it. */
  timestamp: z.string().nullable(),
  profileName: z.string().optional(),
  text: z.string().optional(),
  media: whatsappMediaRefSchema.optional(),
});

const whatsappInboundStatusEventSchema = z.object({
  kind: z.literal("status"),
  eventId: z.string().min(1),
  phoneNumberId: z.string().min(1),
  /** The wamid of OUR outbound message this receipt is about. */
  wamid: z.string().min(1),
  /** Recipient's phone (statuses[].recipient_id), no leading "+". */
  waId: z.string().regex(/^\d+$/),
  recipientUserId: z.string().optional(),
  status: z.string().min(1),
  timestamp: z.string().nullable(),
  pricing: whatsappStatusPricingSchema.optional(),
  errorCode: z.number().optional(),
  errorTitle: z.string().optional(),
});

export const whatsappNormalizedEventSchema = z.discriminatedUnion("kind", [
  whatsappInboundMessageEventSchema,
  whatsappInboundStatusEventSchema,
]);

/** One forwarder POST body: a bounded batch of events. */
export const whatsappEventsBatchSchema = z.object({
  events: z.array(whatsappNormalizedEventSchema).min(1).max(100),
});

export type WhatsAppEventsBatchType = z.infer<typeof whatsappEventsBatchSchema>;

export function parseWhatsAppEventsBatch(
  payload: unknown
): WhatsAppNormalizedEventType[] | null {
  const parsed = whatsappEventsBatchSchema.safeParse(payload);
  return parsed.success ? parsed.data.events : null;
}

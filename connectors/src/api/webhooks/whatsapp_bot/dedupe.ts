import { redisClient } from "@connectors/types/shared/redis_client";

/**
 * Event-id dedupe for WhatsApp webhooks: Meta retries undelivered webhooks
 * for up to 7 days with decreasing frequency (research.md §6.3), so every
 * event must be processed exactly once downstream. The seen-set must
 * therefore outlive the retry window: 8 days of TTL covers it with margin.
 */
const DEDUPE_TTL_SECONDS = 8 * 24 * 60 * 60;

const DEDUPE_KEY_PREFIX = "whatsapp_webhook_dedupe";

export interface WhatsAppEventDedupeStore {
  /**
   * Records a sighting of `eventId`.
   * @returns true when this is the first sighting (process the event),
   *          false when it was already seen (a retry — skip it).
   */
  markSeen(eventId: string): Promise<boolean>;
}

export function makeRedisWhatsAppEventDedupeStore(): WhatsAppEventDedupeStore {
  return {
    async markSeen(eventId: string): Promise<boolean> {
      const redis = await redisClient({ origin: "whatsapp_webhook" });
      // SET key 1 NX EX <ttl>: atomic first-sighting claim.
      const result = await redis.set(`${DEDUPE_KEY_PREFIX}:${eventId}`, "1", {
        NX: true,
        EX: DEDUPE_TTL_SECONDS,
      });
      return result === "OK";
    },
  };
}

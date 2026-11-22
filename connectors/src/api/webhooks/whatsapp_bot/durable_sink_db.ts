import type { WhatsAppEventDurableStore } from "@connectors/api/webhooks/whatsapp_bot/durable_sink";
import {
  FORWARDED_RETENTION_DAYS,
  WHATSAPP_CLAIM_STALE_MS,
  WHATSAPP_FORWARD_MAX_ATTEMPTS,
} from "@connectors/api/webhooks/whatsapp_bot/durable_sink";
import type { WhatsAppNormalizedEvent } from "@connectors/api/webhooks/whatsapp_bot/events";
import { WhatsAppBotEventModel } from "@connectors/lib/models/whatsapp_bot";
import { connectorsSequelize } from "@connectors/resources/storage";
import { Op } from "sequelize";

/**
 * The Sequelize-backed WhatsAppEventDurableStore (ticket #460): the
 * whatsapp_bot_events table adapter. Kept in its OWN module so the webhook
 * handler (whose suite runs in the DB-free lane) never pulls the model —
 * which requires CONNECTORS_DATABASE_URI at module load — into its import
 * graph.
 */
export function makeDbWhatsAppEventDurableStore(): WhatsAppEventDurableStore {
  return {
    async record(event) {
      await WhatsAppBotEventModel.create({
        eventId: event.eventId,
        kind: event.kind,
        payload: event as unknown as Record<string, unknown>,
      });
    },
    async claimPending(limit) {
      // Race-safe claim on postgres (UPDATE has no LIMIT there): lock the
      // oldest pending rows FOR UPDATE SKIP LOCKED inside one transaction,
      // then flip the claim marker — concurrent drains see disjoint rows.
      // Claims older than WHATSAPP_CLAIM_STALE_MS are RECLAIMED: a process
      // crash between the claim and the post-forward bookkeeping must not
      // strand rows behind a dead claim forever (live drains finish in
      // seconds, so a healthy claim is never stolen).
      const staleClaimCutoff = new Date(Date.now() - WHATSAPP_CLAIM_STALE_MS);
      return connectorsSequelize.transaction(async (transaction) => {
        const rows = await WhatsAppBotEventModel.findAll({
          where: {
            forwardedAt: null,
            forwardAttempts: { [Op.lt]: WHATSAPP_FORWARD_MAX_ATTEMPTS },
            [Op.or]: [
              { claimedAt: null },
              { claimedAt: { [Op.lt]: staleClaimCutoff } },
            ],
          },
          order: [["id", "ASC"]],
          limit,
          transaction,
          lock: transaction.LOCK.UPDATE,
          skipLocked: true,
        });
        if (rows.length === 0) {
          return [];
        }
        await WhatsAppBotEventModel.update(
          { claimedAt: new Date() },
          {
            where: { id: { [Op.in]: rows.map((row) => row.id) } },
            transaction,
          }
        );
        return rows.map((row) => ({
          id: row.id,
          event: row.payload as unknown as WhatsAppNormalizedEvent,
        }));
      });
    },
    async markForwarded(ids) {
      await WhatsAppBotEventModel.update(
        { forwardedAt: new Date(), lastForwardError: null },
        { where: { id: { [Op.in]: ids } } }
      );
    },
    async recordForwardError(ids, error, { countAttempt } = {}) {
      await WhatsAppBotEventModel.update(
        {
          // Release the claim — the next drain retries.
          claimedAt: null,
          lastForwardError: error.slice(0, 512),
        },
        { where: { id: { [Op.in]: ids } } }
      );
      if (countAttempt) {
        // Only front-rejections (4xx) burn an attempt: infra failures
        // (network/5xx) must never push rows past the attempts cap — a
        // front outage must not permanently skip events (STOPs included).
        await WhatsAppBotEventModel.increment("forwardAttempts", {
          where: { id: { [Op.in]: ids } },
        });
      }
    },
    async sweepForwarded(olderThanDays = FORWARDED_RETENTION_DAYS) {
      return WhatsAppBotEventModel.destroy({
        where: {
          forwardedAt: { [Op.not]: null },
          lastForwardError: null,
          updatedAt: {
            [Op.lt]: new Date(Date.now() - olderThanDays * 86_400_000),
          },
        },
      });
    },
  };
}

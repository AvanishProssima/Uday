import { connectorsSequelize } from "@connectors/resources/storage";
import { DataTypes } from "@connectors/resources/storage/data_types";
import { BaseModel } from "@connectors/resources/storage/wrappers/base";
import type { CreationOptional } from "sequelize";
import { Op } from "sequelize";

/**
 * Durable capture of the normalized WhatsApp webhook events (ticket #460).
 * The Meta webhook handler must answer fast (200); the ONLY work it does
 * per event is one local INSERT into this table (the same cost class as
 * the Redis dedupe SET) — everything slower (forwarding to front for
 * consent revocation + Verified Number verification) happens OFF the
 * request path, from this table.
 *
 * Rows are claimed (forwardedAt set) by the post-response drain and POSTed
 * to front's /api/whatsapp/events; front applies them idempotently, so an
 * at-least-once forward is safe. Forwarded rows are retained for 8 days
 * (Meta retries webhooks up to 7 days — the forensics window) then swept.
 */
export class WhatsAppBotEventModel extends BaseModel<WhatsAppBotEventModel> {
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** The normalized event's dedupe key (wamid for messages, wamid:status:ts for statuses). */
  declare eventId: string;
  /** "message" | "status" — the normalized event kind. */
  declare kind: string;
  /** The normalized event, verbatim (the JSON front parses + applies). */
  declare payload: CreationOptional<Record<string, unknown>>;
  /** Claim marker for an in-flight drain (cleared on forward failure). */
  declare claimedAt: CreationOptional<Date | null>;
  /** Set when the event was forwarded to front (consumed). */
  declare forwardedAt: CreationOptional<Date | null>;
  declare forwardAttempts: CreationOptional<number>;
  declare lastForwardError: CreationOptional<string | null>;
}

WhatsAppBotEventModel.init(
  {
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    eventId: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },
    kind: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    payload: {
      type: DataTypes.JSONB,
      allowNull: false,
    },
    claimedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    forwardedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    forwardAttempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    lastForwardError: {
      type: DataTypes.STRING(512),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize: connectorsSequelize,
    modelName: "whatsapp_bot_events",
    indexes: [
      // The drain's claim query: pending rows oldest-first.
      {
        fields: ["id"],
        where: { forwardedAt: { [Op.is]: null }, claimedAt: { [Op.is]: null } },
        name: "whatsapp_bot_events_pending_idx",
      },
    ],
  }
);

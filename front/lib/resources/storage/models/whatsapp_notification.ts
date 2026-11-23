import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { WorkspaceAwareModel } from "@app/lib/resources/storage/wrappers/workspace_models";
import type {
  WhatsAppNotificationKindType,
  WhatsAppNotificationStatusType,
} from "@app/types/whatsapp";
import type { CreationOptional } from "sequelize";

/**
 * The WhatsApp notification queue (ticket #461) — the Reminder record and
 * the hold-and-release mechanism in one table. Every NON-immediate send is
 * a row here:
 *
 * - explicit one-off reminders (the agent tool's send_reminder — CONTEXT.md
 *   "Reminder": free-form payload, fire-at);
 * - due-date sweep reminders (24h-before / at-due, per assignee);
 * - the daily due-soon digest.
 *
 * Lifecycle: `queued` (releaseAt in the future) -> `sending` (claimed by the
 * release path — the atomic claim makes the per-reminder workflow and the
 * sweep backstop mutually safe) -> `sent` (with sentWamid) | `failed`
 * (bounded attempts) | `skipped` (targeting refused at release time —
 * consent revoked, STOP-ed, cap exhausted...; the reason is recorded, never
 * silent). `releaseAt` is stored ALREADY quiet-shifted (scope (d)):
 * scheduling computes max(fireAt, nextQuietHoursEnd(fireAt)).
 *
 * `dedupeKey` is workspace-unique (time-scoped: e.g. digest-<user>-<IST day>,
 * task-24h-<taskId>-<dueAtISO>) so a re-scan never double-schedules; the
 * enqueue path returns the existing row on conflict.
 */
export class WhatsAppNotificationModel extends WorkspaceAwareModel<WhatsAppNotificationModel> {
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** reminder | due_sweep_24h | due_sweep_at_due | due_digest */
  declare kind: WhatsAppNotificationKindType;
  declare dedupeKey: string;
  /** queued | sending | sent | failed | skipped */
  declare status: CreationOptional<WhatsAppNotificationStatusType>;
  /** The quiet-shifted instant the message should go out. */
  declare releaseAt: Date;
  /** The send payload (userId, template params, language, ...). */
  declare payload: Record<string, unknown>;
  declare sentWamid: CreationOptional<string | null>;
  declare attempts: CreationOptional<number>;
  declare lastError: CreationOptional<string | null>;
  /** Why a row was skipped (surfaced in the sweep result — never silent). */
  declare skipReason: CreationOptional<string | null>;
}

WhatsAppNotificationModel.init(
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
    kind: {
      type: DataTypes.STRING(32),
      allowNull: false,
    },
    dedupeKey: {
      type: DataTypes.STRING(191),
      allowNull: false,
    },
    status: {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: "queued",
    },
    releaseAt: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    payload: {
      type: DataTypes.JSONB,
      allowNull: false,
    },
    sentWamid: {
      type: DataTypes.STRING(128),
      allowNull: true,
      defaultValue: null,
    },
    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    lastError: {
      type: DataTypes.STRING(512),
      allowNull: true,
      defaultValue: null,
    },
    skipReason: {
      type: DataTypes.STRING(191),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    modelName: "whatsapp_notification",
    sequelize: frontSequelize,
    indexes: [
      {
        // One scheduled notification per dedupe key per workspace (BACK13:
        // the FK is this index) — the fire-once guarantee.
        unique: true,
        fields: ["workspaceId", "dedupeKey"],
        name: "whatsapp_notifications_workspace_dedupe_key_idx",
      },
      {
        // The release scan: due, unclaimed rows.
        fields: ["status", "releaseAt"],
        name: "whatsapp_notifications_status_release_idx",
      },
    ],
  }
);

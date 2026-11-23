import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { WorkspaceAwareModel } from "@app/lib/resources/storage/wrappers/workspace_models";
import type { WhatsAppSendKindType } from "@app/types/whatsapp";
import type { CreationOptional, ForeignKey } from "sequelize";

/**
 * The WhatsApp send ledger (ticket #461, scope (e) — decision #430): ONE row
 * per send ACCEPTED by Meta (the WA-1 boundary's `recordAcceptedSend`), so
 * the per-workspace monthly cap counts real traffic and every send carries
 * its delivery truth.
 *
 * - The cap gate counts rows with `createdAt` inside the current IST month
 *   (whatsapp_time.istMonthStart) — the overshoot is bounded by in-flight
 *   sends, exactly as WA-1's boundary comment documents.
 * - `dedupeKey` (nullable) makes sweep/digest/assignment sends fire ONCE:
 *   a workspace-unique partial index rejects a second row with the same key,
 *   and callers treat the rejection as "already sent".
 * - Delivery correlation (probe amendment 6): the delivery receipt's pricing
 *   {billable, pricingModel, category} arrives on the status webhook and is
 *   written onto this row by the event processor — `status` moves
 *   accepted -> sent/delivered/read/failed with `statusErrorCode`.
 *
 * `recipientPhone` is stored bare (the stored + comparison form) so
 * attribution survives binding deletion; `bindingId` is SET NULL on delete.
 */
export class WhatsAppSendLedgerModel extends WorkspaceAwareModel<WhatsAppSendLedgerModel> {
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** Meta's message id from the accepted send (the delivery-receipt key). */
  declare wamid: string;
  /**
   * Send origin: a queued notification's kind (reminder | due_sweep_24h |
   * due_sweep_at_due | due_digest) | task_assignment |
   * agent_tool_document_request.
   */
  declare kind: WhatsAppSendKindType;
  /** Catalog template name sent (null would mean free-form — unused in Phase 1). */
  declare templateName: CreationOptional<string | null>;
  declare language: CreationOptional<string | null>;
  declare bindingId: CreationOptional<ForeignKey<number> | null>;
  /** Bare digits, no "+" — the stored form (attribution survives deletes). */
  declare recipientPhone: string;
  /** Workspace-unique dedupe key for automated sends (null for explicit sends). */
  declare dedupeKey: CreationOptional<string | null>;
  /**
   * accepted -> sent -> delivered -> read | failed. Meta's vocabulary,
   * written as Meta sends it — kept open like the status event's.
   */
  declare status: CreationOptional<string>;
  declare statusErrorCode: CreationOptional<number | null>;
  /** Delivery-receipt pricing (probe amendment 6) — null until the receipt. */
  declare pricingBillable: CreationOptional<boolean | null>;
  declare pricingModel: CreationOptional<string | null>;
  declare pricingCategory: CreationOptional<string | null>;
}

WhatsAppSendLedgerModel.init(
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
    wamid: {
      type: DataTypes.STRING(128),
      allowNull: false,
    },
    kind: {
      type: DataTypes.STRING(32),
      allowNull: false,
    },
    templateName: {
      type: DataTypes.STRING(64),
      allowNull: true,
      defaultValue: null,
    },
    language: {
      type: DataTypes.STRING(16),
      allowNull: true,
      defaultValue: null,
    },
    bindingId: {
      type: DataTypes.BIGINT,
      allowNull: true,
      defaultValue: null,
    },
    recipientPhone: {
      type: DataTypes.STRING(15),
      allowNull: false,
    },
    dedupeKey: {
      type: DataTypes.STRING(191),
      allowNull: true,
      defaultValue: null,
    },
    status: {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: "accepted",
    },
    statusErrorCode: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    pricingBillable: {
      type: DataTypes.BOOLEAN,
      allowNull: true,
      defaultValue: null,
    },
    pricingModel: {
      type: DataTypes.STRING(32),
      allowNull: true,
      defaultValue: null,
    },
    pricingCategory: {
      type: DataTypes.STRING(32),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    modelName: "whatsapp_send_ledger",
    sequelize: frontSequelize,
    indexes: [
      {
        // The monthly cap counter + the admin surface's "this month" read.
        fields: ["workspaceId", "createdAt"],
        name: "whatsapp_send_ledger_workspace_created_idx",
      },
      {
        // Fire-once for automated sends (sweep/digest/assignment): a second
        // row with the same (workspace, dedupeKey) is rejected — callers
        // treat the unique violation as "already sent".
        unique: true,
        fields: ["workspaceId", "dedupeKey"],
        name: "whatsapp_send_ledger_workspace_dedupe_key_idx",
      },
      {
        // Delivery-receipt correlation (status webhook -> ledger row).
        fields: ["wamid"],
        name: "whatsapp_send_ledger_wamid_idx",
      },
      {
        // The bindingId foreign key (BACK13): a binding delete (SET NULL)
        // must not scan the ledger.
        fields: ["bindingId"],
        name: "whatsapp_send_ledger_binding_idx",
      },
    ],
  }
);

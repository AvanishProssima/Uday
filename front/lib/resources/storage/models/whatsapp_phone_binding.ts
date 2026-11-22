import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { UserModel } from "@app/lib/resources/storage/models/user";
import { WorkspaceAwareModel } from "@app/lib/resources/storage/wrappers/workspace_models";
import type {
  WhatsAppConsentSourceType,
  WhatsAppConsentStateType,
} from "@app/types/whatsapp";
import type { CreationOptional, ForeignKey } from "sequelize";
import { Op } from "sequelize";

/**
 * The Phone Binding (CONTEXT.md): a teammate's phone number tied to their
 * user, within one workspace (ticket #460, decision #427). The workspace
 * admin enters the numbers, E.164-normalized to the bare stored form (WA-1
 * phone.ts — no "+").
 *
 * State carried on this row:
 * - Consent (`consentState` + `consentSource` + `consentUpdatedAt`): granted
 *   by the teammate's own checkbox (preferred) or an admin attestation;
 *   revoked by STOP or the per-user toggle.
 * - `whatsappEnabled`: the per-user WhatsApp toggle (mute). STOP syncs it
 *   off.
 * - `verifiedAt`: set when the first outbound message to the number was
 *   DELIVERED (a Verified Number) — delivery truth rides the status webhook,
 *   never the send acceptance.
 * - `stoppedAt`: set by an inbound STOP — the STOP list membership the send
 *   boundary refuses.
 * - `lastDeliveryError*`: the failed-delivery flag surfaced in-product
 *   (131026 not-on-WhatsApp, 131047 window-expired...).
 */
export class WhatsAppPhoneBindingModel extends WorkspaceAwareModel<WhatsAppPhoneBindingModel> {
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  declare userId: ForeignKey<number>;
  /** Bare digits, no "+" — the stored + comparison form. */
  declare phone: string;
  declare consentState: CreationOptional<WhatsAppConsentStateType>;
  declare consentSource: CreationOptional<WhatsAppConsentSourceType | null>;
  declare consentUpdatedAt: CreationOptional<Date | null>;
  declare whatsappEnabled: CreationOptional<boolean>;
  declare verifiedAt: CreationOptional<Date | null>;
  declare stoppedAt: CreationOptional<Date | null>;
  declare lastDeliveryErrorCode: CreationOptional<number | null>;
  declare lastDeliveryErrorMessage: CreationOptional<string | null>;
  declare lastDeliveryErrorAt: CreationOptional<Date | null>;
  declare waBsuid: CreationOptional<string | null>;
  /** Set when the admin removes the binding (soft delete keeps the trail). */
  declare deletedAt: CreationOptional<Date | null>;
}

WhatsAppPhoneBindingModel.init(
  {
    userId: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: UserModel.tableName,
        key: "id",
      },
    },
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
    phone: {
      type: DataTypes.STRING(15), // E.164 ceiling: 15 significant digits
      allowNull: false,
    },
    consentState: {
      type: DataTypes.STRING(16),
      allowNull: false,
      defaultValue: "pending",
    },
    consentSource: {
      type: DataTypes.STRING(32),
      allowNull: true,
      defaultValue: null,
    },
    consentUpdatedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    whatsappEnabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    verifiedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    stoppedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    lastDeliveryErrorCode: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    lastDeliveryErrorMessage: {
      // Meta error titles are short; STRING(512) bounds the column (the
      // storage layer removes DataTypes.TEXT on purpose).
      type: DataTypes.STRING(512),
      allowNull: true,
      defaultValue: null,
    },
    lastDeliveryErrorAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    waBsuid: {
      type: DataTypes.STRING(64),
      allowNull: true,
      defaultValue: null,
    },
    deletedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    modelName: "whatsapp_phone_binding",
    sequelize: frontSequelize,
    indexes: [
      {
        // A number binds at most once per workspace (BACK13: the FK is this
        // index) — the duplicates-rejected rule.
        unique: true,
        fields: ["workspaceId", "phone"],
        where: { deletedAt: { [Op.is]: null } },
        name: "whatsapp_phone_bindings_workspace_phone_live_idx",
      },
      {
        // One binding per user per workspace (BACK13).
        unique: true,
        fields: ["workspaceId", "userId"],
        where: { deletedAt: { [Op.is]: null } },
        name: "whatsapp_phone_bindings_workspace_user_live_idx",
      },
      {
        // Inbound-event binding lookup (waId -> binding).
        fields: ["phone"],
        name: "whatsapp_phone_bindings_phone_idx",
      },
    ],
  }
);

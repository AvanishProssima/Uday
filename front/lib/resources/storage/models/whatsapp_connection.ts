import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { WorkspaceAwareModel } from "@app/lib/resources/storage/wrappers/workspace_models";
import type { WhatsAppCatalogEntryStateType } from "@app/types/whatsapp";
import type { CreationOptional } from "sequelize";
import { Op } from "sequelize";

/**
 * The WhatsApp Connection (CONTEXT.md): a workspace's connected WhatsApp
 * number, established through the in-product Embedded Signup flow (ticket
 * #459). One live row per workspace; the workspace — not the platform —
 * owns the number, its templates and its messaging costs.
 *
 * The OAuth business token itself is NOT stored here: it lives sealed in
 * the core OAuth connection referenced by `oauthConnectionId` (the same
 * sealed-at-rest path every provider's token uses, resolvable at send time
 * via `OAuthAPI.getAccessToken`). This row is the workspace-facing state:
 * what is connected, whether registration + webhook subscription hold, and
 * the per-entry catalog creation state surfaced from the connect flow.
 */
export class WhatsAppConnectionModel extends WorkspaceAwareModel<WhatsAppConnectionModel> {
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** WhatsApp Account id (asset addressing: templates, subscriptions). */
  declare wabaId: string;
  /** Phone number id (send addressing: /{phoneNumberId}/messages). */
  declare phoneNumberId: string;
  /** Display form from the phone metadata read (best-effort). */
  declare displayPhoneNumber: string | null;
  declare verifiedName: string | null;
  /** The core OAuth connection id ("con_...") holding the sealed token. */
  declare oauthConnectionId: string;
  /** Per-entry catalog creation state from the connect flow. */
  declare catalogState: CreationOptional<WhatsAppCatalogEntryStateType[]>;
  /**
   * The workspace's WhatsApp Agent (ticket #462): the agent sId an admin
   * designated to answer inbound chats (CONTEXT.md "WhatsApp Agent"). Null =
   * nothing designated; resolution falls through to the workspace default.
   * An sId, not a foreign key: it survives the agent's new versions, and a
   * since-deleted designation must fall through at resolution time.
   */
  declare whatsappAgentConfigurationId: CreationOptional<string | null>;
  /** Set when the workspace disconnects (soft delete keeps the history). */
  declare deletedAt: CreationOptional<Date | null>;
}

WhatsAppConnectionModel.init(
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
    wabaId: {
      type: DataTypes.STRING(64),
      allowNull: false,
    },
    phoneNumberId: {
      type: DataTypes.STRING(64),
      allowNull: false,
    },
    displayPhoneNumber: {
      type: DataTypes.STRING(32),
      allowNull: true,
      defaultValue: null,
    },
    verifiedName: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    oauthConnectionId: {
      type: DataTypes.STRING(128),
      allowNull: false,
    },
    catalogState: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    whatsappAgentConfigurationId: {
      type: DataTypes.STRING(255),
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
    modelName: "whatsapp_connection",
    sequelize: frontSequelize,
    indexes: [
      {
        // One live connection per workspace (BACK13: the FK is this index).
        unique: true,
        fields: ["workspaceId"],
        where: { deletedAt: { [Op.is]: null } },
        name: "whatsapp_connections_workspace_live_idx",
      },
      {
        // Webhook routing (WA-6): phone_number_id -> workspace lookups.
        fields: ["phoneNumberId"],
        name: "whatsapp_connections_phone_number_id_idx",
      },
    ],
  }
);

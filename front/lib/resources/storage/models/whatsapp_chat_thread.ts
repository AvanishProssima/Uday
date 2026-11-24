import { ConversationModel } from "@app/lib/models/agent/conversation";
import { frontSequelize } from "@app/lib/resources/storage";
import { DataTypes } from "@app/lib/resources/storage/data_types";
import { UserModel } from "@app/lib/resources/storage/models/user";
import { WhatsAppPhoneBindingModel } from "@app/lib/resources/storage/models/whatsapp_phone_binding";
import { WorkspaceAwareModel } from "@app/lib/resources/storage/wrappers/workspace_models";
import type { CreationOptional, ForeignKey } from "sequelize";

/**
 * The WhatsApp chat thread (ticket #462) — ONE row per sender, the
 * conversation cache of two-way chat (the Slack thread-cache precedent,
 * SlackChatBotMessageModel: sender -> conversation). It carries the three
 * things a chat needs to survive between messages:
 *
 * - `conversationId` + `agentConfigurationId`: the conversation the
 *   WhatsApp Agent answers in. A new conversation starts when there is no
 *   thread, the cached conversation is gone, the designated agent changed,
 *   or the sender went quiet past the idle horizon (chat_window.ts).
 * - `lastInboundAt` + `lastInboundWamid`: the sender's last inbound — the
 *   anchor of the 24h free-form window, taken from Meta's message timestamp
 *   so a delayed event cannot lie about when the message arrived.
 * - `reopenerCount` + `lastReopenerAt`: the Re-opener streak since the
 *   sender's last message (CONTEXT.md "Re-opener": at most one per 24h,
 *   stopping after a fixed number of attempts). Every NEW inbound resets it.
 */
export class WhatsAppChatThreadModel extends WorkspaceAwareModel<WhatsAppChatThreadModel> {
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  /** The sender's Phone Binding — one thread per binding. */
  declare bindingId: ForeignKey<WhatsAppPhoneBindingModel["id"]>;
  /** The sender (the binding's user), carried so a turn addresses them directly. */
  declare userId: ForeignKey<UserModel["id"]>;
  /** The conversation the WhatsApp Agent answers in. */
  declare conversationId: ForeignKey<ConversationModel["id"]>;
  /** The agent (sId) the conversation was started with. */
  declare agentConfigurationId: string;
  /** The sender's last inbound (Meta's timestamp) — the 24h window anchor. */
  declare lastInboundAt: Date;
  /** The wamid of the sender's last inbound (the read receipt + typing target). */
  declare lastInboundWamid: string;
  /** Re-openers claimed since the sender's last inbound. */
  declare reopenerCount: CreationOptional<number>;
  declare lastReopenerAt: CreationOptional<Date | null>;
}

WhatsAppChatThreadModel.init(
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
    bindingId: {
      type: DataTypes.BIGINT,
      allowNull: false,
      // RESTRICT (the WhatsApp tables' convention).
      references: {
        model: WhatsAppPhoneBindingModel,
        key: "id",
      },
    },
    userId: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: UserModel,
        key: "id",
      },
    },
    conversationId: {
      type: DataTypes.BIGINT,
      allowNull: false,
      // RESTRICT (how every table here references conversations): the thread
      // is removed with its conversation — destroyConversation calls
      // WhatsAppChatThreadResource.deleteForConversation, which is also what
      // lets the workspace hard-delete workflow (conversations first) run.
      references: {
        model: ConversationModel,
        key: "id",
      },
    },
    agentConfigurationId: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    lastInboundAt: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    lastInboundWamid: {
      type: DataTypes.STRING(128),
      allowNull: false,
    },
    reopenerCount: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    lastReopenerAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    modelName: "whatsapp_chat_thread",
    sequelize: frontSequelize,
    indexes: [
      {
        // One thread per sender per workspace (BACK13: the bindingId foreign
        // key is this index) — the conversation-cache key.
        unique: true,
        fields: ["workspaceId", "bindingId"],
        name: "whatsapp_chat_threads_workspace_binding_idx",
      },
      {
        // The conversationId foreign key (BACK13): deleting a conversation
        // must not scan the table.
        fields: ["conversationId"],
        name: "whatsapp_chat_threads_conversation_idx",
      },
      {
        // The userId foreign key (BACK13).
        fields: ["userId"],
        name: "whatsapp_chat_threads_user_idx",
      },
    ],
  }
);

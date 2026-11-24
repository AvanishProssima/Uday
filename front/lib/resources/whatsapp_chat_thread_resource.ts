import type { Authenticator } from "@app/lib/auth";
import { BaseResource } from "@app/lib/resources/base_resource";
import { WhatsAppChatThreadModel } from "@app/lib/resources/storage/models/whatsapp_chat_thread";
import type { ReadonlyAttributesType } from "@app/lib/resources/storage/types";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { makeSId } from "@app/lib/resources/string_ids";
import {
  WHATSAPP_REOPENER_MAX_ATTEMPTS,
  WHATSAPP_REOPENER_MIN_INTERVAL_MS,
} from "@app/lib/whatsapp/chat_window";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { Attributes, Transaction } from "sequelize";
import { literal, Op } from "sequelize";

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface WhatsAppChatThreadResource
  extends ReadonlyAttributesType<WhatsAppChatThreadModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class WhatsAppChatThreadResource extends BaseResource<WhatsAppChatThreadModel> {
  static model: ModelStaticWorkspaceAware<WhatsAppChatThreadModel> =
    WhatsAppChatThreadModel;

  constructor(
    model: ModelStaticWorkspaceAware<WhatsAppChatThreadModel>,
    blob: Attributes<WhatsAppChatThreadModel>
  ) {
    super(WhatsAppChatThreadModel, blob);
  }

  get sId(): string {
    return WhatsAppChatThreadResource.modelIdToSId({
      id: this.id,
      workspaceId: this.workspaceId,
    });
  }

  static modelIdToSId({
    id,
    workspaceId,
  }: {
    id: number;
    workspaceId: number;
  }): string {
    return makeSId("whatsapp_chat_thread", { id, workspaceId });
  }

  /**
   * Create the sender's thread. One thread per binding (the unique index):
   * a concurrent first-message race loses on the index and the EXISTING
   * thread is returned — the caller then continues that one.
   */
  static async makeNew(
    auth: Authenticator,
    {
      bindingModelId,
      userModelId,
      conversationModelId,
      agentConfigurationId,
      lastInboundAt,
      lastInboundWamid,
    }: {
      bindingModelId: number;
      /** The binding's user — the sender. */
      userModelId: number;
      conversationModelId: number;
      agentConfigurationId: string;
      lastInboundAt: Date;
      lastInboundWamid: string;
    }
  ): Promise<Result<WhatsAppChatThreadResource, Error>> {
    const where = {
      workspaceId: auth.getNonNullableWorkspace().id,
      bindingId: bindingModelId,
    };
    try {
      const row = await WhatsAppChatThreadModel.create({
        ...where,
        bindingId: bindingModelId,
        userId: userModelId,
        conversationId: conversationModelId,
        agentConfigurationId,
        lastInboundAt,
        lastInboundWamid,
        reopenerCount: 0,
        lastReopenerAt: null,
      });
      return new Ok(new this(this.model, row.get()));
    } catch (err) {
      const read = await WhatsAppChatThreadModel.findOne({ where });
      if (read) {
        return new Ok(new this(this.model, read.get()));
      }
      return new Err(normalizeError(err));
    }
  }

  /** The sender's thread by its binding, or null on a first message. */
  static async fetchByBindingModelId(
    auth: Authenticator,
    bindingModelId: number
  ): Promise<WhatsAppChatThreadResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        bindingId: bindingModelId,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * The sender's thread by its binding, workspace-model-id addressed — the
   * webhook STATUS path has no Authenticator (the same shape as the send
   * ledger's model-id reads; scoped by a numeric workspaceId, so no
   * isolation bypass is involved).
   */
  static async fetchByBindingModelIdForWorkspaceModelId({
    workspaceModelId,
    bindingModelId,
  }: {
    workspaceModelId: number;
    bindingModelId: number;
  }): Promise<WhatsAppChatThreadResource | null> {
    const row = await WhatsAppChatThreadModel.findOne({
      where: { workspaceId: workspaceModelId, bindingId: bindingModelId },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * One thread by model id, within the caller's workspace. (Named for the
   * thread: BaseResource already has a `fetchByModelId(id)` static.)
   */
  static async fetchByThreadModelId(
    auth: Authenticator,
    threadModelId: number
  ): Promise<WhatsAppChatThreadResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        id: threadModelId,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * Record an inbound. The window anchor and the read-receipt target move to
   * any message that is not OLDER than the anchor (Meta retries webhooks; a
   * redelivered older event must not move the window back). The Re-opener
   * streak resets only for a strictly NEWER message — the teammate is back.
   */
  async recordInbound({
    lastInboundAt,
    lastInboundWamid,
  }: {
    lastInboundAt: Date;
    lastInboundWamid: string;
  }): Promise<void> {
    const isNewer = lastInboundAt.getTime() > this.lastInboundAt.getTime();
    if (!isNewer && lastInboundAt.getTime() < this.lastInboundAt.getTime()) {
      return;
    }
    await this.update(
      isNewer
        ? {
            lastInboundAt,
            lastInboundWamid,
            reopenerCount: 0,
            lastReopenerAt: null,
          }
        : { lastInboundAt, lastInboundWamid }
    );
  }

  /** Point the thread at a freshly started conversation. */
  async startConversation({
    conversationModelId,
    agentConfigurationId,
  }: {
    conversationModelId: number;
    agentConfigurationId: string;
  }): Promise<void> {
    await this.update({
      conversationId: conversationModelId,
      agentConfigurationId,
    });
  }

  /**
   * Hard delete this thread (the BaseResource contract). A thread is pure
   * conversation cache — no soft delete; the sender's next message starts
   * a new one.
   */
  async delete(
    auth: Authenticator,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<number, Error>> {
    try {
      const deletedCount = await WhatsAppChatThreadModel.destroy({
        where: {
          workspaceId: auth.getNonNullableWorkspace().id,
          id: this.id,
        },
        transaction,
      });
      return new Ok(deletedCount);
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /**
   * Remove the conversation's thread. The thread references the conversation
   * with ON DELETE RESTRICT, so destroyConversation calls this: the sender's
   * next message then finds no thread and starts a new conversation.
   */
  static async deleteForConversation(
    auth: Authenticator,
    conversation: { id: number }
  ): Promise<void> {
    await WhatsAppChatThreadModel.destroy({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        conversationId: conversation.id,
      },
    });
  }

  /**
   * Atomically claim one Re-opener attempt for a thread: succeeds only while
   * the caps hold, and consumes an attempt when it does. One conditional
   * UPDATE — the cap cannot be raced by two triggers (the HTTP-layer
   * `window_expired` and the async 131047 status can both fire for one
   * reply). The predicate is `decideWhatsAppReopener` (chat_window.ts)
   * expressed in SQL so it holds under concurrency; the two share their
   * thresholds and their test scenarios.
   *
   * Claim-before-send: a claim whose send then fails is NOT refunded. That
   * makes "at most 1 per 24h / N per streak" hold unconditionally, at the
   * cost of burning an attempt on a failed send (rare, and never a spam risk).
   */
  static async claimReopener(
    auth: Authenticator,
    { threadModelId, now }: { threadModelId: number; now: Date }
  ): Promise<boolean> {
    const [affectedCount] = await WhatsAppChatThreadModel.update(
      {
        reopenerCount: reopenerCountIncrement(),
        lastReopenerAt: now,
      },
      {
        where: {
          id: threadModelId,
          workspaceId: auth.getNonNullableWorkspace().id,
          reopenerCount: { [Op.lt]: WHATSAPP_REOPENER_MAX_ATTEMPTS },
          [Op.or]: [
            { lastReopenerAt: { [Op.is]: null } },
            {
              lastReopenerAt: {
                [Op.lte]: new Date(
                  now.getTime() - WHATSAPP_REOPENER_MIN_INTERVAL_MS
                ),
              },
            },
          ],
        },
      }
    );
    return affectedCount === 1;
  }
}

/**
 * `reopenerCount = reopenerCount + 1` without a read-modify-write. The
 * column is camelCase, so the identifier must be quoted (unquoted, Postgres
 * folds it to lowercase and finds no column).
 */
function reopenerCountIncrement() {
  return literal('"reopenerCount" + 1');
}

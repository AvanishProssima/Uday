import type { Authenticator } from "@app/lib/auth";
import { BaseResource } from "@app/lib/resources/base_resource";
import { WhatsAppNotificationModel } from "@app/lib/resources/storage/models/whatsapp_notification";
import type { ReadonlyAttributesType } from "@app/lib/resources/storage/types";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { makeSId } from "@app/lib/resources/string_ids";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { isRecord, isString } from "@app/types/shared/utils/general";
import type { WhatsAppNotificationKindType } from "@app/types/whatsapp";
import type { Attributes, Transaction } from "sequelize";
import { Op } from "sequelize";

/**
 * A `sending` row whose claim is older than this was abandoned: its claimer
 * died between the claim and the terminal update. A healthy delivery
 * finishes in seconds (the delivering activity's own timeout is 5 minutes),
 * so a live claim is never stolen.
 */
export const WHATSAPP_CLAIM_STALE_MS = 10 * 60_000;

/** What every enqueue path must say about the send it queues. */
export interface WhatsAppNotificationEnqueue {
  kind: WhatsAppNotificationKindType;
  dedupeKey: string;
  releaseAt: Date;
  payload: Record<string, unknown>;
}

/** The enqueue outcome: the row (new or pre-existing) and whether this call created it. */
export type WhatsAppEnqueueResult = Result<
  {
    notification: WhatsAppNotificationResource;
    created: boolean;
  },
  Error
>;

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface WhatsAppNotificationResource
  extends ReadonlyAttributesType<WhatsAppNotificationModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class WhatsAppNotificationResource extends BaseResource<WhatsAppNotificationModel> {
  static model: ModelStaticWorkspaceAware<WhatsAppNotificationModel> =
    WhatsAppNotificationModel;

  constructor(
    model: ModelStaticWorkspaceAware<WhatsAppNotificationModel>,
    blob: Attributes<WhatsAppNotificationModel>
  ) {
    super(WhatsAppNotificationModel, blob);
  }

  get sId(): string {
    return WhatsAppNotificationResource.modelIdToSId({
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
    return makeSId("whatsapp_notification", { id, workspaceId });
  }

  /**
   * Enqueue one non-immediate send (the Reminder record for explicit
   * one-offs; sweep reminders and digests ride the same row shape). The
   * workspace-unique (workspaceId, dedupeKey) index is the fire-once
   * guarantee: on a dedupe conflict the EXISTING row is returned with
   * `created: false` — callers treat that as "already scheduled" and never
   * schedule twice.
   */
  static async enqueue(
    auth: Authenticator,
    notification: WhatsAppNotificationEnqueue,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<WhatsAppEnqueueResult> {
    return this.enqueueForWorkspaceModelId(
      auth.getNonNullableWorkspace().id,
      notification,
      { transaction }
    );
  }

  /**
   * The model-id-addressed enqueue (no Authenticator on the sweep's scan
   * path). Same fire-once semantics as `enqueue`.
   */
  static async enqueueForWorkspaceModelId(
    workspaceModelId: number,
    { kind, dedupeKey, releaseAt, payload }: WhatsAppNotificationEnqueue,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<WhatsAppEnqueueResult> {
    const where = { workspaceId: workspaceModelId, dedupeKey };
    const existing = await WhatsAppNotificationModel.findOne({
      where,
      transaction,
    });
    if (existing) {
      return new Ok({
        notification: new this(this.model, existing.get()),
        created: false,
      });
    }
    try {
      const row = await WhatsAppNotificationModel.create(
        {
          workspaceId: workspaceModelId,
          kind,
          dedupeKey,
          status: "queued",
          releaseAt,
          payload,
        },
        { transaction }
      );
      return new Ok({
        notification: new this(this.model, row.get()),
        created: true,
      });
    } catch (err) {
      // A concurrent enqueue can race the pre-check; the unique index is the
      // real gate — surface as "already scheduled" by re-reading. The
      // re-read runs outside the transaction: the failed insert aborted it
      // in Postgres, and the row it would find is the concurrent winner's.
      const read = await WhatsAppNotificationModel.findOne({ where });
      if (read) {
        return new Ok({
          notification: new this(this.model, read.get()),
          created: false,
        });
      }
      return new Err(normalizeError(err));
    }
  }

  /** One queued-or-settled row by its dedupe key, within a workspace. */
  static async fetchByDedupeKeyForWorkspaceModelId({
    workspaceModelId,
    dedupeKey,
  }: {
    workspaceModelId: number;
    dedupeKey: string;
  }): Promise<WhatsAppNotificationResource | null> {
    const row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspaceModelId, dedupeKey },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /** Every queue row of a workspace, oldest first. */
  static async listForWorkspaceModelId(
    workspaceModelId: number
  ): Promise<WhatsAppNotificationResource[]> {
    const rows = await WhatsAppNotificationModel.findAll({
      where: { workspaceId: workspaceModelId },
      order: [["id", "ASC"]],
    });
    return rows.map((row) => new this(this.model, row.get()));
  }

  /**
   * Atomically claim rows for delivery under a single UPDATE ... RETURNING,
   * so concurrent claimants (the per-reminder workflow AND the sweep's
   * release backstop) can never deliver the same row twice:
   *
   * - `queued` rows whose `releaseAt <= now`;
   * - `sending` rows whose claim went stale — a process died between the
   *   claim and the terminal update. Reclaimed rather than stranded: the
   *   send ledger's dedupe key turns a re-delivery of an already-accepted
   *   send into a duplicate skip, so a reclaim cannot double-send.
   *
   * `staleBefore` defaults to `now` less the stale window (a test seam).
   * This claim spans every workspace by design (the sweep is a global
   * scan): a bulk UPDATE does not go through the workspace-isolation
   * `beforeFind` hook, and every delivery re-scopes by the row's own
   * workspace. Postgres has no stable UPDATE ORDER BY, so the claimed rows
   * are sorted here for the release loop's earliest-first processing.
   */
  static async claimDue(
    {
      now,
      limit,
      staleBefore,
    }: { now: Date; limit: number; staleBefore?: Date },
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<WhatsAppNotificationResource[]> {
    const [, claimedRows] = await this.model.update(
      { status: "sending" },
      {
        where: {
          [Op.or]: [
            { status: "queued", releaseAt: { [Op.lte]: now } },
            {
              status: "sending",
              updatedAt: {
                [Op.lt]:
                  staleBefore ??
                  new Date(now.getTime() - WHATSAPP_CLAIM_STALE_MS),
              },
            },
          ],
        },
        limit,
        returning: true,
        transaction,
      }
    );
    return claimedRows
      .map((row) => new this(this.model, row.get()))
      .sort((a, b) => a.releaseAt.getTime() - b.releaseAt.getTime());
  }

  /**
   * Atomically claim ONE row by model id — the per-reminder workflow's
   * delivery entry. Same `queued -> sending` flip as claimDue: when the
   * sweep's release backstop got there first (or the row is gone), the
   * claim returns null and the workflow stands down.
   */
  static async claimByModelId(
    id: number
  ): Promise<WhatsAppNotificationResource | null> {
    const [, claimedRows] = await this.model.update(
      { status: "sending" },
      {
        where: { id, status: "queued" },
        returning: true,
      }
    );
    const row = claimedRows[0];
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * Fetch one row by model id — the per-reminder workflow's delivery target.
   * The workflow argument is the row id (an internal opaque pointer minted
   * by this deployment's own scheduler); the delivery path re-scopes every
   * query by the row's workspaceId.
   */
  static async fetchByNotificationModelId(
    id: number
  ): Promise<WhatsAppNotificationResource | null> {
    const row = await this.model.findOne({
      where: { id },
      // WORKSPACE_ISOLATION_BYPASS: verified — id-addressed internal read;
      // delivery runs under the row's workspace.
      // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified
      dangerouslyBypassWorkspaceIsolationSecurity: true,
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * Re-queue a claimed row: still inside quiet hours at delivery time, or a
   * transient failure within the attempt budget. `releaseAt` moves forward.
   */
  async requeue(releaseAt: Date): Promise<void> {
    await this.update({
      status: "queued",
      releaseAt,
      attempts: this.attempts + 1,
    });
  }

  /** Delivery accepted by Meta — terminal success with the wamid recorded. */
  async markSent(wamid: string): Promise<void> {
    await this.update({
      status: "sent",
      sentWamid: wamid,
      attempts: this.attempts + 1,
      lastError: null,
      skipReason: null,
    });
  }

  /** Terminal failure (attempt budget exhausted, or a non-retryable send). */
  async markFailed(error: string): Promise<void> {
    await this.update({
      status: "failed",
      attempts: this.attempts + 1,
      lastError: error.slice(0, 512),
    });
  }

  /** Terminal skip — targeting refused the send; the reason is recorded. */
  async markSkipped(reason: string): Promise<void> {
    await this.update({
      status: "skipped",
      attempts: this.attempts + 1,
      skipReason: reason.slice(0, 191),
    });
  }

  /**
   * Hard delete this queue row (the BaseResource contract): queue rows are
   * operational state, not a compliance trail — the send ledger carries the
   * durable record of what actually went out.
   */
  async delete(
    auth: Authenticator,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<number, Error>> {
    try {
      const deletedCount = await WhatsAppNotificationModel.destroy({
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

  /** Soft-state read for the sweep result: the payload, typed loosely. */
  get payloadRecord(): Record<string, unknown> {
    return isRecord(this.payload) ? this.payload : {};
  }

  payloadString(key: string): string | null {
    const value = this.payloadRecord[key];
    return isString(value) ? value : null;
  }
}

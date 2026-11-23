import type { Authenticator } from "@app/lib/auth";
import { BaseResource } from "@app/lib/resources/base_resource";
import { WhatsAppNotificationModel } from "@app/lib/resources/storage/models/whatsapp_notification";
import type { ReadonlyAttributesType } from "@app/lib/resources/storage/types";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { makeSId } from "@app/lib/resources/string_ids";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { isRecord, isString } from "@app/types/shared/utils/general";
import type { Attributes, Transaction, UpdateOptions } from "sequelize";
import { Op } from "sequelize";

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
    {
      kind,
      dedupeKey,
      releaseAt,
      payload,
    }: {
      kind: string;
      dedupeKey: string;
      releaseAt: Date;
      payload: Record<string, unknown>;
    },
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<
    Result<
      { notification: WhatsAppNotificationResource; created: boolean },
      Error
    >
  > {
    const workspaceId = auth.getNonNullableWorkspace().id;
    const existing = await WhatsAppNotificationModel.findOne({
      where: { workspaceId, dedupeKey },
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
        { workspaceId, kind, dedupeKey, status: "queued", releaseAt, payload },
        { transaction }
      );
      return new Ok({
        notification: new this(this.model, row.get()),
        created: true,
      });
    } catch (err) {
      // A concurrent enqueue can race the pre-check; the unique index is the
      // real gate — surface as "already scheduled" by re-reading.
      const read = await WhatsAppNotificationModel.findOne({
        where: { workspaceId, dedupeKey },
      });
      if (read) {
        return new Ok({
          notification: new this(this.model, read.get()),
          created: false,
        });
      }
      return new Err(normalizeError(err));
    }
  }

  /**
   * The sweep's model-id-addressed enqueue (no Authenticator exists on the
   * global scan path). Same fire-once semantics as `enqueue`.
   */
  static async enqueueForWorkspaceModelId({
    workspaceModelId,
    kind,
    dedupeKey,
    releaseAt,
    payload,
  }: {
    workspaceModelId: number;
    kind: string;
    dedupeKey: string;
    releaseAt: Date;
    payload: Record<string, unknown>;
  }): Promise<
    Result<
      { notification: WhatsAppNotificationResource; created: boolean },
      Error
    >
  > {
    const existing = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspaceModelId, dedupeKey },
    });
    if (existing) {
      return new Ok({
        notification: new this(this.model, existing.get()),
        created: false,
      });
    }
    try {
      const row = await WhatsAppNotificationModel.create({
        workspaceId: workspaceModelId,
        kind,
        dedupeKey,
        status: "queued",
        releaseAt,
        payload,
      });
      return new Ok({
        notification: new this(this.model, row.get()),
        created: true,
      });
    } catch (err) {
      const read = await WhatsAppNotificationModel.findOne({
        where: { workspaceId: workspaceModelId, dedupeKey },
      });
      if (read) {
        return new Ok({
          notification: new this(this.model, read.get()),
          created: false,
        });
      }
      return new Err(normalizeError(err));
    }
  }

  /**
   * Atomically claim due rows for delivery: `queued` AND `releaseAt <= now`,
   * flipped to `sending` under a single UPDATE ... RETURNING so concurrent
   * claimants (the per-reminder workflow AND the sweep's release backstop)
   * can never deliver the same row twice. Earliest release first.
   */
  static async claimDue(
    { now, limit }: { now: Date; limit: number },
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<WhatsAppNotificationResource[]> {
    // The bypass flag is the wrapper's runtime isolation escape hatch; the
    // statics' typings carry it only on the read methods, so the update
    // options are widened here (the runtime check reads the property
    // regardless).
    const claimOptions = {
      where: {
        status: "queued",
        releaseAt: { [Op.lte]: now },
      },
      limit,
      returning: true,
      transaction,
      // WORKSPACE_ISOLATION_BYPASS: verified — the scan claims rows across
      // workspaces; every send inside delivery runs under the row's own
      // workspace via an Authenticator built from it.
      // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified
      dangerouslyBypassWorkspaceIsolationSecurity: true,
    } as UpdateOptions<Attributes<WhatsAppNotificationModel>> & {
      dangerouslyBypassWorkspaceIsolationSecurity?: boolean;
    };
    // `returning: true` in claimOptions makes Postgres return the claimed
    // rows; the widened options type loses that literal, so the result is
    // asserted here (the runtime contract of UPDATE .. RETURNING).
    const claimed = (await this.model.update(
      { status: "sending" },
      claimOptions
    )) as unknown as [number, WhatsAppNotificationModel[]];
    // Postgres UPDATE ... RETURNING has no stable ORDER BY — sort the
    // claimed rows for the release loop's earliest-first processing.
    return claimed[1]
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
    // See claimDue for the bypass-flag typing note (the isolation check
    // reads the property at runtime; the read statics carry the flag type).
    const claimOptions = {
      where: { id, status: "queued" },
      returning: true,
      // WORKSPACE_ISOLATION_BYPASS: verified — the temporal workflow holds
      // the row id minted by this deployment's own scheduler; the delivery
      // path re-scopes every query by the row's workspaceId.
      // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified
      dangerouslyBypassWorkspaceIsolationSecurity: true,
    } as UpdateOptions<Attributes<WhatsAppNotificationModel>> & {
      dangerouslyBypassWorkspaceIsolationSecurity?: boolean;
    };
    const claimed = (await this.model.update(
      { status: "sending" },
      claimOptions
    )) as unknown as [number, WhatsAppNotificationModel[]];
    const row = claimed[1][0];
    return row ? new this(this.model, row.get()) : null;
  }

  /** Fetch one row by model id (the per-reminder workflow's delivery target). */
  static async fetchByNotificationModelId(
    id: number
  ): Promise<WhatsAppNotificationResource | null> {
    const row = await this.model.findOne({
      where: { id },
      // The temporal workflow argument is the row id (an internal opaque
      // pointer minted by this deployment's own scheduler); the delivery
      // path re-scopes every query by the row's workspaceId.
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

import type { Authenticator } from "@app/lib/auth";
import { BaseResource } from "@app/lib/resources/base_resource";
import { WhatsAppSendLedgerModel } from "@app/lib/resources/storage/models/whatsapp_send_ledger";
import type { ReadonlyAttributesType } from "@app/lib/resources/storage/types";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { makeSId } from "@app/lib/resources/string_ids";
import { istMonthStart } from "@app/lib/whatsapp/whatsapp_time";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type { WhatsAppSendKindType } from "@app/types/whatsapp";
import type { Attributes, CreationAttributes, Transaction } from "sequelize";
import { Op } from "sequelize";

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface WhatsAppSendLedgerResource
  extends ReadonlyAttributesType<WhatsAppSendLedgerModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class WhatsAppSendLedgerResource extends BaseResource<WhatsAppSendLedgerModel> {
  static model: ModelStaticWorkspaceAware<WhatsAppSendLedgerModel> =
    WhatsAppSendLedgerModel;

  constructor(
    model: ModelStaticWorkspaceAware<WhatsAppSendLedgerModel>,
    blob: Attributes<WhatsAppSendLedgerModel>
  ) {
    super(WhatsAppSendLedgerModel, blob);
  }

  get sId(): string {
    return WhatsAppSendLedgerResource.modelIdToSId({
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
    return makeSId("whatsapp_send_ledger", { id, workspaceId });
  }

  /**
   * Record one send ACCEPTED by Meta (the WA-1 boundary's
   * `recordAcceptedSend`). Dedupe-keyed sends rely on the workspace-unique
   * partial index: a duplicate insert surfaces as a unique-violation error —
   * callers either pre-check `fetchForDedupeKey` or treat the violation as
   * "already sent".
   */
  static async makeNew(
    auth: Authenticator,
    blob: Omit<CreationAttributes<WhatsAppSendLedgerModel>, "workspaceId">,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<WhatsAppSendLedgerResource, Error>> {
    const workspaceId = auth.getNonNullableWorkspace().id;
    try {
      const row = await WhatsAppSendLedgerModel.create(
        { ...blob, workspaceId },
        { transaction }
      );
      return new Ok(new this(this.model, row.get()));
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /**
   * Record one accepted send, workspace-model-id addressed (no
   * Authenticator exists on the send boundary's gate path — the same shape
   * as `fetchByPhoneForWorkspaceModelId`). This is THE insert behind the
   * cap gate's `recordAcceptedSend`.
   */
  static async recordAcceptedSendForWorkspaceModelId({
    workspaceModelId,
    wamid,
    kind,
    templateName,
    language,
    bindingIdModelId,
    recipientPhone,
    dedupeKey,
  }: {
    workspaceModelId: number;
    wamid: string;
    kind: WhatsAppSendKindType;
    templateName: string | null;
    language: string | null;
    bindingIdModelId: number | null;
    recipientPhone: string;
    dedupeKey: string | null;
  }): Promise<Result<WhatsAppSendLedgerResource, Error>> {
    try {
      const row = await WhatsAppSendLedgerModel.create({
        workspaceId: workspaceModelId,
        wamid,
        kind,
        templateName,
        language,
        bindingId: bindingIdModelId,
        recipientPhone,
        dedupeKey,
        status: "accepted",
      });
      return new Ok(new this(this.model, row.get()));
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /**
   * The monthly-cap counter (decision #430): accepted sends since the start
   * of the current IST calendar month.
   */
  static async countForWorkspaceSinceIstMonthStart({
    workspaceModelId,
    now = new Date(),
  }: {
    workspaceModelId: number;
    now?: Date;
  }): Promise<number> {
    return WhatsAppSendLedgerModel.count({
      where: {
        workspaceId: workspaceModelId,
        createdAt: { [Op.gte]: istMonthStart(now) },
      },
    });
  }

  /** Every ledger row of a workspace, oldest first. */
  static async listForWorkspaceModelId(
    workspaceModelId: number
  ): Promise<WhatsAppSendLedgerResource[]> {
    const rows = await WhatsAppSendLedgerModel.findAll({
      where: { workspaceId: workspaceModelId },
      order: [["id", "ASC"]],
    });
    return rows.map((row) => new this(this.model, row.get()));
  }

  /** The dedupe read behind fire-once sends (null when not sent yet). */
  static async fetchForDedupeKey({
    workspaceModelId,
    dedupeKey,
  }: {
    workspaceModelId: number;
    dedupeKey: string;
  }): Promise<WhatsAppSendLedgerResource | null> {
    const row = await WhatsAppSendLedgerModel.findOne({
      where: { workspaceId: workspaceModelId, dedupeKey },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /** One ledger row by Meta's message id (any workspace — receipt routing). */
  static async fetchByWamid(
    wamid: string
  ): Promise<WhatsAppSendLedgerResource | null> {
    const row = await this.model.findOne({
      where: { wamid },
      // The delivery receipt carries no workspace identity (the webhook
      // event is routed by phone_number_id upstream); the wamid is a global
      // unique key Meta minted for OUR send — this lookup IS the
      // workspace-resolving read (the row is pre-scoped to its workspace).
      // WORKSPACE_ISOLATION_BYPASS: verified — wamid correlation only; every
      // write below re-scopes by the row's own workspaceId.
      // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified
      dangerouslyBypassWorkspaceIsolationSecurity: true,
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * Hard delete this ledger row (the BaseResource contract): ledger rows are
   * per-workspace telemetry (the cap counter + delivery truth); the
   * workspace hard-delete destroys them wholesale.
   */
  async delete(
    auth: Authenticator,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<number, Error>> {
    try {
      const deletedCount = await WhatsAppSendLedgerModel.destroy({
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
   * Delivery-receipt correlation (probe amendment 6): the event processor
   * writes the receipt's status + pricing onto the row minted at send
   * acceptance. Idempotent (later receipts overwrite — the LAST status is
   * the current truth; delivered clears a stale failure).
   */
  async recordDeliveryStatus({
    status,
    pricing,
    errorCode,
  }: {
    status: string;
    pricing?: { billable?: boolean; pricingModel?: string; category?: string };
    errorCode?: number | null;
  }): Promise<void> {
    await this.update({
      status,
      statusErrorCode: errorCode ?? null,
      pricingBillable: pricing?.billable ?? null,
      pricingModel: pricing?.pricingModel ?? null,
      pricingCategory: pricing?.category ?? null,
    });
  }
}

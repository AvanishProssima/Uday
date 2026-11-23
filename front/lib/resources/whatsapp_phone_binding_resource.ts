import type { Authenticator } from "@app/lib/auth";
import { BaseResource } from "@app/lib/resources/base_resource";
import { WhatsAppPhoneBindingModel } from "@app/lib/resources/storage/models/whatsapp_phone_binding";
import type { ReadonlyAttributesType } from "@app/lib/resources/storage/types";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { makeSId } from "@app/lib/resources/string_ids";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import type {
  WhatsAppConsentSourceType,
  WhatsAppConsentStateType,
} from "@app/types/whatsapp";
import type { Attributes, Transaction } from "sequelize";
import { Op } from "sequelize";

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface WhatsAppPhoneBindingResource
  extends ReadonlyAttributesType<WhatsAppPhoneBindingModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class WhatsAppPhoneBindingResource extends BaseResource<WhatsAppPhoneBindingModel> {
  static model: ModelStaticWorkspaceAware<WhatsAppPhoneBindingModel> =
    WhatsAppPhoneBindingModel;

  constructor(
    model: ModelStaticWorkspaceAware<WhatsAppPhoneBindingModel>,
    blob: Attributes<WhatsAppPhoneBindingModel>
  ) {
    super(WhatsAppPhoneBindingModel, blob);
  }

  get sId(): string {
    return WhatsAppPhoneBindingResource.modelIdToSId({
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
    return makeSId("whatsapp_phone_binding", { id, workspaceId });
  }

  /**
   * Create one binding row. Uniqueness (workspace+phone, workspace+user) is
   * enforced by the partial unique indexes; callers pre-check for guidance
   * messages and must still expect a unique-violation on race (surfaced as a
   * persistence error).
   */
  static async makeNew(
    auth: Authenticator,
    {
      userIdModelId,
      phone,
      consentState,
      consentSource,
      whatsappEnabled,
    }: {
      userIdModelId: number;
      phone: string;
      consentState: WhatsAppConsentStateType;
      consentSource: WhatsAppConsentSourceType | null;
      whatsappEnabled: boolean;
    },
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<WhatsAppPhoneBindingResource, Error>> {
    const workspaceId = auth.getNonNullableWorkspace().id;
    try {
      const row = await WhatsAppPhoneBindingModel.create(
        {
          workspaceId,
          userId: userIdModelId,
          phone,
          consentState,
          consentSource,
          consentUpdatedAt: consentSource ? new Date() : null,
          whatsappEnabled,
          deletedAt: null,
        },
        { transaction }
      );
      return new Ok(new this(this.model, row.get()));
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /** The workspace's live bindings (admin surface listing). */
  static async listForWorkspace(
    auth: Authenticator
  ): Promise<WhatsAppPhoneBindingResource[]> {
    const rows = await this.model.findAll({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        deletedAt: null,
      },
      order: [["id", "ASC"]],
    });
    return rows.map((row) => new this(this.model, row.get()));
  }

  /** One live binding by sId, workspace-scoped; null when absent. */
  static async fetchForWorkspace(
    auth: Authenticator,
    bindingId: string
  ): Promise<WhatsAppPhoneBindingResource | null> {
    // Resolve the sId to a model id by scanning the workspace's live rows —
    // the count is small (teammates, not the population), and this avoids
    // decoding sqids outside the workspace scope (SEC2: no cross-workspace
    // id resolution).
    const bindings = await this.listForWorkspace(auth);
    return bindings.find((binding) => binding.sId === bindingId) ?? null;
  }

  /** The caller's own live binding in the workspace, or null. */
  static async fetchForUser(
    auth: Authenticator
  ): Promise<WhatsAppPhoneBindingResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        userId: auth.getNonNullableUser().id,
        deletedAt: null,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /** One live binding by user model id, workspace-scoped. */
  static async fetchForUserModelId(
    auth: Authenticator,
    userModelId: number
  ): Promise<WhatsAppPhoneBindingResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        userId: userModelId,
        deletedAt: null,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /** One live binding by phone (stored bare form), workspace-scoped. */
  static async fetchByPhone(
    auth: Authenticator,
    phone: string
  ): Promise<WhatsAppPhoneBindingResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        phone,
        deletedAt: null,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * A prior binding for this phone whose STOP is still in force — live AND
   * soft-deleted rows. The STOP decision is the teammate's: a removed
   * STOP-ed number must not be re-bound (no delete/re-add resurrection —
   * the send boundary refuses it, so the admin surface must refuse it
   * first), and only a fresh consent path (out of scope) re-admits.
   */
  static async fetchStoppedForPhone(
    workspaceModelId: number,
    phone: string
  ): Promise<WhatsAppPhoneBindingResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: workspaceModelId,
        phone,
        stoppedAt: { [Op.not]: null },
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /** One live binding by user + workspace MODEL ids (no Authenticator needed). */
  static async fetchByUserAndWorkspaceModelIds(
    workspaceModelId: number,
    userIdModelId: number
  ): Promise<WhatsAppPhoneBindingResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: workspaceModelId,
        userId: userIdModelId,
        deletedAt: null,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * The live bindings of the given users within a workspace, keyed by user
   * model id — the batched form of `fetchByUserAndWorkspaceModelIds` for
   * scans over many recipients (one binding per user per workspace).
   */
  static async listLiveByWorkspaceAndUserModelIds({
    workspaceModelId,
    userModelIds,
  }: {
    workspaceModelId: number;
    userModelIds: number[];
  }): Promise<Map<number, WhatsAppPhoneBindingResource>> {
    if (userModelIds.length === 0) {
      return new Map();
    }
    const rows = await this.model.findAll({
      where: {
        workspaceId: workspaceModelId,
        userId: { [Op.in]: userModelIds },
        deletedAt: null,
      },
    });
    return new Map(
      rows.map((row) => [row.userId, new this(this.model, row.get())] as const)
    );
  }

  /**
   * One live binding by phone within a workspace model id — the
   * webhook/event path's lookup (no Authenticator exists there; the
   * workspace is resolved from the connection's phone_number_id).
   */
  static async fetchByPhoneForWorkspaceModelId(
    workspaceModelId: number,
    phone: string
  ): Promise<WhatsAppPhoneBindingResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: workspaceModelId,
        phone,
        deletedAt: null,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  // ─── state transitions (the stored consent/verification machines) ────────

  /**
   * Admin number edit (a typo fix keeps the consent + state trail). The
   * failed-delivery flag described deliveries to the OLD number — it is
   * cleared with the edit, or the corrected number would wear guidance that
   * names a number it no longer carries.
   */
  async updatePhone(phone: string): Promise<void> {
    await this.update({
      phone,
      lastDeliveryErrorCode: null,
      lastDeliveryErrorMessage: null,
      lastDeliveryErrorAt: null,
    });
  }

  /**
   * The consent transition: granted by the teammate's own toggle (checkbox)
   * or an admin attestation; revoked by the toggle (mute). The source
   * records HOW the state was reached (AUDIT: shown in-product).
   */
  async setConsentState({
    state,
    source,
    whatsappEnabled,
  }: {
    state: WhatsAppConsentStateType;
    source: WhatsAppConsentSourceType;
    whatsappEnabled: boolean;
  }): Promise<void> {
    await this.update({
      consentState: state,
      consentSource: source,
      consentUpdatedAt: new Date(),
      whatsappEnabled,
    });
  }

  /**
   * The STOP effect (CONTEXT.md): consent revoked, toggle synced off, the
   * number on the STOP list. The FIRST stoppedAt is the effective one;
   * this method is a no-op on an already-stopped binding. Returns true
   * when this call applied the stop.
   */
  async recordStop({
    source,
    waBsuid,
  }: {
    source: "stop_inbound" | "transcribed_stop";
    waBsuid?: string;
  }): Promise<boolean> {
    if (this.stoppedAt) {
      return false;
    }
    await this.update({
      consentState: "revoked",
      consentSource: source,
      consentUpdatedAt: new Date(),
      stoppedAt: new Date(),
      whatsappEnabled: false,
      ...(waBsuid !== undefined ? { waBsuid } : {}),
    });
    return true;
  }

  /**
   * The Verified Number transition: the first DELIVERED outbound sets
   * verifiedAt (idempotent — a repeat delivered status keeps the first
   * timestamp). A delivered status is the newest truth about the number, so
   * it also clears a stale failed-delivery flag — on the first-delivery
   * transition AND on an already-verified replay (a failure recorded after
   * verification, refuted by a later delivered status, must not keep the
   * binding flagged).
   */
  async recordDelivered({ waBsuid }: { waBsuid?: string }): Promise<void> {
    if (this.verifiedAt) {
      if (
        this.lastDeliveryErrorCode !== null ||
        this.lastDeliveryErrorMessage !== null
      ) {
        await this.update({
          lastDeliveryErrorCode: null,
          lastDeliveryErrorMessage: null,
          lastDeliveryErrorAt: null,
          ...(waBsuid !== undefined ? { waBsuid } : {}),
        });
      }
      return;
    }
    await this.update({
      verifiedAt: new Date(),
      lastDeliveryErrorCode: null,
      lastDeliveryErrorMessage: null,
      lastDeliveryErrorAt: null,
      ...(waBsuid !== undefined ? { waBsuid } : {}),
    });
  }

  /** The failed-delivery flag surfaced in-product (131026/131047/other). */
  async recordDeliveryFailure({
    code,
    message,
    waBsuid,
  }: {
    code: number | null;
    message: string;
    waBsuid?: string;
  }): Promise<void> {
    await this.update({
      lastDeliveryErrorCode: code,
      lastDeliveryErrorMessage: message.slice(0, 512),
      lastDeliveryErrorAt: new Date(),
      ...(waBsuid !== undefined ? { waBsuid } : {}),
    });
  }

  /** Soft-delete this binding row (the BaseResource contract). */
  async delete(
    auth: Authenticator,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<number, Error>> {
    try {
      // SOFT delete, written by hand: the model is not `paranoid` (the
      // storage layer's convention), so a Sequelize destroy() would be a
      // HARD delete and the trail — the removed binding's consent/STOP
      // record the admin surface and the STOP lock consult — would be gone.
      // The whatsapp_connection disconnect does the same manual soft delete.
      const deletedCount = await WhatsAppPhoneBindingModel.update(
        { deletedAt: new Date() },
        {
          where: {
            workspaceId: auth.getNonNullableWorkspace().id,
            id: this.id,
            deletedAt: null,
          },
          transaction,
        }
      );
      return new Ok(deletedCount[0]);
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }
}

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

  /** Admin number edit (a typo fix keeps the consent + state trail). */
  async updatePhone(phone: string): Promise<void> {
    await this.update({ phone });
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
   * timestamp).
   */
  async recordDelivered({ waBsuid }: { waBsuid?: string }): Promise<void> {
    if (this.verifiedAt) {
      return;
    }
    await this.update({
      verifiedAt: new Date(),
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
      const deletedCount = await WhatsAppPhoneBindingModel.destroy({
        where: {
          workspaceId: auth.getNonNullableWorkspace().id,
          id: this.id,
          deletedAt: null,
        },
        transaction,
      });
      return new Ok(deletedCount);
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }
}

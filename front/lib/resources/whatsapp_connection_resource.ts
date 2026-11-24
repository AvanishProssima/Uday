import type { Authenticator } from "@app/lib/auth";
import { BaseResource } from "@app/lib/resources/base_resource";
import { WhatsAppConnectionModel } from "@app/lib/resources/storage/models/whatsapp_connection";
import type { ReadonlyAttributesType } from "@app/lib/resources/storage/types";
import type { ModelStaticWorkspaceAware } from "@app/lib/resources/storage/wrappers/workspace_models";
import { makeSId } from "@app/lib/resources/string_ids";
import {
  WHATSAPP_CATALOG_LANGUAGES,
  WHATSAPP_CATALOG_TEMPLATE_NAMES,
  type WhatsAppCatalogLanguage,
  type WhatsAppCatalogTemplateName,
} from "@app/lib/whatsapp/templates";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { isRecord } from "@app/types/shared/utils/general";
import type {
  WhatsAppCatalogEntryStateType,
  WhatsAppConnectionType,
} from "@app/types/whatsapp";
import type { Attributes, Transaction } from "sequelize";

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface WhatsAppConnectionResource
  extends ReadonlyAttributesType<WhatsAppConnectionModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class WhatsAppConnectionResource extends BaseResource<WhatsAppConnectionModel> {
  static model: ModelStaticWorkspaceAware<WhatsAppConnectionModel> =
    WhatsAppConnectionModel;

  constructor(
    model: ModelStaticWorkspaceAware<WhatsAppConnectionModel>,
    blob: Attributes<WhatsAppConnectionModel>
  ) {
    super(WhatsAppConnectionModel, blob);
  }

  get sId(): string {
    return WhatsAppConnectionResource.modelIdToSId({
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
    return makeSId("whatsapp_connection", { id, workspaceId });
  }

  /**
   * Create the workspace's live connection row. Any previous live row is
   * soft-deleted first (single live connection per workspace; reconnect
   * replaces the row) inside the caller's transaction.
   */
  static async makeNew(
    auth: Authenticator,
    {
      wabaId,
      phoneNumberId,
      displayPhoneNumber,
      verifiedName,
      oauthConnectionId,
      catalogState,
    }: {
      wabaId: string;
      phoneNumberId: string;
      displayPhoneNumber: string | null;
      verifiedName: string | null;
      oauthConnectionId: string;
      catalogState: WhatsAppCatalogEntryStateType[];
    },
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<WhatsAppConnectionResource, Error>> {
    const workspaceId = auth.getNonNullableWorkspace().id;
    const previousWhere = { workspaceId, deletedAt: null };
    try {
      // A reconnect retires the live row: the WhatsApp Agent is the
      // WORKSPACE's designation, not a property of one number, so it carries
      // over to the new row.
      const previous = await WhatsAppConnectionModel.findOne({
        where: previousWhere,
        attributes: ["whatsappAgentConfigurationId"],
        transaction,
      });
      await WhatsAppConnectionModel.update(
        { deletedAt: new Date() },
        { where: previousWhere, transaction }
      );
      const row = await WhatsAppConnectionModel.create(
        {
          workspaceId,
          wabaId,
          phoneNumberId,
          displayPhoneNumber,
          verifiedName,
          oauthConnectionId,
          catalogState,
          whatsappAgentConfigurationId:
            previous?.whatsappAgentConfigurationId ?? null,
          deletedAt: null,
        },
        { transaction }
      );
      return new Ok(new this(this.model, row.get()));
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /**
   * Set (or, with null, clear) the workspace's WhatsApp Agent. The caller
   * owns who may do this and that the agent is usable (connection_service).
   */
  async setWhatsAppAgent({
    agentConfigurationId,
  }: {
    agentConfigurationId: string | null;
  }): Promise<Result<void, Error>> {
    try {
      await WhatsAppConnectionModel.update(
        { whatsappAgentConfigurationId: agentConfigurationId },
        {
          where: {
            workspaceId: this.workspaceId,
            id: this.id,
            deletedAt: null,
          },
        }
      );
      return new Ok(undefined);
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /** The workspace's live connection, or null when not connected. */
  static async fetchForWorkspace(
    auth: Authenticator
  ): Promise<WhatsAppConnectionResource | null> {
    const row = await this.model.findOne({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        deletedAt: null,
      },
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /**
   * EVERY workspace's live connection — the due-date sweep's iteration
   * source (ticket #461). The sweep is a global background scan with no
   * workspace identity; each workspace's send path re-scopes by its own
   * connection row inside the loop.
   */
  static async listAllLive(): Promise<WhatsAppConnectionResource[]> {
    const rows = await this.model.findAll({
      where: { deletedAt: null },
      // WORKSPACE_ISOLATION_BYPASS: this IS the workspace-enumerating scan
      // for the global sweep; every downstream send re-scopes by the row's
      // workspace (an Authenticator is built per workspace inside the loop).
      // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified
      dangerouslyBypassWorkspaceIsolationSecurity: true,
      order: [["id", "ASC"]],
    });
    return rows.map((row) => new this(this.model, row.get()));
  }

  /**
   * The live connection owning a Meta phone_number_id — the webhook event
   * routing lookup (phone_number_id -> workspace, the WA-2 normalized
   * events carry it on every event).
   */
  static async fetchByPhoneNumberId(
    phoneNumberId: string
  ): Promise<WhatsAppConnectionResource | null> {
    const row = await this.model.findOne({
      where: { phoneNumberId, deletedAt: null },
      // The webhook routing seam resolves the workspace FROM the
      // phone_number_id (the Meta webhook carries no workspace identity, and
      // connection rows are one-live-per-workspace, indexed on
      // phoneNumberId). Every downstream mutation re-scopes by the resolved
      // workspace.
      // WORKSPACE_ISOLATION_BYPASS: this IS the workspace-resolving lookup.
      // biome-ignore lint/plugin/noUnverifiedWorkspaceBypass: WORKSPACE_ISOLATION_BYPASS verified
      dangerouslyBypassWorkspaceIsolationSecurity: true,
    });
    return row ? new this(this.model, row.get()) : null;
  }

  /** Disconnect: soft-delete the live row. Idempotent (no live row -> no-op). */
  static async disconnectForWorkspace(
    auth: Authenticator,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<void, Error>> {
    try {
      await WhatsAppConnectionModel.update(
        { deletedAt: new Date() },
        {
          where: {
            workspaceId: auth.getNonNullableWorkspace().id,
            deletedAt: null,
          },
          transaction,
        }
      );
      return new Ok(undefined);
    } catch (err) {
      return new Err(normalizeError(err));
    }
  }

  /** Serialized shape for the workspace admin surface (BACK15). */
  serialize(): WhatsAppConnectionType {
    return {
      sId: this.sId,
      wabaId: this.wabaId,
      phoneNumberId: this.phoneNumberId,
      displayPhoneNumber: this.displayPhoneNumber,
      verifiedName: this.verifiedName,
      oauthConnectionId: this.oauthConnectionId,
      createdAt: this.createdAt.toISOString(),
      catalogState: parseCatalogState(this.catalogState),
      // The cap state is filled by the callers that have it (the admin
      // state read via getWhatsAppConnectionState); the bare serialization
      // carries null rather than forcing a count on every read.
      monthlyCap: null,
      // Likewise the WhatsApp Agent's display name (getWhatsAppConnectionState).
      whatsappAgent: null,
    };
  }

  /** Soft-delete this connection row (the BaseResource contract). */
  async delete(
    auth: Authenticator,
    { transaction }: { transaction?: Transaction } = {}
  ): Promise<Result<number, Error>> {
    const deletedCount = await WhatsAppConnectionModel.destroy({
      where: {
        workspaceId: auth.getNonNullableWorkspace().id,
        id: this.id,
      },
      transaction,
    });
    return new Ok(deletedCount);
  }
}

/**
 * The JSONB column round-trips as its stored shape; parse defensively so a
 * corrupt payload degrades to an empty list instead of breaking the admin
 * surface (GEN4 — validated with the catalog unions, no `as`).
 */
function parseCatalogState(blob: unknown): WhatsAppCatalogEntryStateType[] {
  if (!Array.isArray(blob)) {
    return [];
  }
  const entries: WhatsAppCatalogEntryStateType[] = [];
  for (const item of blob) {
    if (!isRecord(item)) {
      continue;
    }
    const name = parseCatalogName(item.name);
    const language = parseCatalogLanguage(item.language);
    const outcome = parseCatalogOutcome(item.outcome);
    if (!name || !language || !outcome) {
      continue;
    }
    entries.push({
      name,
      language,
      outcome,
      remoteId: typeof item.remoteId === "string" ? item.remoteId : null,
      errorCode: typeof item.errorCode === "number" ? item.errorCode : null,
      errorSubcode:
        typeof item.errorSubcode === "number" ? item.errorSubcode : null,
      errorMessage:
        typeof item.errorMessage === "string" ? item.errorMessage : null,
    });
  }
  return entries;
}

function isCatalogName(value: unknown): value is WhatsAppCatalogTemplateName {
  return (
    typeof value === "string" &&
    (WHATSAPP_CATALOG_TEMPLATE_NAMES as readonly string[]).includes(value)
  );
}

function isCatalogLanguage(value: unknown): value is WhatsAppCatalogLanguage {
  return (
    typeof value === "string" &&
    (WHATSAPP_CATALOG_LANGUAGES as readonly string[]).includes(value)
  );
}

function isCatalogOutcome(
  value: unknown
): value is WhatsAppCatalogEntryStateType["outcome"] {
  const outcomes: readonly string[] = ["created", "existed", "failed"];
  return typeof value === "string" && outcomes.includes(value);
}

function parseCatalogName(value: unknown): WhatsAppCatalogTemplateName | null {
  return isCatalogName(value) ? value : null;
}

function parseCatalogLanguage(value: unknown): WhatsAppCatalogLanguage | null {
  return isCatalogLanguage(value) ? value : null;
}

function parseCatalogOutcome(
  value: unknown
): WhatsAppCatalogEntryStateType["outcome"] | null {
  return isCatalogOutcome(value) ? value : null;
}

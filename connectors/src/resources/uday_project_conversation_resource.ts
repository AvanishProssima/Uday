import { UdayProjectConversationModel } from "@connectors/lib/models/uday_project";
import logger from "@connectors/logger/logger";
import { BaseResource } from "@connectors/resources/base_resource";
import type { ConnectorResource } from "@connectors/resources/connector_resource";
import type { ReadonlyAttributesType } from "@connectors/resources/storage/types";
import type { ModelId } from "@connectors/types";
import { normalizeError } from "@connectors/types";
import type { Result } from "@uday-tt/client";
import { Err, Ok } from "@uday-tt/client";
import type { Attributes, ModelStatic, Transaction } from "sequelize";

// Attributes are marked as read-only to reflect the stateless nature of our Resource.
// This design will be moved up to BaseResource once we transition away from Sequelize.

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface UdayProjectConversationResource
  extends ReadonlyAttributesType<UdayProjectConversationModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class UdayProjectConversationResource extends BaseResource<UdayProjectConversationModel> {
  static model: ModelStatic<UdayProjectConversationModel> =
    UdayProjectConversationModel;

  constructor(
    model: ModelStatic<UdayProjectConversationModel>,
    blob: Attributes<UdayProjectConversationModel>
  ) {
    super(UdayProjectConversationModel, blob);
  }

  async postFetchHook(): Promise<void> {
    return;
  }

  static async makeNew({
    connectorId,
    conversationId,
    projectId,
    sourceUpdatedAt,
    documentPartCount,
    transaction,
  }: {
    connectorId: ModelId;
    conversationId: string;
    projectId: string;
    sourceUpdatedAt: Date;
    documentPartCount: number;
    transaction?: Transaction;
  }): Promise<UdayProjectConversationResource> {
    const model = await UdayProjectConversationModel.create(
      {
        connectorId,
        conversationId,
        projectId,
        sourceUpdatedAt,
        documentPartCount,
      },
      { transaction }
    );

    return new UdayProjectConversationResource(UdayProjectConversationModel, {
      ...model.get({ plain: true }),
    });
  }

  static async fetchByConnectorIdAndConversationId(
    connectorId: ModelId,
    conversationId: string
  ): Promise<UdayProjectConversationResource | null> {
    const model = await UdayProjectConversationModel.findOne({
      where: {
        connectorId,
        conversationId,
      },
    });

    if (!model) {
      return null;
    }

    return new UdayProjectConversationResource(UdayProjectConversationModel, {
      ...model.get({ plain: true }),
    });
  }

  static async fetchByConnectorId(
    connectorId: ModelId
  ): Promise<UdayProjectConversationResource[]> {
    const models = await UdayProjectConversationModel.findAll({
      where: {
        connectorId,
      },
    });

    return models.map(
      (model) =>
        new UdayProjectConversationResource(UdayProjectConversationModel, {
          ...model.get({ plain: true }),
        })
    );
  }

  async updateLastSyncedAt(
    lastSyncedAt: Date | null,
    transaction?: Transaction
  ): Promise<Result<void, Error>> {
    try {
      await UdayProjectConversationModel.update(
        { lastSyncedAt },
        {
          where: { id: this.id },
          transaction,
        }
      );
      return new Ok(undefined);
    } catch (err) {
      logger.error(
        { connectorId: this.connectorId, error: err },
        "Error updating lastSyncedAt"
      );
      return new Err(normalizeError(err));
    }
  }

  async updateLastMessageAt(
    sourceUpdatedAt: Date,
    transaction?: Transaction
  ): Promise<Result<void, Error>> {
    try {
      await UdayProjectConversationModel.update(
        { sourceUpdatedAt },
        {
          where: { id: this.id },
          transaction,
        }
      );
      return new Ok(undefined);
    } catch (err) {
      logger.error(
        { connectorId: this.connectorId, error: err },
        "Error updating sourceUpdatedAt"
      );
      return new Err(normalizeError(err));
    }
  }

  async delete(transaction?: Transaction): Promise<Result<undefined, Error>> {
    try {
      await UdayProjectConversationModel.destroy({
        where: { id: this.id },
        transaction,
      });
      return new Ok(undefined);
    } catch (err) {
      logger.error(
        { connectorId: this.connectorId, error: err },
        "Error deleting conversation"
      );
      return new Err(normalizeError(err));
    }
  }

  static async deleteByConnector(
    connector: ConnectorResource,
    transaction?: Transaction
  ): Promise<Result<undefined, Error>> {
    await this.model.destroy({
      where: {
        connectorId: connector.id,
      },
      transaction,
    });
    return new Ok(undefined);
  }

  static async getMaxSourceUpdatedAt(
    connectorId: ModelId
  ): Promise<Date | null> {
    const model = await UdayProjectConversationModel.max<
      Date | null,
      UdayProjectConversationModel
    >("sourceUpdatedAt", {
      where: { connectorId },
    });
    return model;
  }

  toJSON(): Record<string, unknown> {
    return {
      id: this.id,
      connectorId: this.connectorId,
      conversationId: this.conversationId,
      projectId: this.projectId,
      lastSyncedAt: this.lastSyncedAt,
      sourceUpdatedAt: this.sourceUpdatedAt,
      documentPartCount: this.documentPartCount,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}

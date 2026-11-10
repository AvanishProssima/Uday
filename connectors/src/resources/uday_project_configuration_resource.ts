import { UdayProjectConfigurationModel } from "@connectors/lib/models/uday_project";
import logger from "@connectors/logger/logger";
import { BaseResource } from "@connectors/resources/base_resource";
import type { ReadonlyAttributesType } from "@connectors/resources/storage/types";
import type { ModelId } from "@connectors/types";
import { normalizeError } from "@connectors/types";
import type { Result } from "@uday-tt/client";
import { Err, Ok } from "@uday-tt/client";
import type { Attributes, ModelStatic, Transaction } from "sequelize";

// Attributes are marked as read-only to reflect the stateless nature of our Resource.
// This design will be moved up to BaseResource once we transition away from Sequelize.

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface UdayProjectConfigurationResource
  extends ReadonlyAttributesType<UdayProjectConfigurationModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class UdayProjectConfigurationResource extends BaseResource<UdayProjectConfigurationModel> {
  static model: ModelStatic<UdayProjectConfigurationModel> =
    UdayProjectConfigurationModel;

  constructor(
    model: ModelStatic<UdayProjectConfigurationModel>,
    blob: Attributes<UdayProjectConfigurationModel>
  ) {
    super(UdayProjectConfigurationModel, blob);
  }

  async postFetchHook(): Promise<void> {
    return;
  }

  static async makeNew({
    connectorId,
    projectId,
    transaction,
  }: {
    connectorId: ModelId;
    projectId: string;
    transaction: Transaction;
  }): Promise<UdayProjectConfigurationResource> {
    const model = await UdayProjectConfigurationModel.create(
      {
        connectorId,
        projectId,
      },
      { transaction }
    );

    return new UdayProjectConfigurationResource(UdayProjectConfigurationModel, {
      ...model.get({ plain: true }),
    });
  }

  static async fetchByConnectorId(
    connectorId: ModelId
  ): Promise<UdayProjectConfigurationResource | null> {
    const model = await UdayProjectConfigurationModel.findOne({
      where: {
        connectorId,
      },
    });

    if (!model) {
      return null;
    }

    return new UdayProjectConfigurationResource(UdayProjectConfigurationModel, {
      ...model.get({ plain: true }),
    });
  }

  async updateLastSyncedAt(
    lastSyncedAt: Date | null,
    transaction?: Transaction
  ): Promise<Result<void, Error>> {
    try {
      await UdayProjectConfigurationModel.update(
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

  async delete(transaction?: Transaction): Promise<Result<undefined, Error>> {
    try {
      await UdayProjectConfigurationModel.destroy({
        where: { id: this.id },
        transaction,
      });
      return new Ok(undefined);
    } catch (err) {
      logger.error(
        { connectorId: this.connectorId, error: err },
        "Error deleting configuration"
      );
      return new Err(normalizeError(err));
    }
  }

  toJSON(): Record<string, unknown> {
    return {
      id: this.id,
      connectorId: this.connectorId,
      projectId: this.projectId,
      lastSyncedAt: this.lastSyncedAt,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}

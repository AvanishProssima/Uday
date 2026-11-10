import { UdayProjectMountFileModel } from "@connectors/lib/models/uday_project";
import logger from "@connectors/logger/logger";
import { BaseResource } from "@connectors/resources/base_resource";
import type { ConnectorResource } from "@connectors/resources/connector_resource";
import type { ReadonlyAttributesType } from "@connectors/resources/storage/types";
import type { ModelId } from "@connectors/types";
import { normalizeError } from "@connectors/types";
import type { Result } from "@uday-tt/client";
import { Err, Ok } from "@uday-tt/client";
import type { Attributes, ModelStatic, Transaction } from "sequelize";

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface UdayProjectMountFileResource
  extends ReadonlyAttributesType<UdayProjectMountFileModel> {}
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class UdayProjectMountFileResource extends BaseResource<UdayProjectMountFileModel> {
  static model: ModelStatic<UdayProjectMountFileModel> =
    UdayProjectMountFileModel;

  constructor(
    model: ModelStatic<UdayProjectMountFileModel>,
    blob: Attributes<UdayProjectMountFileModel>
  ) {
    super(UdayProjectMountFileModel, blob);
  }

  async postFetchHook(): Promise<void> {
    return;
  }

  static async makeNew({
    connectorId,
    projectId,
    scopedPath,
    documentId,
    sourceUpdatedAt,
    transaction,
  }: {
    connectorId: ModelId;
    projectId: string;
    scopedPath: string;
    documentId: string;
    sourceUpdatedAt: Date;
    transaction?: Transaction;
  }): Promise<UdayProjectMountFileResource> {
    const model = await UdayProjectMountFileModel.create(
      {
        connectorId,
        projectId,
        scopedPath,
        documentId,
        sourceUpdatedAt,
      },
      { transaction }
    );

    return new UdayProjectMountFileResource(UdayProjectMountFileModel, {
      ...model.get({ plain: true }),
    });
  }

  static async fetchByConnectorId(
    connectorId: ModelId
  ): Promise<UdayProjectMountFileResource[]> {
    const models = await UdayProjectMountFileModel.findAll({
      where: { connectorId },
    });

    return models.map(
      (m) =>
        new UdayProjectMountFileResource(UdayProjectMountFileModel, {
          ...m.get({ plain: true }),
        })
    );
  }

  static async fetchByConnectorIdAndScopedPath(
    connectorId: ModelId,
    scopedPath: string
  ): Promise<UdayProjectMountFileResource | null> {
    const model = await UdayProjectMountFileModel.findOne({
      where: { connectorId, scopedPath },
    });

    if (!model) {
      return null;
    }

    return new UdayProjectMountFileResource(UdayProjectMountFileModel, {
      ...model.get({ plain: true }),
    });
  }

  static async getMaxSourceUpdatedAt(
    connectorId: ModelId
  ): Promise<Date | null> {
    return UdayProjectMountFileModel.max<
      Date | null,
      UdayProjectMountFileModel
    >("sourceUpdatedAt", {
      where: { connectorId },
    });
  }

  async updateRow({
    documentId,
    sourceUpdatedAt,
    transaction,
  }: {
    documentId: string;
    sourceUpdatedAt: Date;
    transaction?: Transaction;
  }): Promise<Result<void, Error>> {
    try {
      await UdayProjectMountFileModel.update(
        { documentId, sourceUpdatedAt },
        { where: { id: this.id }, transaction }
      );
      return new Ok(undefined);
    } catch (err) {
      logger.error(
        { connectorId: this.connectorId, error: err },
        "Error updating uday_project_mount_file"
      );
      return new Err(normalizeError(err));
    }
  }

  async delete(transaction?: Transaction): Promise<Result<undefined, Error>> {
    try {
      await UdayProjectMountFileModel.destroy({
        where: { id: this.id },
        transaction,
      });
      return new Ok(undefined);
    } catch (err) {
      logger.error(
        { connectorId: this.connectorId, error: err },
        "Error deleting uday_project_mount_file"
      );
      return new Err(normalizeError(err));
    }
  }

  static async deleteByConnector(
    connector: ConnectorResource,
    transaction?: Transaction
  ): Promise<Result<undefined, Error>> {
    await this.model.destroy({
      where: { connectorId: connector.id },
      transaction,
    });
    return new Ok(undefined);
  }

  toJSON(): Record<string, unknown> {
    return {
      id: this.id,
      connectorId: this.connectorId,
      projectId: this.projectId,
      scopedPath: this.scopedPath,
      documentId: this.documentId,
      sourceUpdatedAt: this.sourceUpdatedAt,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}

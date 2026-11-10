import { UdayProjectConfigurationModel } from "@connectors/lib/models/uday_project";
import type {
  ConnectorProviderConfigurationType,
  ConnectorProviderModelResourceMapping,
  ConnectorProviderStrategy,
  WithCreationAttributes,
} from "@connectors/resources/connector/strategy";
import type { ConnectorResource } from "@connectors/resources/connector_resource";
import { UdayProjectConfigurationResource } from "@connectors/resources/uday_project_configuration_resource";
import { UdayProjectConversationResource } from "@connectors/resources/uday_project_conversation_resource";
import { UdayProjectMountFileResource } from "@connectors/resources/uday_project_mount_file_resource";
import type { ModelId } from "@connectors/types";
import type { Transaction } from "sequelize";

export class UdayProjectConnectorStrategy
  implements ConnectorProviderStrategy<"uday_project">
{
  async makeNew(
    connectorId: ModelId,
    blob: WithCreationAttributes<UdayProjectConfigurationModel>,
    transaction: Transaction
  ): Promise<ConnectorProviderModelResourceMapping["uday_project"] | null> {
    return UdayProjectConfigurationResource.makeNew({
      connectorId,
      projectId: blob.projectId,
      transaction,
    });
  }

  async delete(
    connector: ConnectorResource,
    transaction: Transaction
  ): Promise<void> {
    await UdayProjectMountFileResource.deleteByConnector(
      connector,
      transaction
    );
    await UdayProjectConversationResource.deleteByConnector(
      connector,
      transaction
    );
    await UdayProjectConfigurationModel.destroy({
      where: { connectorId: connector.id },
      transaction,
    });
  }

  async fetchConfigurationsbyConnectorIds(): Promise<
    Record<ModelId, ConnectorProviderModelResourceMapping["uday_project"]>
  > {
    return {};
  }

  configurationJSON(): ConnectorProviderConfigurationType {
    return null;
  }
}

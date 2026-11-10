// import fs from "fs";
// import path from "path";
// import { Op } from "sequelize";

// import { ASSISTANT_BUILDER_UDAY_APP_RUN_ACTION_CONFIGURATION_DEFAULT_NAME } from "@app/components/assistant_builder/types";
// import { Authenticator } from "@app/lib/auth";
// import { AgentUdayAppRunConfiguration } from "@app/lib/models/assistant/actions/uday_app_run";
// import { AgentMCPServerConfiguration } from "@app/lib/models/assistant/actions/mcp";
// import { AgentConfiguration } from "@app/lib/models/assistant/agent";
// import { MCPServerViewResource } from "@app/lib/resources/mcp_server_view_resource";
// import { AppModel } from "@app/lib/resources/storage/models/apps";
// import { WorkspaceModel } from "@app/lib/resources/storage/models/workspace";
// import { generateRandomModelSId } from "@app/lib/resources/string_ids_server";
// import { concurrentExecutor } from "@app/lib/utils/async_utils";
// import { getInsertSQL } from "@app/lib/utils/sql_utils";
// import type Logger from "@app/logger/logger";
// import { makeScript } from "@app/scripts/helpers";
// import type { AgentStatus, ModelId } from "@app/types";

// async function findWorkspacesWithUdayAppRunConfigurations({
//   agentStatus,
// }: {
//   agentStatus: AgentStatus;
// }): Promise<ModelId[]> {
//   const udayAppRunConfigurations = await AgentUdayAppRunConfiguration.findAll({
//     attributes: ["workspaceId"],
//     include: [
//       {
//         attributes: [],
//         model: AgentConfiguration,
//         required: true,
//         where: {
//           status: agentStatus,
//         },
//       },
//     ],
//     order: [["id", "ASC"]],
//   });

//   return udayAppRunConfigurations.map((config) => config.workspaceId);
// }

// async function migrateWorkspaceUdayAppRunActions(
//   auth: Authenticator,
//   {
//     execute,
//     parentLogger,
//     agentStatus,
//   }: {
//     execute: boolean;
//     parentLogger: typeof Logger;
//     agentStatus: AgentStatus;
//   }
// ): Promise<string> {
//   const logger = parentLogger.child({
//     workspaceId: auth.getNonNullableWorkspace().sId,
//   });

//   logger.info("Starting migration of uday app run actions to MCP.");

//   const udayAppConfigs = await AgentUdayAppRunConfiguration.findAll({
//     where: {
//       workspaceId: auth.getNonNullableWorkspace().id,
//     },
//     include: [
//       {
//         attributes: [],
//         model: AgentConfiguration,
//         required: true,
//         where: {
//           status: agentStatus,
//         },
//       },
//     ],
//     order: [["id", "ASC"]],
//   });

//   if (udayAppConfigs.length === 0) {
//     return "";
//   }

//   logger.info(
//     `Found ${udayAppConfigs.length} uday app run configurations to migrate.`
//   );

//   const appIds = new Set(udayAppConfigs.map((config) => config.appId));

//   const apps = await AppModel.findAll({
//     where: {
//       workspaceId: auth.getNonNullableWorkspace().id,
//       sId: { [Op.in]: [...appIds] },
//     },
//   });

//   const appsName = apps.reduce(
//     (acc, app) => {
//       acc[app.sId] = app.name;
//       return acc;
//     },
//     {} as Record<string, string>
//   );

//   if (execute) {
//     try {
//       await MCPServerViewResource.ensureAllAutoToolsAreCreated(auth);
//     } catch (e) {
//       logger.error(
//         { error: e },
//         "Error creating MCP server views, skipping migration."
//       );
//       return "";
//     }
//   }

//   const mcpServerView =
//     await MCPServerViewResource.getMCPServerViewForAutoInternalTool(
//       auth,
//       ASSISTANT_BUILDER_UDAY_APP_RUN_ACTION_CONFIGURATION_DEFAULT_NAME
//     );
//   if (!mcpServerView) {
//     throw new Error("Run Uday App MCP server view not found.");
//   }

//   let revertSql = "";

//   await concurrentExecutor(
//     udayAppConfigs,
//     async (udayAppConfig) => {
//       if (!udayAppConfig.agentConfigurationId) {
//         logger.info(
//           { udayAppConfigurationId: udayAppConfig.id },
//           `Already an MCP uday app config, skipping.`
//         );
//         return;
//       }

//       if (execute) {
//         const mcpConfig = await AgentMCPServerConfiguration.create({
//           sId: generateRandomModelSId(),
//           agentConfigurationId: udayAppConfig.agentConfigurationId,
//           workspaceId: auth.getNonNullableWorkspace().id,
//           mcpServerViewId: mcpServerView.id,
//           internalMCPServerId: mcpServerView.mcpServerId,
//           additionalConfiguration: {},
//           timeFrame: null,
//           name: appsName[udayAppConfig.appId],
//           appId: udayAppConfig.appId,
//           singleToolDescriptionOverride: null,
//           jsonSchema: null,
//         });

//         revertSql +=
//           getInsertSQL(
//             AgentUdayAppRunConfiguration,
//             udayAppConfig.get({ plain: true })
//           ) + "\n";
//         revertSql += `UPDATE "agent_uday_app_run_configurations" SET "agentConfigurationId" = '${udayAppConfig.agentConfigurationId}', "mcpServerConfigurationId" = NULL WHERE "id" = '${udayAppConfig.id}';\n`;
//         revertSql += `DELETE FROM "agent_mcp_server_configurations" WHERE "id" = '${mcpConfig.id}';\n`;

//         await udayAppConfig.destroy();

//         logger.info(
//           {
//             udayAppConfigurationId: udayAppConfig.id,
//             mcpServerConfigurationId: mcpConfig.id,
//           },
//           `Migrated uday app config to MCP server config.`
//         );
//       } else {
//         logger.info(
//           {
//             udayAppConfigurationId: udayAppConfig.id,
//           },
//           `Would create MCP server config and migrate uday app config to it.`
//         );
//       }
//     },
//     { concurrency: 10 }
//   );

//   if (execute) {
//     logger.info(
//       `Successfully migrated ${udayAppConfigs.length} uday app configurations to MCP.`
//     );
//   } else {
//     logger.info(
//       `Would have migrated ${udayAppConfigs.length} uday app configurations to MCP.`
//     );
//   }

//   return revertSql;
// }

// makeScript(
//   {
//     workspaceId: {
//       type: "string",
//       description: "Workspace SID to migrate",
//       required: false,
//     },
//     allWorkspaces: {
//       type: "boolean",
//       description: "Migrate all workspaces with uday app run configurations",
//       required: false,
//     },
//     agentStatus: {
//       type: "string",
//       description: "Agent status to migrate",
//       required: false,
//     },
//   },
//   async (
//     { execute, workspaceId, allWorkspaces, agentStatus },
//     parentLogger
//   ) => {
//     const now = new Date().toISOString().slice(0, 16).replace(/-/g, "");

//     if (workspaceId && allWorkspaces) {
//       throw new Error(
//         "Cannot specify both workspaceId and allWorkspaces arguments."
//       );
//     }

//     let workspaces: WorkspaceModel[] = [];
//     if (workspaceId) {
//       const workspace = await WorkspaceModel.findOne({
//         where: {
//           sId: workspaceId,
//         },
//       });
//       if (!workspace) {
//         throw new Error(`Workspace with SID ${workspaceId} not found.`);
//       }
//       workspaces = [workspace];
//     } else if (allWorkspaces) {
//       const workspaceIds = await findWorkspacesWithUdayAppRunConfigurations({
//         agentStatus: agentStatus as AgentStatus,
//       });
//       workspaces = await WorkspaceModel.findAll({
//         where: {
//           id: { [Op.in]: workspaceIds },
//         },
//         order: [["id", "ASC"]],
//       });
//     } else {
//       throw new Error(
//         "Must specify either workspaceId or allWorkspaces argument."
//       );
//     }

//     const migrationDir = "migration_uday_app_run";
//     if (execute) {
//       fs.mkdirSync(migrationDir, { recursive: true });
//     }

//     let revertSql = "";
//     for (const workspace of workspaces) {
//       const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);

//       const workspaceRevertSql = await migrateWorkspaceUdayAppRunActions(auth, {
//         execute,
//         parentLogger,
//         agentStatus: agentStatus as AgentStatus,
//       });

//       if (execute) {
//         fs.writeFileSync(
//           path.join(
//             migrationDir,
//             `${now}_uday_app_run_to_mcp_revert_${workspace.sId}.sql`
//           ),
//           workspaceRevertSql
//         );
//       }
//       revertSql += workspaceRevertSql;
//     }

//     if (execute) {
//       fs.writeFileSync(
//         path.join(migrationDir, `${now}_uday_app_run_to_mcp_revert_all.sql`),
//         revertSql
//       );
//     }
//   }
// );

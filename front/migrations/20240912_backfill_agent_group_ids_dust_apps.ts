// import { groupBy, keyBy, mapValues, uniq } from "lodash";
// import { Op } from "sequelize";

// import { AgentUdayAppRunConfiguration } from "@app/lib/models/assistant/actions/uday_app_run";
// import { AgentConfiguration } from "@app/lib/models/assistant/agent";
// import { AppModel } from "@app/lib/resources/storage/models/apps";
// import { GroupSpaceModel } from "@app/lib/resources/storage/models/group_spaces";
// import { SpaceModel } from "@app/lib/resources/storage/models/spaces";
// import { makeScript } from "@app/scripts/helpers";

// makeScript({}, async ({ execute }, logger) => {
//   const allUdayAppRunConfigs = await AgentUdayAppRunConfiguration.findAll();
//   const allUdayAppModels = await AppModel.findAll({
//     where: {
//       sId: allUdayAppRunConfigs.map((config) => config.appId),
//     },
//   });
//   const allUdayAppVaults = await SpaceModel.findAll({
//     where: {
//       id: allUdayAppModels.map((app) => app.vaultId),
//     },
//   });
//   const groupSpaces = await GroupSpaceModel.findAll({
//     where: {
//       vaultId: allUdayAppVaults.map((vault) => vault.id),
//     },
//   });
//   const groupIdsByVaultId = mapValues(
//     groupBy(groupSpaces, "vaultId"),
//     (groupSpaces) => groupSpaces.map((groupVault) => groupVault.groupId)
//   );
//   const udayAppIdsByAgentConfigId = mapValues(
//     groupBy(allUdayAppRunConfigs, "agentConfigurationId"),
//     (configs) => configs.map((config) => config.appId)
//   );
//   const appByUdayAppId = keyBy(allUdayAppModels, "sId");

//   const affectedAgents = await AgentConfiguration.findAll({
//     where: {
//       id: uniq(
//         allUdayAppRunConfigs.map((config) => config.agentConfigurationId)
//       ),
//       status: {
//         [Op.not]: "draft",
//       },
//     },
//   });

//   for (const agent of affectedAgents) {
//     const udayAppIds = udayAppIdsByAgentConfigId[agent.id];
//     const vaultIds = uniq(
//       udayAppIds.map((udayAppId) => appByUdayAppId[udayAppId].vaultId)
//     );
//     const groupIds = uniq([
//       ...vaultIds.map((vaultId) => groupIdsByVaultId[vaultId]).flat(),
//       // @ts-expect-error `groupIds` was removed.
//       ...agent.groupIds,
//     ]);
//     const newGroupIds = groupIds.filter(
//       // @ts-expect-error `groupIds` was removed.
//       (groupId) => !agent.groupIds.includes(groupId)
//     );

//     if (newGroupIds.length) {
//       console.log(
//         !execute ? "[DRY RUN] " : "",
//         `Backfilling agent ${agent.sId} with new group ids: ${newGroupIds.join(", ")}`
//       );

//       if (execute) {
//         logger.info(
//           // @ts-expect-error `groupIds` was removed
//           { agentId: agent.sId, newGroupIds, prevGroupIds: agent.groupIds },
//           `Backfilling agent group IDs`
//         );
//         await agent.update({
//           // @ts-expect-error `groupIds` was removed
//           groupIds,
//         });
//       }
//     }
//   }
// });

// import config from "@app/lib/api/config";
// import { getUdayProdActionRegistry } from "@app/lib/registry";
// import { AppModel } from "@app/lib/resources/storage/models/apps";
// import { WorkspaceModel } from "@app/lib/resources/storage/models/workspace";
// import { getResourceIdFromSId } from "@app/lib/resources/string_ids";
// import { makeScript } from "@app/scripts/helpers";
//
// makeScript({}, async ({ execute }, logger) => {
//   const publicVaultSqid = config.getUdayAppsSpaceId();
//   const vaultId = getResourceIdFromSId(publicVaultSqid);
//   const udayAppsWorkspace = await WorkspaceModel.findOne({
//     where: { sId: config.getUdayAppsWorkspaceId() },
//   });
//   if (!udayAppsWorkspace) {
//     throw new Error(
//       `Could not find workspace with sId ${config.getUdayAppsWorkspaceId()}`
//     );
//   }
//   if (!vaultId) {
//     throw new Error(`Could not find vault with SQID ${publicVaultSqid}`);
//   }
//
//   for (const [
//     appName,
//     {
//       app: { appId },
//     },
//   ] of Object.entries(getUdayProdActionRegistry())) {
//     console.log(
//       execute ? "" : "[DRY RUN] ",
//       `Updating app ${appName} (sId=${appId}) in ${udayAppsWorkspace.name} workspace ` +
//         `(sId=${udayAppsWorkspace.sId}) with vaultId ${vaultId}`
//     );
//     if (execute) {
//       await AppModel.update(
//         {
//           vaultId,
//         },
//         {
//           where: {
//             sId: appId,
//             workspaceId: udayAppsWorkspace.id,
//           },
//         }
//       );
//       logger.info(
//         {
//           appName,
//           appId,
//           workspaceId: config.getUdayAppsWorkspaceId(),
//           vaultId,
//           execute,
//         },
//         "Updated app"
//       );
//     }
//   }
// });

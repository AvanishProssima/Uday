import { getBaseMountPathForWorkspace } from "@app/lib/api/files/mount_path";
import fileStorageConfig from "@app/lib/file_storage/config";
import { getContentFragmentBaseCloudStorageForWorkspace } from "@app/lib/resources/content_fragment_resource";
import { FileResource } from "@app/lib/resources/file_resource";
import logger from "@app/logger/logger";
import config from "@app/temporal/relocation/activities/config";
import type {
  CreateDataSourceProjectResult,
  DataSourceCoreIds,
} from "@app/temporal/relocation/activities/types";
import { StorageTransferService } from "@app/temporal/relocation/lib/file_storage/transfer";
import type { RegionType } from "@app/types/region";

export async function startTransferFrontPublicFiles({
  destBucket,
  destRegion,
  sourceRegion,
  workspaceId,
}: {
  destBucket: string;
  destRegion: RegionType;
  sourceRegion: RegionType;
  workspaceId: string;
}): Promise<string> {
  // D0 gate (issue #53, in-ticket decision 2026-08-19): the transfer SDK is
  // GCP-native (Storage Transfer Service jobs). On STORAGE_BACKEND=s3 it is
  // explicitly UNSUPPORTED for AWS v1 - fail loudly here rather than deep in
  // the SDK with GCP-shaped errors. The S3-native port is the recorded
  // post-cutover follow-up.
  if (fileStorageConfig.getStorageBackend() === "s3") {
    throw new Error(
      "Relocation transfer is unsupported on STORAGE_BACKEND=s3 (GCP " +
        "Storage Transfer Service SDK). This workflow must not be started " +
        "in AWS v1; the S3-native port is a recorded follow-up (issue #53)."
    );
  }

  const storageTransferService = new StorageTransferService();

  const localLogger = logger.child({
    destBucket,
    destRegion,
    path: FileResource.getBaseCloudStorageForWorkspace({ workspaceId }),
    sourceRegion,
    workspaceId,
  });

  localLogger.info(
    "[Storage Transfer] Initiating front public files transfer."
  );

  const transferResult = await storageTransferService.createTransferJob({
    destBucket,
    destPath: FileResource.getBaseCloudStorageForWorkspace({
      workspaceId,
    }),
    destRegion,
    sourceBucket: fileStorageConfig.getPublicUploadBucket(),
    sourcePath: FileResource.getBaseCloudStorageForWorkspace({
      workspaceId,
    }),
    sourceProjectId: config.getGcsSourceProjectId(),
    sourceRegion,
    workspaceId,
  });

  if (transferResult.isErr()) {
    localLogger.error(
      {
        error: transferResult.error,
      },
      "[Storage Transfer] Failed to create public files transfer job."
    );

    throw transferResult.error;
  }

  localLogger.info(
    {
      jobName: transferResult.value,
    },
    "[Storage Transfer] Public files transfer job created successfully."
  );

  return transferResult.value;
}

export async function startTransferFrontPrivateFiles({
  destBucket,
  destRegion,
  sourceRegion,
  workspaceId,
}: {
  destBucket: string;
  destRegion: RegionType;
  sourceRegion: RegionType;
  workspaceId: string;
}): Promise<string> {
  const storageTransferService = new StorageTransferService();

  const localLogger = logger.child({
    destBucket,
    destRegion,
    path: FileResource.getBaseCloudStorageForWorkspace({ workspaceId }),
    sourceRegion,
    workspaceId,
  });

  localLogger.info(
    "[Storage Transfer] Initiating front private files transfer."
  );

  // Tranfer both private files and content fragments in the same job.
  const transferResult = await storageTransferService.createTransferJob({
    destBucket,
    destRegion,
    includePrefixes: [
      FileResource.getBaseCloudStorageForWorkspace({ workspaceId }),
      getContentFragmentBaseCloudStorageForWorkspace(workspaceId),
      getBaseMountPathForWorkspace({ workspaceId }),
    ],
    sourceBucket: fileStorageConfig.getPrivateUploadsBucket(),
    sourceProjectId: config.getGcsSourceProjectId(),
    sourceRegion,
    workspaceId,
  });

  if (transferResult.isErr()) {
    localLogger.error(
      {
        error: transferResult.error,
      },
      "[Storage Transfer] Failed to create private files transfer job."
    );

    throw transferResult.error;
  }

  localLogger.info(
    {
      jobName: transferResult.value,
    },
    "[Storage Transfer] Private files transfer job created successfully."
  );

  return transferResult.value;
}

export async function isFileStorageTransferComplete({
  jobName,
}: {
  jobName: string;
}): Promise<boolean> {
  const storageTransfer = new StorageTransferService();

  const result = await storageTransfer.isTransferJobDone({
    jobName,
    sourceProjectId: config.getGcsSourceProjectId(),
  });

  if (result.isErr()) {
    throw result.error;
  }

  return result.value;
}

function makeCoreTableDestPath(
  dataSourceCoreIds: CreateDataSourceProjectResult | DataSourceCoreIds
): string {
  const { dustAPIProjectId, dustAPIDataSourceId } = dataSourceCoreIds;

  return `project-${dustAPIProjectId}/${dustAPIDataSourceId}/`;
}

export async function startTransferCoreTableFiles({
  dataSourceCoreIds,
  destBucket,
  destIds,
  destRegion,
  sourceRegion,
  workspaceId,
}: {
  dataSourceCoreIds: DataSourceCoreIds;
  destBucket: string;
  destIds: CreateDataSourceProjectResult;
  destRegion: RegionType;
  sourceRegion: RegionType;
  workspaceId: string;
}): Promise<string> {
  const storageTransferService = new StorageTransferService();

  const sourcePath = makeCoreTableDestPath(dataSourceCoreIds);

  const localLogger = logger.child({
    destBucket,
    destRegion,
    path: sourcePath,
    sourceRegion,
    workspaceId,
  });

  localLogger.info("[Storage Transfer] Initiating table files transfer.");

  const transferResult = await storageTransferService.createTransferJob({
    destBucket,
    destPath: makeCoreTableDestPath(destIds),
    destRegion,
    sourceBucket: fileStorageConfig.getDustTablesBucket(),
    sourcePath,
    sourceProjectId: config.getGcsSourceProjectId(),
    sourceRegion,
    workspaceId,
  });

  if (transferResult.isErr()) {
    localLogger.error(
      {
        error: transferResult.error,
      },
      "[Storage Transfer] Failed to create table files transfer job."
    );

    throw transferResult.error;
  }

  localLogger.info(
    {
      jobName: transferResult.value,
    },
    "[Storage Transfer] Table files transfer job created successfully."
  );

  return transferResult.value;
}

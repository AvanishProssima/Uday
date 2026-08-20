import config from "@app/lib/api/config";
import fileStorageConfig from "@app/lib/file_storage/config";
import type { RegionType } from "@app/types/region";
import { isDevelopment } from "@app/types/shared/env";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import type { StorageTransferServiceClient as StorageTransferServiceClientT } from "@google-cloud/storage-transfer";
// D0 (issue #53): the GCP Storage Transfer SDK is LAZY-LOADED — no
// module-level import survives (the relocation path is gated off on
// STORAGE_BACKEND=s3; see activities/source_region/front/file_storage.ts).
import type { google } from "@google-cloud/storage-transfer/build/protos/protos";

type ProtosGetOperationRequest =
  import("@google-cloud/storage-transfer").protos.google.longrunning.GetOperationRequest;

interface TransferConfig {
  destBucket: string;
  destPath?: string;
  destRegion: RegionType;
  includePrefixes?: string[];
  sourceBucket: string;
  sourcePath?: string;
  sourceProjectId: string;
  sourceRegion: RegionType;
  workspaceId: string;
}

export class StorageTransferService {
  private transferClientPromise: Promise<StorageTransferServiceClientT>;

  constructor() {
    // D0 gate (issue #53, amendment + gate-off decision 2026-08-19): the GCP
    // Storage Transfer SDK is the ONLY implementation this service has. On
    // STORAGE_BACKEND=s3 it is explicitly UNSUPPORTED for AWS v1 — fail
    // loudly HERE, at the service boundary, rather than deep in the SDK with
    // GCP-shaped auth errors. Every relocation entry point (public files,
    // private files, table files, transfer-status polling) funnels through
    // this constructor, so no entry point — current or future — can reach
    // the GCP SDK on s3. The S3-native port is the recorded post-cutover
    // follow-up (issue #53).
    if (fileStorageConfig.getStorageBackend() === "s3") {
      throw new Error(
        "Relocation is unsupported on STORAGE_BACKEND=s3 (GCP Storage " +
          "Transfer Service SDK). Relocation workflows must not be started " +
          "in AWS v1; the S3-native port is a recorded follow-up (issue #53)."
      );
    }

    // Only use service account in dev. In prod, we use pod annotations to set the
    // service account. Lazy-loaded: the GCP SDK is only pulled when this
    // service is actually constructed (it never is on STORAGE_BACKEND=s3 —
    // the gate above throws first, so no GCP module is ever loaded).
    const serviceAccountPath = isDevelopment()
      ? config.getServiceAccount()
      : undefined;

    this.transferClientPromise = import("@google-cloud/storage-transfer").then(
      ({ StorageTransferServiceClient }) =>
        new StorageTransferServiceClient({
          keyFilename: serviceAccountPath,
        })
    );
  }

  private async client(): Promise<StorageTransferServiceClientT> {
    return this.transferClientPromise;
  }

  async createTransferJob({
    destBucket,
    destPath,
    destRegion,
    includePrefixes,
    sourceBucket,
    sourcePath,
    sourceProjectId,
    sourceRegion,
    workspaceId,
  }: TransferConfig): Promise<Result<string, Error>> {
    const spec: google.storagetransfer.v1.ITransferSpec = {
      gcsDataSource: {
        bucketName: sourceBucket,
        path: sourcePath,
      },
      gcsDataSink: {
        bucketName: destBucket,
        path: destPath,
      },
      transferOptions: {
        overwriteObjectsAlreadyExistingInSink: false,
        overwriteWhen: "DIFFERENT",
      },
    };

    if (includePrefixes) {
      spec.objectConditions = {
        includePrefixes,
      };
    }

    const transferJob: google.storagetransfer.v1.ITransferJob = {
      description: `Migrate workspace ${workspaceId} from region ${sourceRegion} to ${destRegion}`,
      projectId: sourceProjectId,
      transferSpec: spec,
      // Schedule the transfer to start immediately.
      schedule: {
        scheduleStartDate: {
          year: new Date().getUTCFullYear(),
          month: new Date().getUTCMonth() + 1,
          day: new Date().getUTCDate(),
        },
        scheduleEndDate: {
          year: new Date().getUTCFullYear(),
          month: new Date().getUTCMonth() + 1,
          day: new Date().getUTCDate(),
        },
      },
      status: "ENABLED",
    };

    try {
      // Create and start transfer.
      const [job] = await (await this.client()).createTransferJob({
        transferJob,
      });

      if (!job.name) {
        return new Err(new Error("Failed to create transfer"));
      }

      return new Ok(job.name);
    } catch (error) {
      return new Err(new Error(`Failed to create transfer: ${error}`));
    }
  }

  async isTransferJobDone({
    jobName,
    sourceProjectId,
  }: {
    jobName: string;
    sourceProjectId: string;
  }): Promise<Result<boolean, Error>> {
    try {
      const [transferJob] = await (await this.client()).getTransferJob({
        jobName,
        projectId: sourceProjectId,
      });

      const { latestOperationName } = transferJob;

      // If no operation exists yet, transfer hasn't started.
      if (!latestOperationName) {
        return new Ok(false);
      }

      const { protos } = await import("@google-cloud/storage-transfer");
      const operationRequest: ProtosGetOperationRequest =
        new protos.google.longrunning.GetOperationRequest({
          name: latestOperationName,
        });

      // Fetch the latest operation details using the operation name.
      const [operation] = await (await this.client()).getOperation(
        operationRequest
      );

      if (operation.error) {
        return new Err(new Error(`Transfer failed: ${operation.error}`));
      }

      // Transfer is done when operation is done and there are no errors
      return new Ok(operation.done && !operation.error);
    } catch (error) {
      return new Err(new Error(`Failed to check transfer status: ${error}`));
    }
  }
}

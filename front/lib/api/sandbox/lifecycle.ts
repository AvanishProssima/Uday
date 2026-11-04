import { UdayFileSystem } from "@app/lib/api/file_system/uday_file_system";
import {
  ensurePodStateOnWake,
  setupPodStateOnColdStart,
} from "@app/lib/api/sandbox/db";
import {
  ensureSandboxEgressOnExec,
  prepareSandboxEgressBeforeMount,
} from "@app/lib/api/sandbox/egress";
import { getSandboxImage } from "@app/lib/api/sandbox/image";
import type { SandboxRuntimeOwner } from "@app/lib/api/sandbox/owner";
import { podSandboxOnlyMounts } from "@app/lib/api/sandbox/pod_mounts";
import type { Authenticator } from "@app/lib/auth";
import { ConversationSandboxAdapter } from "@app/lib/resources/conversation_sandbox_adapter";
import { PodSandboxAdapter } from "@app/lib/resources/pod_sandbox_adapter";
import type {
  EnsureSandboxResult,
  SandboxResource,
} from "@app/lib/resources/sandbox_resource";
import type { SpaceResource } from "@app/lib/resources/space_resource";
import logger from "@app/logger/logger";
import type { ConversationType } from "@app/types/assistant/conversation";
import { Ok, type Result } from "@app/types/shared/result";

const SANDBOX_RUNTIME_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export interface EnsureSandboxReadyResult {
  sandbox: SandboxResource;
  freshlyCreated: boolean;
}

type SandboxReadyConfig = {
  ensureActive: () => Promise<Result<EnsureSandboxResult, Error>>;
  getFileSystem: () => Promise<Result<UdayFileSystem, Error>>;
  runtimeOwner: SandboxRuntimeOwner;
  // Which owner policy file (`w/{wId}/sandboxes/{ownerId}.json`) this
  // sandbox's egress is scoped to. Distinct from runtimeOwner: conversations
  // inside a Pod share the Pod's policy file.
  egressPolicyOwnerId: string;
};

// /!\ All sandbox-touching tools must use the owner-specific ready helper rather than calling
// the owner adapter directly, otherwise the GCS FUSE mount and egress forwarder bring-up will be
// skipped.
async function ensureOwnerSandboxReady(
  auth: Authenticator,
  {
    ensureActive,
    getFileSystem,
    runtimeOwner,
    egressPolicyOwnerId,
  }: SandboxReadyConfig
): Promise<Result<EnsureSandboxReadyResult, Error>> {
  const ensureResult = await ensureActive();
  if (ensureResult.isErr()) {
    return ensureResult;
  }

  const { sandbox, freshlyCreated, wokeFromSleep } = ensureResult.value;

  const shouldRefreshRuntime =
    freshlyCreated ||
    wokeFromSleep ||
    !sandbox.lastRuntimeRefreshAt ||
    Date.now() - sandbox.lastRuntimeRefreshAt.getTime() >=
      SANDBOX_RUNTIME_REFRESH_INTERVAL_MS;

  if (!shouldRefreshRuntime) {
    return new Ok({ sandbox, freshlyCreated });
  }

  // Synchronous and cheap: not worth a span (it would always read ~0ms).
  const imageResult = getSandboxImage(auth);
  if (imageResult.isErr()) {
    logger.error(
      { err: imageResult.error },
      "Failed to get sandbox image for GCS mount"
    );
    return imageResult;
  }
  const image = imageResult.value;

  // Only mount on first creation. e2b preserves the FUSE mount and the
  // root-owned token server across betaPause + connect (verified empirically),
  // so on wake we just need fresh per-mount credentials in /run/uday-gcs.
  if (freshlyCreated) {
    // The image seeds /etc/uday/ca-bundle.pem with system roots, and
    // gcsfuse runs as root to storage.googleapis.com, which the in-sandbox
    // nftables ruleset never touches: every rule is scoped to the agent uid
    // (1003) and the chains default to accept, so root egress is never
    // dropped, even mid-setup. The dev-unrestricted branch tears down the
    // general table but recreates the dedicated GCS broker drop, so it's
    // safe to overlap too.
    // Egress prep can therefore run alongside the GCS mount, with egress
    // errors still taking precedence.
    const [prepResult, mountResult] = await Promise.all([
      prepareSandboxEgressBeforeMount(auth, sandbox, {
        runtimeOwner,
        egressPolicyOwnerId,
      }),
      (async () => {
        const fsResult = await getFileSystem();
        if (fsResult.isErr()) {
          return fsResult;
        }
        return fsResult.value.setupSandboxMount(sandbox, image);
      })(),
    ]);
    if (prepResult.isErr()) {
      return prepResult;
    }
    if (mountResult.isErr()) {
      return mountResult;
    }
  } else {
    const fsResult = await getFileSystem();
    const refreshResult = fsResult.isOk()
      ? await fsResult.value.refreshSandboxMount(sandbox, image)
      : fsResult;
    if (refreshResult.isErr()) {
      return refreshResult;
    }
  }

  // Pod state bring-up must run strictly AFTER the mounts (the GCS
  // arm's restore reads through the replica mount) and is awaited:
  // `invoke` awaits ensurePodSandboxReady, which is what guarantees no
  // function runs before the restore + daemon start completed. Only
  // runs for pod owners.
  if (freshlyCreated && runtimeOwner.kind === "pod") {
    const podStateResult = await setupPodStateOnColdStart(auth, sandbox, {
      image,
      podId: runtimeOwner.spaceId,
    });
    if (podStateResult.isErr()) {
      // status=running was already committed by ensureActive, and this
      // block only runs when freshlyCreated — a plain Err would make the
      // NEXT call take the warm path and happily serve a half-initialized
      // sandbox (unrestored databases, no litestream daemon). Request a
      // kill instead: ensureActive's kill-requested branch destroys and
      // recreates on the next access, re-running this setup from scratch.
      logger.error(
        { err: podStateResult.error, sandboxId: sandbox.sId },
        "Pod state cold start failed — requesting sandbox kill so the next access recreates it."
      );
      await sandbox.requestKill();
      return podStateResult;
    }
  } else if (wokeFromSleep && runtimeOwner.kind === "pod") {
    // S3 arm only (the guard inside is the capability): restart the
    // litestream daemon onto a freshly staged session so replication
    // resumes at wake instead of waiting for the pre-sleep flush. The
    // GCS arm needs nothing here — the snapshot preserves daemon, socket,
    // mounts and databases. Non-fatal: the pre-sleep flush re-runs the
    // same refresh under its don't-pause contract.
    const wakeResult = await ensurePodStateOnWake(auth, sandbox, {
      image,
      podId: runtimeOwner.spaceId,
    });
    if (wakeResult.isErr()) {
      logger.warn(
        { err: wakeResult.error, sandboxId: sandbox.sId },
        "Pod state wake refresh failed — replication recovers on the next pre-sleep flush."
      );
    }
  }

  const ensureEgressResult = await ensureSandboxEgressOnExec(auth, sandbox, {
    runtimeOwner,
    egressPolicyOwnerId,
    wokeFromSleep,
  });
  if (ensureEgressResult.isErr()) {
    return ensureEgressResult;
  }

  await sandbox.updateLastRuntimeRefreshAt(new Date());

  return new Ok({ sandbox, freshlyCreated });
}

export async function ensureConversationSandboxReady(
  auth: Authenticator,
  conversation: ConversationType
): Promise<Result<EnsureSandboxReadyResult, Error>> {
  return ensureOwnerSandboxReady(auth, {
    ensureActive: () =>
      ConversationSandboxAdapter.ensureSandboxActive(auth, conversation),
    getFileSystem: () => UdayFileSystem.forConversation(auth, conversation),
    runtimeOwner: {
      kind: "conversation",
      conversationId: conversation.sId,
    },
    // Pod network settings apply to everything running in the Pod: a
    // conversation inside a Pod uses the Pod's shared policy file, not a
    // per-conversation one.
    egressPolicyOwnerId: conversation.spaceId ?? conversation.sId,
  });
}

export async function ensurePodSandboxReady(
  auth: Authenticator,
  pod: SpaceResource
): Promise<Result<EnsureSandboxReadyResult, Error>> {
  return ensureOwnerSandboxReady(auth, {
    ensureActive: () => PodSandboxAdapter.ensureSandboxActive(auth, pod),
    getFileSystem: () =>
      UdayFileSystem.forPod(auth, pod, {
        sandboxOnlyMounts: podSandboxOnlyMounts(pod),
      }),
    runtimeOwner: {
      kind: "pod",
      spaceId: pod.sId,
    },
    egressPolicyOwnerId: pod.sId,
  });
}

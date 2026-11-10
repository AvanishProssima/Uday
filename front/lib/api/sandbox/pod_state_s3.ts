import { getPodStateBasePath } from "@app/lib/api/files/mount_path";
import {
  type RootCommand,
  rootCommand,
} from "@app/lib/api/sandbox/root_command";
import { buildAtomicStageCommand } from "@app/lib/api/sandbox/s3/staging";
import { POD_DATABASE_NAME_REGEX } from "@app/types/api/sandbox_functions";

/**
 * Pure builders for the pod-state S3 arm (E5, #25): the content staged into
 * the sandbox and the parsing of enumeration outputs. No exec, no AWS calls —
 * `db.ts` owns the flow and the sandbox commands, so the dependency stays
 * one-way (db.ts -> this module).
 *
 * Litestream v0.5.13 ground truth these shapes depend on (source-verified at
 * the tag, .scratch/e5-podstate/PLAN.md §0(c)):
 *  - the s3 replica driver is configured via `replica: {type: s3, bucket,
 *    path, region}`; the directory watcher appends `{db}.db` to `path` per
 *    discovered database, so objects land under
 *    `{statePrefix}/{db}.db/...` — exactly `getPodStateBasePath`'s layout and
 *    what `deletePodStatePrefix` recursively deletes;
 *  - credentials resolve through the aws-sdk-go-v2 default chain, so a staged
 *    shared config selecting a `credential_process = /usr/bin/cat` profile
 *    works for BOTH the daemon (env baked in the unit) and `restore` (env in
 *    argv — runuser strips the environment, the E2 precedent; only PATHS ride
 *    argv, never credential material);
 *  - `region` set explicitly skips the driver's GetBucketLocation probe.
 */

/** Uday-state-readable staging root for the litestream S3 session (E2 pattern). */
export const LITESTREAM_STAGING_ROOT = "/run/uday-litestream-state";
export const LITESTREAM_AWS_CONFIG_PATH = `${LITESTREAM_STAGING_ROOT}/aws-config`;
export const LITESTREAM_CREDS_PATH = `${LITESTREAM_STAGING_ROOT}/creds.json`;
/** Profile name inside the staged aws-config. */
export const LITESTREAM_PROFILE_NAME = "litestream";
/** The config file front rewrites for s3_pod_state sandboxes (the baked GCS default is the rollback config). */
export const LITESTREAM_CONFIG_PATH = "/etc/litestream.yml";

/**
 * The state prefix WITHOUT trailing slash — the exact shape both the
 * litestream `path:` and the session policy require (the E1 prefix validator
 * rejects trailing slashes; `getPodStateBasePath` carries one by contract).
 */
export function getPodStatePrefix({
  workspaceId,
  podId,
}: {
  workspaceId: string;
  podId: string;
}): string {
  const basePath = getPodStateBasePath({ workspaceId, podId });
  if (!basePath.endsWith("/")) {
    throw new Error(
      `getPodStateBasePath is expected to end with a slash, got: ${basePath}`
    );
  }
  return basePath.slice(0, -1);
}

/**
 * The litestream s3 replica URL for one database (restore's positional
 * argument). The `?region=` query is LOAD-BEARING on the restore path: a
 * URL-form replica carries no region, and the driver then probes
 * GetBucketLocation — an action the session policy deliberately omits
 * (region-set config is what keeps the daemon off that grant). The driver's
 * own URL-query contract applies `region` and skips the probe
 * (NewS3ReplicaClientFromConfig's query handling, v0.5.13 source).
 */
export function buildS3ReplicaUrl({
  bucket,
  statePrefix,
  name,
  region,
}: {
  bucket: string;
  statePrefix: string;
  name: string;
  region: string;
}): string {
  return `s3://${bucket}/${statePrefix}/${name}.db?region=${region}`;
}

/** The staged shared-config selecting the credential_process profile. */
export function buildLitestreamAwsConfigContent({
  region,
}: {
  region: string;
}): string {
  return (
    `[profile ${LITESTREAM_PROFILE_NAME}]\n` +
    `region = ${region}\n` +
    `credential_process = /usr/bin/cat ${LITESTREAM_CREDS_PATH}\n`
  );
}

/**
 * The /etc/litestream.yml content for s3_pod_state sandboxes. Mirrors the
 * baked GCS-default config (json logging, control socket, directory watcher
 * over the databases dir — the daemon must keep discovering databases
 * created after start) with the replica swapped to the native s3 driver.
 * No secret material: bucket/prefix/region are plain config, credentials
 * ride the staged shared config.
 */
export function buildLitestreamS3ConfigYaml({
  bucket,
  region,
  statePrefix,
}: {
  bucket: string;
  region: string;
  statePrefix: string;
}): string {
  return (
    "# Staged at runtime by front for s3_pod_state sandboxes (E5): the\n" +
    "# replica is litestream's NATIVE s3 driver — no FUSE mount in the\n" +
    "# durability path. The unit stays disabled at build and is started by\n" +
    "# front AFTER the cold-start restore, exactly like the GCS flow.\n" +
    "\n" +
    "logging:\n" +
    "  type: json\n" +
    "\n" +
    "# Control socket for the pre-sleep `litestream sync -wait` (the unit's\n" +
    "# RuntimeDirectory; unix socket paths are capped ~104 chars).\n" +
    "socket:\n" +
    "  enabled: true\n" +
    "  path: /run/litestream/litestream.sock\n" +
    "\n" +
    "# Directory watcher: databases created after daemon start are discovered\n" +
    "# and replicated within seconds. Per database, the watcher appends\n" +
    "# `{db}.db` to the replica path (the layout deletePodStatePrefix deletes).\n" +
    "dbs:\n" +
    "  - dir: /pod-state/databases\n" +
    '    pattern: "*.db"\n' +
    "    watch: true\n" +
    "    replica:\n" +
    "      type: s3\n" +
    `      bucket: ${bucket}\n` +
    `      path: ${statePrefix}\n` +
    `      region: ${region}\n`
  );
}

/** Stage the S3-replica litestream config at its fixed /etc path, uday-state-readable. */
export function buildLitestreamConfigStageCommand(): RootCommand {
  return buildAtomicStageCommand(LITESTREAM_CONFIG_PATH, "/etc", "uday-state");
}

/** Stage the litestream aws-config at its fixed path. */
export function buildLitestreamAwsConfigStageCommand(): RootCommand {
  return buildAtomicStageCommand(
    LITESTREAM_AWS_CONFIG_PATH,
    LITESTREAM_STAGING_ROOT,
    "uday-state"
  );
}

/** Stage the litestream credential_process payload at its fixed path. */
export function buildLitestreamCredsStageCommand(): RootCommand {
  return buildAtomicStageCommand(
    LITESTREAM_CREDS_PATH,
    LITESTREAM_STAGING_ROOT,
    "uday-state"
  );
}

/** Create the uday-state-owned staging root (idempotent; runs before staging). */
export function buildLitestreamStagingDirCommand(): RootCommand {
  return rootCommand.exec("/usr/bin/install", [
    "-d",
    "-o",
    "uday-state",
    "-g",
    "uday-state",
    "-m",
    "700",
    LITESTREAM_STAGING_ROOT,
  ]);
}

/**
 * Database names from a flat listing of the state prefix (whatever the
 * configured private-upload store returns — in production the S3 bucket).
 * Keys look like `{statePrefix}/{db}.db/ltx/...`; a database name is any key
 * with a conforming `{db}.db/` segment. A partial first upload (a stray
 * object under the prefix) still yields the name — restorability is decided
 * by the restore attempt with `-if-replica-exists`, never by listing.
 */
export function parseS3ReplicaDatabaseNames({
  statePrefix,
  keys,
}: {
  statePrefix: string;
  keys: string[];
}): string[] {
  const names = new Set<string>();
  for (const key of keys) {
    if (!key.startsWith(`${statePrefix}/`)) {
      continue;
    }
    const rest = key.slice(statePrefix.length + 1);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      continue;
    }
    const dir = rest.slice(0, slash);
    if (!dir.endsWith(".db")) {
      continue;
    }
    const name = dir.slice(0, -".db".length);
    if (isValidPodDatabaseName(name)) {
      names.add(name);
    }
  }
  return [...names].sort();
}

/** Sorted union of the two enumeration sources (S3 listing ∪ in-sandbox find). */
export function mergeReplicaDatabaseNames(
  s3Names: string[],
  fileNames: string[]
): string[] {
  return [...new Set([...s3Names, ...fileNames])].sort();
}

/**
 * Database name shape, shared with the GCS arm: doubles as an allowlist for
 * every enumeration source (in-sandbox find output and S3 key listings are
 * both workload-influenced), so anything not matching (dotfiles, litestream
 * sidecar dirs, hostile names) is skipped. The literal lives in
 * `@app/types/api/sandbox_functions` — the canonical the sandbox_functions
 * tool schemas validate against, mirroring the functions-runner's
 * DB_NAME_REGEX — and db.ts re-exports the validator from this module, so
 * the allowlist has exactly one definition.
 */
export { POD_DATABASE_NAME_REGEX };

export function isValidPodDatabaseName(name: string): boolean {
  return POD_DATABASE_NAME_REGEX.test(name);
}

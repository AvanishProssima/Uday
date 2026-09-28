import {
  type RootCommand,
  rootCommand,
} from "@app/lib/api/sandbox/root_command";
import type { SandboxMountSession } from "@app/lib/api/sandbox/s3/token";

/**
 * The AWS credential_process JSON E0 live-proved against mount-s3 (Version 1 shape).
 */
export function buildCredentialProcessJson(
  session: SandboxMountSession
): string {
  return JSON.stringify({
    Version: 1,
    AccessKeyId: session.accessKeyId,
    SecretAccessKey: session.secretAccessKey,
    SessionToken: session.sessionToken,
    Expiration: session.expiration.toISOString(),
  });
}

/**
 * Atomically stage a 0600 payload at `destinationPath`, reading the content
 * from stdin so it never appears in argv, shell history, or provider command
 * tracing. mktemp + cat + mv under a umask — the /run/dust-gcs token-writer
 * pattern E0 proved (scripts/e0-setup.sh). The staged file is owned by
 * `owner` (root for workload targets, dust-state for anything the
 * dust-state user must read: replica mounts and the litestream S3 sessions).
 *
 * `destinationPath` and `stagingRoot` are always host-code-constructed
 * literals — never workload-influenced.
 *
 * Shared by the S3 mount adapter (E2) and the pod-state S3 arm (E5); the
 * command bytes are pinned by both suites — do not reformat.
 */
export function buildAtomicStageCommand(
  destinationPath: string,
  stagingRoot: string,
  owner: "root" | "dust-state"
): RootCommand {
  // Join with "; " — statement separators are load-bearing. A bare-space
  // join makes every piece after the first become ARGUMENTS to `trap` (the
  // shell dies instantly under set -e, before the stdin payload arrives) —
  // caught live by the E4 battery after bash -n passed the semantically
  // broken form (syntax-check cannot catch a merge bug).
  return rootCommand.unsafeShell(
    [
      "set -euo pipefail",
      "umask 077",
      `tmp="$(/usr/bin/mktemp ${stagingRoot}/.stage.XXXXXX)"`,
      `trap '/usr/bin/rm -f -- "$tmp"' EXIT`,
      `/usr/bin/cat > "$tmp"`,
      `/usr/bin/chown ${owner}:${owner} "$tmp"`,
      `/usr/bin/chmod 600 "$tmp"`,
      `/usr/bin/mv -f -- "$tmp" ${destinationPath}`,
      "trap - EXIT",
    ].join("; "),
    `Atomically stage a ${owner}-owned 0600 payload at ${destinationPath} (mktemp + cat-from-stdin + mv, the /run/dust-gcs token-writer pattern)`
  );
}

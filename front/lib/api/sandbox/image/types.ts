// ---------------------------------------------------------------------------
// SandboxImage Id
// ---------------------------------------------------------------------------

export interface SandboxImageId {
  readonly imageName: string;
  readonly tag: string;
}

export function formatSandboxImageId(id: SandboxImageId): string {
  // E2B template IDs only allow lowercase alphanumeric characters and hyphens.
  const sanitize = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  return `${sanitize(id.imageName)}_${sanitize(id.tag)}`;
}

// ---------------------------------------------------------------------------
// Tool Names
// ---------------------------------------------------------------------------

// Hacky temporary: exported so the `dsbx` entry can be filtered out of the
// sandbox tool manifest by name when sandbox tools are off.
export const DSBX_TOOL_NAME = "dsbx";

// UID of the `agent-proxied` user that runs untrusted agent code. Egress
// enforcement (nftables redirect to dsbx forward + DNS stub) is scoped to
// this UID; every other process in the sandbox bypasses it.
export const SANDBOX_AGENT_PROXIED_UID = 1003;

// UIDs that can execute untrusted workspace or model-driven code inside the
// sandbox. Every UID in this list must be covered by the egress nftables
// ruleset, otherwise it inherits provider DNS/networking. Today this is just
// agent-proxied; if a future feature adds another untrusted UID, extend this
// list AND update egress-nftables.sh so the new UID is covered there too.
export const SANDBOX_UNTRUSTED_UIDS = [SANDBOX_AGENT_PROXIED_UID] as const;

// ---------------------------------------------------------------------------
// Tool Runtime & Profile
// ---------------------------------------------------------------------------

export const TOOL_RUNTIMES = ["system", "python", "node"] as const;
export type ToolRuntime = (typeof TOOL_RUNTIMES)[number];

export const TOOL_PROFILES = ["openai", "anthropic", "gemini"] as const;
export type ToolProfile = (typeof TOOL_PROFILES)[number];

// ---------------------------------------------------------------------------
// Tool Entry
// ---------------------------------------------------------------------------

export interface ToolEntry {
  readonly name: string;
  readonly version?: string;
  readonly description: string;
  readonly usage?: string;
  readonly returns?: string;
  readonly runtime: ToolRuntime;
  readonly isDustTool?: boolean;
  readonly profile?: ToolProfile | readonly ToolProfile[];
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export type ManifestFormat = "json" | "yaml";

export type ContentGenerator = () =>
  | Buffer
  | string
  | Map<string, Buffer | string>;

export type CopySource =
  | { readonly type: "path"; readonly path: string }
  | { readonly type: "content"; readonly getContent: ContentGenerator };

export type Operation =
  | { readonly type: "run"; readonly command: string; readonly user?: string }
  | {
      readonly type: "copy";
      readonly src: CopySource;
      readonly dest: string;
      readonly user?: string;
    }
  | { readonly type: "workdir"; readonly path: string }
  | { readonly type: "user"; readonly user: string }
  | {
      readonly type: "env";
      readonly vars: Readonly<Record<string, string>>;
    };

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export interface SandboxResources {
  readonly vcpu: number;
  readonly memoryMb: number;
  readonly diskGb?: number;
}

// ---------------------------------------------------------------------------
// Network Policy
// ---------------------------------------------------------------------------

export type NetworkMode = "allow_all" | "deny_all";

export interface NetworkPolicy {
  readonly mode: NetworkMode;
  readonly allowlist?: readonly string[];
}

// Agent commands run as agent-proxied (uid 1003) whose traffic is redirected
// by nftables to the in-sandbox egress proxy. The E2B-level allowlist covers
// services that root processes access directly (bypassing the proxy).
export const PROXY_ONLY_NETWORK_POLICY: NetworkPolicy = {
  mode: "deny_all",
  allowlist: [
    // GCS — gcsfuse mounts run as root
    "storage.googleapis.com",
    // S3 — mount-s3 mounts run as root (E4, #24): the regional endpoint in
    // both addressing forms (path-style and virtual-host <bucket>.s3.…).
    // Region pinned to the deployment's ap-southeast-2 like the egress IPs
    // below (D6 single-region); a region change is a coordinated edit here.
    // Root-direct egress only — uid-1003 traffic is redirected wholesale to
    // the forwarder, whose allowlist is separate.
    "s3.ap-southeast-2.amazonaws.com",
    "*.s3.ap-southeast-2.amazonaws.com",
    // Datadog EU — sandbox telemetry runs as root
    "http-intake.logs.datadoghq.eu",
    "api.datadoghq.eu",
    // Regional egress proxy — the forwarder (root) connects by resolved IP,
    // but E2B's domain-based allowOut needs the wildcard too.
    "*.sandbox-egress.dust.tt",
    "104.199.4.80/32", // eu.sandbox-egress.dust.tt
    "104.154.146.142/32", // us.sandbox-egress.dust.tt
    // AWS egress proxy (E6, #26): NLB with per-AZ Elastic IPs and an ACM
    // certificate for the hostname. ADDITIVE ONLY until the GCP proxy
    // decommissions (post-soak): every GCP entry above is load-bearing for
    // production sandbox egress. The two EIP /32s below are the LIVE NLB
    // node addresses (pinned 2026-09-30 at the E6 deploy, post-apply; the
    // forwarder connects by resolved IP) — the network-policy tripwire test
    // guards the shape and the GCP entries.
    "sandbox-egress.prossimatech.com",
    "13.211.13.108/32",
    "16.176.213.201/32",
  ],
};

// ---------------------------------------------------------------------------
// Tool Manifest
// ---------------------------------------------------------------------------

export interface ManifestToolEntry {
  readonly name: string;
  readonly version?: string;
  readonly description: string;
  readonly usage?: string;
  readonly returns?: string;
}

export interface ToolManifest {
  readonly version: "1.0";
  readonly tools: Readonly<
    Partial<Record<ToolRuntime, readonly ManifestToolEntry[]>>
  >;
}

// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

/**
 * Declarative tags describing what a sandbox template supports.
 * The Docker image must actually have the corresponding tooling installed. The capability tag tells
 * orchestration it is safe to attempt the feature.
 *
 * `s3fuse` (Mountpoint-for-S3) is registered on dust-base since E4 (#24),
 * alongside gcsfuse — the dual-tool transition image carries both binaries.
 * Inert in production until the file-system backend cutover constructs the
 * S3 mount adapter; capability gating remains that adapter's safety rail
 * (E2, #22).
 *
 * `s3_pod_state` (E5, #25) marks images whose pod-state replica runs on
 * litestream's native S3 driver (no FUSE in the durability path). It must
 * NOT be conflated with `s3fuse`: 1.11.0 already carried s3fuse while
 * pod-state still rode the GCS replica mount, so only this capability
 * discriminates the two pod-state arms.
 */
export type SandboxCapability = "gcsfuse" | "s3fuse" | "s3_pod_state";

// ---------------------------------------------------------------------------
// Base Image
// ---------------------------------------------------------------------------

export type BaseImage = { readonly type: "docker"; readonly imageRef: string };

import { PROXY_ONLY_NETWORK_POLICY } from "@app/lib/api/sandbox/image/types";
import { describe, expect, test } from "vitest";

// Tripwire for PROXY_ONLY_NETWORK_POLICY (E6, #26). This policy feeds E2B
// network creation for EVERY new sandbox, so a malformed edit bricks sandbox
// egress fleet-wide (the E4 allowlist P1 class). The in-sandbox forwarder
// connects to the egress proxy BY RESOLVED IP, which is why the proxy IP
// literals ride this list next to the domain forms.

// Every entry here is load-bearing for production sandbox egress; removing
// any of them without a coordinated cutover is a regression. The AWS egress
// entries are ADDITIVE until the GCP proxy decommissions (post-soak).
const REQUIRED_EXISTING_ENTRIES = [
  // GCS — gcsfuse mounts run as root
  "storage.googleapis.com",
  // S3 — mount-s3 mounts run as root (E4)
  "s3.ap-southeast-2.amazonaws.com",
  "*.s3.ap-southeast-2.amazonaws.com",
  // Datadog EU — sandbox telemetry runs as root
  "http-intake.logs.datadoghq.eu",
  "api.datadoghq.eu",
  // GCP-hosted egress proxies (serving production until the post-soak cut)
  "*.sandbox-egress.dust.tt",
  "104.199.4.80/32", // eu.sandbox-egress.dust.tt
  "104.154.146.142/32", // us.sandbox-egress.dust.tt
  // AWS-hosted egress proxy (E6) — the LIVE NLB node EIPs, pinned 2026-09-30
  // at the E6 deploy (egress.tf outputs → the deploy-time pin).
  "13.211.13.108/32",
  "16.176.213.201/32",
];

// The AWS egress proxy (E6). The NLB's per-AZ EIP /32s were pinned into the
// policy at the 2026-09-30 deploy (they are born at terraform apply, before
// the EGRESS_PROXY_HOST flip) and ride REQUIRED_EXISTING_ENTRIES above — the
// forwarder connects by resolved IP, so a dropped /32 bricks egress through
// that node exactly like a dropped GCP literal. The hostname gets its own
// assertion; the guard below pins the IP-entry set EXACTLY.
const AWS_EGRESS_HOST = "sandbox-egress.prossimatech.com";

describe("PROXY_ONLY_NETWORK_POLICY", () => {
  test("stays deny_all", () => {
    expect(PROXY_ONLY_NETWORK_POLICY.mode).toBe("deny_all");
  });

  test("keeps every load-bearing existing entry", () => {
    const allowlist = PROXY_ONLY_NETWORK_POLICY.allowlist ?? [];
    for (const entry of REQUIRED_EXISTING_ENTRIES) {
      expect(allowlist).toContain(entry);
    }
  });

  test("carries the AWS egress hostname", () => {
    const allowlist = PROXY_ONLY_NETWORK_POLICY.allowlist ?? [];
    expect(allowlist).toContain(AWS_EGRESS_HOST);
  });

  test("every IP entry is a host-scoped /32 CIDR", () => {
    const allowlist = PROXY_ONLY_NETWORK_POLICY.allowlist ?? [];
    const ipEntries = allowlist.filter((entry) =>
      /^\d+\.\d+\.\d+\.\d+/.test(entry)
    );

    // The proxy IPs must be exact-host routes: a broader CIDR here would
    // blanket-allow neighboring addresses on the provider's range.
    for (const entry of ipEntries) {
      expect(entry).toMatch(/^(\d{1,3}\.){3}\d{1,3}\/32$/);
    }
    // And the IP-entry set is pinned EXACTLY — the two GCP proxies plus the
    // two live AWS NLB EIPs (pinned 2026-09-30). A removal bricks the
    // affected node's egress (the forwarder connects by resolved IP); an
    // unguarded addition would silently widen the policy. Adding an entry
    // is a deliberate edit here, as any allowlist change should be.
    expect([...ipEntries].sort()).toEqual(
      [
        "104.154.146.142/32", // us.sandbox-egress.dust.tt (GCP)
        "104.199.4.80/32", // eu.sandbox-egress.dust.tt (GCP)
        "13.211.13.108/32", // AWS NLB node (E6)
        "16.176.213.201/32", // AWS NLB node (E6)
      ].sort()
    );
  });
});

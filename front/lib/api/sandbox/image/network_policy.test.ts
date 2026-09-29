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
];

// The AWS egress proxy hostname (E6). The NLB's per-AZ EIP /32s are pinned
// in at deploy time (they are born at terraform apply, before the
// EGRESS_PROXY_HOST flip); this assertion covers the hostname leg and the
// shape guard below covers every IP entry including the pinned ones.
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
    // And the three proxies must be represented by IP literals at all
    // (two GCP + the pinned AWS EIPs once the deploy-time pin lands).
    expect(ipEntries.length).toBeGreaterThanOrEqual(2);
  });
});

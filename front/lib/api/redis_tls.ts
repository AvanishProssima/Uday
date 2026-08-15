import { readFileSync } from "node:fs";

// TLS trust options for node-redis v4 `createClient({ socket })`.
//
// node-redis v4 enables TLS purely from the `rediss://` URI scheme, but it
// defaults to rejectUnauthorized=true — and ElastiCache certificates chain
// to the Amazon ElastiCache CA, which is NOT in Node's default trust store.
// Without one of these options, every command against an ElastiCache
// rediss:// endpoint fails at handshake (cert verification), even though
// encryption itself succeeds. Same class as the C1 RDS sslmode/CA gotcha.
//
// The options go directly on `socket` (node-redis v4 SocketOptions extends
// tls.ConnectionOptions); they are ignored for plain `redis://` URIs, so it
// is always safe to pass them — local dev (bare redis://, vars unset) gets
// `undefined` and stays untouched.
//
// Env vars (optional, consumed via config getters in front and process.env
// in connectors):
// - REDIS_TLS_CA: path to a CA bundle file, or the inline PEM itself
//   (detected by the -----BEGIN marker — the SERVICE_ACCOUNT path-or-JSON
//   pattern). Use the Amazon ElastiCache CA bundle for ElastiCache.
// - REDIS_REJECT_UNAUTHORIZED: "false" disables certificate verification
//   (encryption still on). Escape hatch for the CA-bundle-unavailable case;
//   prefer REDIS_TLS_CA.

export interface RedisTlsSocketOptions {
  ca?: string;
  rejectUnauthorized?: false;
}

export function resolveRedisTlsSocketOptions({
  ca,
  rejectUnauthorized,
}: {
  ca?: string;
  rejectUnauthorized?: string;
}): RedisTlsSocketOptions | undefined {
  const options: RedisTlsSocketOptions = {};

  if (ca) {
    options.ca = ca.includes("-----BEGIN") ? ca : readFileSync(ca, "utf8");
  }

  if (rejectUnauthorized === "false") {
    options.rejectUnauthorized = false;
  }

  return Object.keys(options).length > 0 ? options : undefined;
}

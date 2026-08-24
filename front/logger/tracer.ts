import config from "@app/lib/api/config";
import { isDevelopment } from "@app/types/shared/env";
import type { Span as DDSpan, Tracer as DDTracer } from "dd-trace";

/**
 * Minimal tracer interface matching the dd-trace API surface we actually use.
 * The noop implementation is used in development AND wherever no Datadog API
 * key is configured (dd-trace initializes its exporters unconditionally).
 */
interface TracerLike {
  scope(): { active(): SpanLike | null };
  trace<T>(name: string, fn: (span?: SpanLike) => T): T;
  trace<T>(
    name: string,
    options: Record<string, unknown>,
    fn: (span?: SpanLike | null) => T
  ): T;
  setUser(user: Record<string, string | undefined>): void;
  use(plugin: string, config: Record<string, unknown>): void;
}

interface SpanLike {
  setTag(key: string, value: unknown): SpanLike;
  setOperationName(name: string): SpanLike;
}

// biome-ignore lint/correctness/noUnusedVariables: ignored using `--suppress`
const noopSpan: SpanLike = {
  setTag() {
    return noopSpan;
  },
  setOperationName() {
    return noopSpan;
  },
};

const noopTracer: TracerLike = {
  scope() {
    return {
      active(): SpanLike | null {
        return null;
      },
    };
  },
  trace<T>(
    _name: string,
    fnOrOpts: ((span?: SpanLike) => T) | Record<string, unknown>,
    maybeFn?: (span?: SpanLike | null) => T
  ): T {
    const fn = typeof fnOrOpts === "function" ? fnOrOpts : maybeFn!;
    return fn(null as unknown as SpanLike);
  },
  setUser() {},
  use() {},
};

let tracer: TracerLike;

// dd-trace initializes its exporters (agent on localhost:8125 by default)
// even without an API key — per-process overhead and log noise wherever no
// Datadog agent exists (ECS tasks, local dev). The real tracer loads only
// when a key is configured; everything else gets the noop.
if (isDevelopment() || !config.getOptionalDatadogApiKey()) {
  tracer = noopTracer;
} else {
  // Side-effect import ensures dd-trace/init is available at runtime.
  // See: https://github.com/DataDog/dd-trace-js/issues/4003
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("dd-trace");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  tracer = require("dd-trace").default as TracerLike;
}

export type { DDSpan as Span, DDTracer as Tracer, SpanLike };
export { tracer };
export default tracer;

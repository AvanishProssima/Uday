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

let tracerInstance: TracerLike | null = null;

// dd-trace initializes its exporters (agent on localhost:8125 by default)
// even without an API key — per-process overhead and log noise wherever no
// Datadog agent exists (ECS tasks, local dev). The real tracer loads only
// when a key is configured; everything else gets the noop.
//
// Resolved LAZILY (first use), never at module scope: this module sits in
// the import graph of most test files, many of which vi.mock
// @app/lib/api/config with a partial surface (no getOptionalDatadogApiKey) —
// a module-scope call crashed those suites at import time (front CI red on
// main since a3ae1c8, 2026-08-24). The optional call also degrades to the
// noop tracer if the method is ever absent rather than crashing the process.
function resolveTracer(): TracerLike {
  if (tracerInstance === null) {
    if (isDevelopment() || !config.getOptionalDatadogApiKey?.()) {
      tracerInstance = noopTracer;
    } else {
      // Side-effect import ensures dd-trace/init is available at runtime.
      // See: https://github.com/DataDog/dd-trace-js/issues/4003
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      tracerInstance = require("dd-trace").default as TracerLike;
    }
  }
  return tracerInstance;
}

// Proxy placeholder target is never read — the handler intercepts every
// property access and forwards to the lazily resolved tracer.
const tracer: TracerLike = new Proxy({} as TracerLike, {
  get(_target, property) {
    const value = resolveTracer()[property as keyof TracerLike];
    return typeof value === "function" ? value.bind(resolveTracer()) : value;
  },
});

export type { DDSpan as Span, DDTracer as Tracer, SpanLike };
export { tracer };
export default tracer;

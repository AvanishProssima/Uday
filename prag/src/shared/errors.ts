/**
 * CODING_RULES [ERR2]: never cast a caught value with `err as Error` — JS allows
 * throwing anything, so the cast may be invalid and hide errors from the logs.
 * normalizeError checks the caught value and always returns a valid Error.
 *
 * Mirrors the monorepo contract (front/types/shared/utils/error_utils.ts):
 * `Error` instances come back untouched (identity, stack, name, and custom
 * properties preserved — the cause chain lives on `err.cause` and pino's
 * serializer renders it); non-Error values are wrapped. errorToString is the
 * text renderer for call sites that want a flattened cause chain
 * (`message\n- Cause: <cause>`); hardenings over the original: WeakSet cycle
 * guard, depth bound, and a non-serializable fallback.
 */

// Bound the cause walk; real chains are < 5 deep.
const MAX_CAUSE_DEPTH = 10;

export function errorToString(
  error: unknown,
  depth = 0,
  visited = new WeakSet<Error>()
): string {
  if (error instanceof Error) {
    visited.add(error);
    const causeValue = "cause" in error ? error.cause : undefined;
    const cause =
      causeValue !== undefined &&
      depth < MAX_CAUSE_DEPTH &&
      !(causeValue instanceof Error && visited.has(causeValue))
        ? `\n- Cause: ${errorToString(causeValue, depth + 1, visited)}`
        : null;
    return `${error.message}${cause ?? ""}`;
  }
  try {
    return typeof error === "string" ? error : JSON.stringify(error);
  } catch {
    return "Non-serializable thrown value";
  }
}

export function normalizeError(err: unknown): Error {
  if (err instanceof Error) {
    return err;
  }
  return new Error(errorToString(err));
}

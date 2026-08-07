/**
 * Provider-neutral object-storage error model.
 *
 * Backends surface failures through {@link StorageAPIError}, which carries an
 * HTTP-style numeric `code`. The narrow predicates below let call sites branch
 * on not-found / precondition-failed without depending on a specific SDK's
 * error shape: GCS errors are detected via the `code` field, S3 SDK errors via
 * their `name` ("NoSuchKey" / "NotFound").
 */
export class StorageAPIError {
  code?: number;
}

// Type guard: narrows to an object carrying a string-valued `name`. Used by
// the S3 SDK `name`-based branches below so the field access stays sound
// without an `as` cast.
function hasStringName(error: unknown): error is { name: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof error.name === "string"
  );
}

/**
 * Returns true if `error` is an object carrying a numeric HTTP-style `code`.
 */
export function isStorageApiError(error: unknown): error is StorageAPIError {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number"
  );
}

/**
 * Returns true if `error` is a not-found condition.
 *
 * Two shapes are accepted:
 * - a {@link StorageAPIError} with `code === 404` (the GCS path), or
 * - an object whose `name` is `"NoSuchKey"` / `"NotFound"` (the S3 SDK path).
 */
export function isStorageNotFound(error: unknown): error is StorageAPIError {
  if (isStorageApiError(error) && error.code === 404) {
    return true;
  }

  // S3 SDK errors carry a `name` (e.g. "NoSuchKey", "NotFound") rather than a
  // numeric code. `hasStringName` narrows `error` once so both literals are
  // checked against the same typed value (the previous `||` chain re-checked
  // `typeof error === "object"` and could short-circuit across the operands).
  if (hasStringName(error)) {
    return error.name === "NoSuchKey" || error.name === "NotFound";
  }

  return false;
}

/**
 * Returns true if `error` is a precondition-failed condition (HTTP 412).
 *
 * Used by callers that rely on `ifGenerationMatch` create-only semantics.
 */
export function isStoragePreconditionFailed(
  error: unknown
): error is StorageAPIError {
  return isStorageApiError(error) && error.code === 412;
}

// ---------------------------------------------------------------------------
// Backward-compatibility aliases.
//
// The historical names are kept so existing imports keep compiling; new code
// should use the `Storage*` names above.
// ---------------------------------------------------------------------------

/**
 * @deprecated Use {@link StorageAPIError} instead. Kept for backward
 * compatibility with existing imports.
 */
export type GCSAPIError = StorageAPIError;

/**
 * @deprecated Use {@link isStorageNotFound} instead. Kept for backward
 * compatibility with existing imports.
 */
export const isGCSNotFoundError = isStorageNotFound;

/**
 * @deprecated Use {@link isStoragePreconditionFailed} instead. Kept for
 * backward compatibility with existing imports.
 */
export const isGCSPreconditionFailedError = isStoragePreconditionFailed;

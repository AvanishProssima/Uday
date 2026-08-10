import { frameContentType } from "@app/types/files";

/**
 * Shared content-type classification used by both storage backends (GCS and
 * S3) to decide whether a fetched object is text-based and should therefore
 * have null bytes stripped before being returned as a string.
 *
 * This is the single source of truth for that rule: it previously existed as
 * two byte-for-byte identical private methods (`GCSStorageBackend` and
 * `S3StorageBackend`), which drifted silently if one was edited without the
 * other. Keeping it here means a future change applies to both backends at
 * once, so GCS and S3 behave identically for the same content type.
 *
 * Behavior (preserved exactly from the original implementations):
 * - an absent/empty content type is treated as text (returns true), and
 * - a content type starting with any of {@link TEXT_CONTENT_TYPE_PREFIXES} is
 *   text; everything else (e.g. images, PDFs, octet-stream) is not.
 */
const TEXT_CONTENT_TYPE_PREFIXES = [
  frameContentType,
  "text/",
  "application/json",
  "application/xml",
  "image/svg+xml",
] as const;

export function isTextBasedStorageContentType(contentType?: string): boolean {
  if (!contentType) {
    return true;
  }

  return TEXT_CONTENT_TYPE_PREFIXES.some((type) =>
    contentType.startsWith(type)
  );
}

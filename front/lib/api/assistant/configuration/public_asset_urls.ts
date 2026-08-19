/**
 * Pure helpers for resolving the storage object key behind an avatar URL.
 *
 * C7 / the S3 cutover (issue #50) made the platform produce public-delivery
 * URLs in several shapes, and agent avatar upsert validation must resolve all
 * of them back to the object in the public-upload bucket:
 *
 * - GCS-native: `https://storage.googleapis.com/<bucket>/files%2Fw%2F<ws>%2F<file>%2Fpublic`
 *   — the native GCS `publicUrl()` percent-encodes the WHOLE key, so it rides
 *   as a single path segment after the bucket name.
 * - Custom domain / CloudFront over S3: `https://cdn.example.com/files/w/<ws>/<file>/public`
 *   — `S3_PUBLIC_BASE_URL`-derived URLs preserve the `/` separators.
 * - Signed URLs of either form (the C7 fallback) append a query string
 *   (`?X-Amz-...` / `?X-Goog-...`) that must not leak into the key.
 */

/**
 * Extracts the public-upload-bucket object key from a picture URL, across all
 * the forms above. Returns null when the URL is not parseable / has no path.
 *
 * Host-agnostic on purpose: the validation gate this feeds ("the key exists
 * in the public bucket and is an image") is the same trust model the previous
 * last-segment heuristic had — it has never been a host allow-list.
 */
export function extractPublicUploadObjectKey(
  pictureUrl: string
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(pictureUrl);
  } catch {
    return null;
  }

  // decodeURIComponent throws on malformed percent-encoding (a lone "%"); a
  // raw segment is still a usable best-effort key fragment.
  const segments = parsed.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  if (segments.length === 0) {
    return null;
  }

  // Avatar object keys always start with "files/w/"
  // (FileResource.getBaseCloudStorageForWorkspace). Custom-domain/CloudFront
  // URLs preserve the slashes, so the whole pathname is the key; GCS-native
  // URLs carry the key as one fully-encoded segment after the bucket name.
  if (segments[0] === "files") {
    return segments.join("/");
  }

  // GCS-native (bucket first, encoded key second) and legacy/foreign shapes:
  // the last segment — for GCS URLs that segment IS the whole key, matching
  // the pre-S3 behavior exactly.
  return segments[segments.length - 1] ?? null;
}

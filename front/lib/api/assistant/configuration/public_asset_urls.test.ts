import { describe, expect, it } from "vitest";

import { extractPublicUploadObjectKey } from "@app/lib/api/assistant/configuration/public_asset_urls";

describe("extractPublicUploadObjectKey", () => {
  // The avatar key shape: files/w/<workspaceId>/<fileId>/public.
  const KEY = "files/w/wsid123/file456/public";

  it("resolves GCS-native URLs (whole key as one encoded segment after the bucket)", () => {
    const url = `https://storage.googleapis.com/dust-prod-uploads/${encodeURIComponent(
      KEY
    )}`;
    expect(extractPublicUploadObjectKey(url)).toBe(KEY);
  });

  it("resolves GCS-native URLs with encoded characters in the key", () => {
    const key = "files/w/wsid123/file 456/public";
    const url = `https://storage.googleapis.com/dust-prod-uploads/${encodeURIComponent(
      key
    )}`;
    expect(extractPublicUploadObjectKey(url)).toBe(key);
  });

  it("resolves CloudFront / custom-domain URLs (slashes preserved)", () => {
    expect(
      extractPublicUploadObjectKey(`https://cdn.example.com/${KEY}`)
    ).toBe(KEY);
  });

  it("resolves presigned S3 URLs (query string must not leak into the key)", () => {
    const url =
      `https://bucket.s3.ap-southeast-2.amazonaws.com/${KEY}` +
      "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc123";
    expect(extractPublicUploadObjectKey(url)).toBe(KEY);
  });

  it("resolves signed GCS URLs (encoded segment + query string)", () => {
    const url =
      `https://storage.googleapis.com/dust-prod-uploads/${encodeURIComponent(
        KEY
      )}` + "?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=abc123";
    expect(extractPublicUploadObjectKey(url)).toBe(KEY);
  });

  it("falls back to the last segment for foreign hosts (pre-S3 behavior)", () => {
    // The previous heuristic: last raw segment, decoded. A foreign URL whose
    // last segment encodes a full GCS-style key still resolves to that key.
    const url = `https://example.com/${encodeURIComponent(KEY)}`;
    expect(extractPublicUploadObjectKey(url)).toBe(KEY);
  });

  it("returns null for URLs with no path", () => {
    expect(extractPublicUploadObjectKey("https://example.com")).toBeNull();
    expect(extractPublicUploadObjectKey("https://example.com/")).toBeNull();
  });

  it("returns null for unparseable input", () => {
    expect(extractPublicUploadObjectKey("not a url")).toBeNull();
    expect(extractPublicUploadObjectKey("")).toBeNull();
  });

  it("keeps a raw best-effort segment on malformed percent-encoding", () => {
    // A lone "%" throws in decodeURIComponent; the segment must survive raw.
    expect(extractPublicUploadObjectKey("https://example.com/100%.png")).toBe(
      "100%.png"
    );
  });
});

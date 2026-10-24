import { frameContentType } from "@app/types/files";
import { describe, expect, it } from "vitest";

import { isTextBasedStorageContentType } from "./content_type";

// Unit tests for the shared content-type classification used by both storage
// backends (GCS + S3). This is the single place the rule lives, so the cases
// below pin the behavior both backends rely on (whether to strip null bytes
// from a fetched object). See content_type.ts.

describe("isTextBasedStorageContentType", () => {
  it("treats an absent/empty content type as text (returns true)", () => {
    expect(isTextBasedStorageContentType(undefined)).toBe(true);
    expect(isTextBasedStorageContentType("")).toBe(true);
  });

  it("classifies plain text content types as text", () => {
    expect(isTextBasedStorageContentType("text/plain")).toBe(true);
    expect(isTextBasedStorageContentType("text/csv")).toBe(true);
    expect(isTextBasedStorageContentType("text/markdown")).toBe(true);
    expect(isTextBasedStorageContentType("text/html; charset=utf-8")).toBe(
      true
    );
  });

  it("classifies JSON as text", () => {
    expect(isTextBasedStorageContentType("application/json")).toBe(true);
    // charset-suffixed variants still match the prefix.
    expect(
      isTextBasedStorageContentType("application/json; charset=utf-8")
    ).toBe(true);
  });

  it("classifies XML as text", () => {
    expect(isTextBasedStorageContentType("application/xml")).toBe(true);
    expect(
      isTextBasedStorageContentType("application/xml; charset=us-ascii")
    ).toBe(true);
  });

  it("classifies SVG as text", () => {
    expect(isTextBasedStorageContentType("image/svg+xml")).toBe(true);
  });

  it("classifies the Uday Frame content type as text", () => {
    expect(isTextBasedStorageContentType(frameContentType)).toBe(true);
    expect(isTextBasedStorageContentType("application/vnd.uday.frame")).toBe(
      true
    );
  });

  it("classifies binary content types as non-text", () => {
    expect(isTextBasedStorageContentType("application/octet-stream")).toBe(
      false
    );
    expect(isTextBasedStorageContentType("image/png")).toBe(false);
    expect(isTextBasedStorageContentType("image/jpeg")).toBe(false);
    expect(isTextBasedStorageContentType("application/pdf")).toBe(false);
    expect(isTextBasedStorageContentType("video/mp4")).toBe(false);
    expect(isTextBasedStorageContentType("application/zip")).toBe(false);
  });

  it("classifies an unknown content type as non-text", () => {
    expect(isTextBasedStorageContentType("application/x-something-new")).toBe(
      false
    );
  });
});

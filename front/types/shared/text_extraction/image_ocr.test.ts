import { describe, expect, test } from "vitest";
import {
  isOcrEligibleImageContentType,
  isTextExtractionSupportedContentType,
} from "./index";

// The OCR-eligibility predicate is the files__extract_text gate for raster
// images (#531 follow-up). It must stay disjoint from the shared ingestion
// list: the enableOcr:false consumers (Drive/Jira/Microsoft attachment
// readers) rely on that list excluding images — extending it there would
// trade an honest "unsupported" error for silently empty text.
describe("isOcrEligibleImageContentType", () => {
  test("accepts the raster types the Tika server can OCR", () => {
    for (const ct of [
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/bmp",
    ]) {
      expect(isOcrEligibleImageContentType(ct)).toBe(true);
    }
  });

  test("rejects vector/icon images and non-images", () => {
    for (const ct of [
      "image/svg+xml",
      "image/x-icon",
      "image/tiff",
      "application/pdf",
      "text/plain",
    ]) {
      expect(isOcrEligibleImageContentType(ct)).toBe(false);
    }
  });

  test("stays disjoint from the shared supported list", () => {
    // Disjointness tripwire: the shared list must never grow an image type
    // without a conscious decision, or the enableOcr:false ingestion paths
    // silently emit empty text for OCR-able images.
    for (const ct of [
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
      "image/bmp",
    ]) {
      expect(isTextExtractionSupportedContentType(ct)).toBe(false);
    }
  });
});

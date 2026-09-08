import { Readable } from "stream";
import { vi } from "vitest";

/**
 * Mock for @app/types/shared/text_extraction. Globally registered in
 * vite.setup.ts, which calls mockTextExtraction().
 *
 * Follows the fileStorageMock pattern: a singleton whose state survives the
 * vi.mock hoisting, so tests control the extraction output through
 * textExtractionMock.setOutputChunks(...) and reset it in beforeEach.
 */
class TextExtractionMock {
  private _outputChunks: string[] = ["mock extracted text"];

  /**
   * Controls what the mocked fromStream emits. Empty strings exercise the
   * zero-text extraction path (#173/#176/#177).
   */
  setOutputChunks(chunks: string[]): void {
    this._outputChunks = chunks;
  }

  reset(): void {
    this._outputChunks = ["mock extracted text"];
  }

  mock(): {
    isTextExtractionSupportedContentType: ReturnType<typeof vi.fn>;
    TextExtraction: new (
      url: string,
      options: { enableOcr: boolean; logger: unknown }
    ) => {
      fromStream: (
        fileStream: Readable,
        contentType: string
      ) => Promise<Readable>;
    };
  } {
    const mock = this;
    class MockTextExtraction {
      constructor(
        _url: string,
        _options: { enableOcr: boolean; logger: unknown }
      ) {}

      async fromStream(
        _fileStream: Readable,
        _contentType: string
      ): Promise<Readable> {
        return Readable.from(mock._outputChunks);
      }
    }
    return {
      isTextExtractionSupportedContentType: vi.fn().mockReturnValue(true),
      TextExtraction: MockTextExtraction,
    };
  }
}

export const textExtractionMock = new TextExtractionMock();

/**
 * Globally registered in vite.setup.ts. Returns a dummy plain-text stream
 * from `fromStream`; per-test control via textExtractionMock.
 */
export function mockTextExtraction() {
  return textExtractionMock.mock();
}

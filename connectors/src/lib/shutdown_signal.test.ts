import { describe, expect, it } from "vitest";

import { isInShutdown, markShuttingDown } from "./shutdown_signal";

describe("shutdown_signal (D3 #138 drain flag)", () => {
  it("answers not-in-shutdown before the mark, in-shutdown after it (process-scoped one-way flag)", () => {
    // The flag is process-global and one-way by design (SIGTERM is
    // process-scoped); a clean process runs this test pre-mark.
    expect(isInShutdown()).toBe(false);
    markShuttingDown();
    expect(isInShutdown()).toBe(true);
  });
});

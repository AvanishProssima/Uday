import { describe, expect, it } from "vitest";

import { errorToString, normalizeError } from "../../src/shared/errors.js";

describe("errorToString", () => {
  it("renders a bare error message", () => {
    expect(errorToString(new Error("boom"))).toBe("boom");
  });

  it("renders the cause chain depth-first", () => {
    const root = new Error("root");
    const mid = new Error("mid", { cause: root });
    const top = new Error("top", { cause: mid });
    expect(errorToString(top)).toBe("top\n- Cause: mid\n- Cause: root");
  });

  it("terminates on a self-referencing cause chain", () => {
    const loop: Error & { cause?: unknown } = new Error("loop");
    loop.cause = loop;
    expect(errorToString(loop)).toBe("loop");
  });

  it("renders non-Error thrown values", () => {
    expect(errorToString("plain")).toBe("plain");
    expect(errorToString({ code: 42 })).toBe('{"code":42}');
  });

  it("survives non-serializable thrown values", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(errorToString(circular)).toBe("Non-serializable thrown value");
  });
});

describe("normalizeError", () => {
  it("returns Error instances untouched (identity, props, stack)", () => {
    const err = new Error("write failed", { cause: new Error("disk full") });
    expect(normalizeError(err)).toBe(err);
  });

  it("wraps thrown strings and objects", () => {
    expect(normalizeError("boom").message).toBe("boom");
    expect(normalizeError({ code: 42 }).message).toBe('{"code":42}');
  });

  it("survives non-serializable thrown values", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(normalizeError(circular).message).toBe(
      "Non-serializable thrown value"
    );
  });
});

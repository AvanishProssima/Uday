import { describe, expect, it } from "vitest";

import { Err, Ok, type Result } from "../../src/shared/result.js";

function divide(numerator: number, denominator: number): Result<number, Error> {
  if (denominator === 0) {
    return new Err(new Error("Cannot divide by zero"));
  }
  return new Ok(numerator / denominator);
}

describe("Result", () => {
  it("Ok carries the value and reports isOk", () => {
    const result = divide(10, 2);
    expect(result.isOk()).toBe(true);
    expect(result.isErr()).toBe(false);
    if (result.isOk()) {
      expect(result.value).toBe(5);
    }
  });

  it("Err carries the error and reports isErr", () => {
    const result = divide(10, 0);
    expect(result.isErr()).toBe(true);
    expect(result.isOk()).toBe(false);
    if (result.isErr()) {
      expect(result.error.message).toBe("Cannot divide by zero");
    }
  });
});

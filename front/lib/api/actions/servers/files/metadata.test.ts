import { LIST_SCOPE_SCHEMA } from "@app/lib/api/actions/servers/files/metadata";
import { describe, expect, it } from "vitest";

describe("LIST_SCOPE_SCHEMA (JSON-string arg tolerance)", () => {
  it("accepts a proper scope object", () => {
    expect(LIST_SCOPE_SCHEMA.parse({ type: "conversation" })).toEqual({
      type: "conversation",
    });
  });

  it("accepts a JSON-encoded string (weak models stringify nested args)", () => {
    expect(LIST_SCOPE_SCHEMA.parse('{"type":"pod","pod_id":"p1"}')).toEqual({
      type: "pod",
      pod_id: "p1",
    });
  });

  it("still rejects non-JSON strings", () => {
    expect(() => LIST_SCOPE_SCHEMA.parse("conversation")).toThrow();
  });

  it("still rejects wrong shapes", () => {
    expect(() => LIST_SCOPE_SCHEMA.parse({ type: "nope" })).toThrow();
  });
});

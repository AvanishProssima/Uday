import { POD_MANAGER_TOOLS_METADATA } from "@app/lib/api/actions/servers/pod_manager/metadata";
import { describe, expect, it } from "vitest";

// Live failure class (2026-11-04, conversation 283): models fabricated
// dustPod uris (workspace name in the workspace slot) and burned retries on
// bare -32602s. Every tool exposing a dustPod parameter must teach the
// contract in its schema description.
describe("pod_manager tool metadata", () => {
  it("teaches every dustPod parameter the uri contract", () => {
    let checked = 0;
    for (const tool of POD_MANAGER_TOOLS_METADATA) {
      if (!("dustPod" in tool.schema)) {
        continue;
      }
      const dustPod = tool.schema.dustPod;
      checked += 1;
      expect(dustPod.description, `tool ${tool.name}`).toContain(
        "never construct"
      );
      expect(dustPod.description, `tool ${tool.name}`).toContain(
        "conversation's Pod"
      );
      expect(dustPod.description, `tool ${tool.name}`).toContain("list_pods");
    }
    // Guard against the metadata dropping the parameter entirely.
    expect(checked).toBeGreaterThanOrEqual(13);
  });
});

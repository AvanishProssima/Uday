import { POD_MANAGER_TOOLS_METADATA } from "@app/lib/api/actions/servers/pod_manager/metadata";
import { describe, expect, it } from "vitest";

// Live failure class (2026-11-04, conversation 283): models fabricated
// udayPod uris (workspace name in the workspace slot) and burned retries on
// bare -32602s. Every tool exposing a udayPod parameter must teach the
// contract in its schema description.
describe("pod_manager tool metadata", () => {
  it("teaches every udayPod parameter the uri contract", () => {
    let checked = 0;
    for (const tool of POD_MANAGER_TOOLS_METADATA) {
      if (!("udayPod" in tool.schema)) {
        continue;
      }
      const udayPod = tool.schema.udayPod;
      checked += 1;
      expect(udayPod.description, `tool ${tool.name}`).toContain(
        "never construct"
      );
      expect(udayPod.description, `tool ${tool.name}`).toContain(
        "conversation's Pod"
      );
      expect(udayPod.description, `tool ${tool.name}`).toContain("list_pods");
    }
    // Guard against the metadata dropping the parameter entirely.
    expect(checked).toBeGreaterThanOrEqual(13);
  });
});

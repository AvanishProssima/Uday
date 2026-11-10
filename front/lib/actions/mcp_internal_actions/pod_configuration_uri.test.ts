import { ConfigurableToolInputSchemas } from "@app/lib/actions/mcp_internal_actions/input_schemas";
import {
  makePodConfigurationURI,
  parsePodConfigurationURI,
} from "@app/lib/actions/mcp_internal_actions/pod_configuration_uri";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";
import { describe, expect, it } from "vitest";

describe("pod configuration URI", () => {
  it("round-trips workspace and pod sIds", () => {
    const uri = makePodConfigurationURI("txF19TxDsq", "vlt_q03Y149aTx");
    const parsed = parsePodConfigurationURI(uri);
    expect(parsed.isOk()).toBe(true);
    if (parsed.isOk()) {
      expect(parsed.value.workspaceId).toBe("txF19TxDsq");
      expect(parsed.value.podId).toBe("vlt_q03Y149aTx");
    }
  });

  // The model only ever sees the workspace NAME in its context and sometimes
  // fabricates the workspace segment of the uri from it (dots included).
  // Parsing must tolerate such segments so getPod can self-heal onto the
  // authenticated workspace's pod instead of the call dying in schema
  // validation with a bare -32602.
  it("parses workspace segments containing dots and dashes", () => {
    const parsed = parsePodConfigurationURI(
      "pod://uday/w/avanish.upadhyay/pods/vlt_q03Y149aTx"
    );
    expect(parsed.isOk()).toBe(true);
    if (parsed.isOk()) {
      expect(parsed.value.workspaceId).toBe("avanish.upadhyay");
      expect(parsed.value.podId).toBe("vlt_q03Y149aTx");
    }

    const dashed = parsePodConfigurationURI(
      "pod://uday/w/prossima-eng/pods/vlt_q03Y149aTx"
    );
    expect(dashed.isOk()).toBe(true);
  });

  it("still rejects uris outside the pod scheme", () => {
    expect(parsePodConfigurationURI("not-a-pod-uri").isErr()).toBe(true);
    expect(parsePodConfigurationURI("pod://uday/w/a/agents/b").isErr()).toBe(
      true
    );
    expect(
      parsePodConfigurationURI("pod://uday/w/a/pods/b/extra").isErr()
    ).toBe(true);
  });

  // The schema-level rejection is what surfaces to the model as the bare
  // MCP -32602 — its message must teach the way out, not read "Invalid".
  it("schema validation errors carry the actionable hint", () => {
    const schema =
      ConfigurableToolInputSchemas[INTERNAL_MIME_TYPES.TOOL_INPUT.UDAY_POD];
    const result = schema.safeParse({
      uri: "pod://uday/w/a/agents/b",
      mimeType: INTERNAL_MIME_TYPES.TOOL_INPUT.UDAY_POD,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const message = result.error.issues[0]?.message;
      expect(message).toContain("Omit udayPod");
      expect(message).toContain("list_pods");
    }
  });
});

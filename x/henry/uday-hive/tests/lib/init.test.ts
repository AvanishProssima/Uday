import { describe, expect, it } from "bun:test";
import { getTemporalNamespaces } from "../../src/lib/init";

describe("init", () => {
  describe("getTemporalNamespaces", () => {
    it("generates 4 namespaces for an environment", () => {
      const namespaces = getTemporalNamespaces("test");
      expect(namespaces).toHaveLength(4);
    });

    it("generates correct namespace names", () => {
      const namespaces = getTemporalNamespaces("my-feature");
      expect(namespaces).toEqual([
        "uday-hive-my-feature",
        "uday-hive-my-feature-agent",
        "uday-hive-my-feature-connectors",
        "uday-hive-my-feature-relocation",
      ]);
    });

    it("handles simple environment names", () => {
      const namespaces = getTemporalNamespaces("test");
      expect(namespaces[0]).toBe("uday-hive-test");
      expect(namespaces[1]).toBe("uday-hive-test-agent");
      expect(namespaces[2]).toBe("uday-hive-test-connectors");
      expect(namespaces[3]).toBe("uday-hive-test-relocation");
    });

    it("handles environment names with hyphens", () => {
      const namespaces = getTemporalNamespaces("auth-feature-v2");
      expect(namespaces[0]).toBe("uday-hive-auth-feature-v2");
      expect(namespaces[1]).toBe("uday-hive-auth-feature-v2-agent");
    });

    it("handles single character environment names", () => {
      const namespaces = getTemporalNamespaces("a");
      expect(namespaces[0]).toBe("uday-hive-a");
      expect(namespaces[1]).toBe("uday-hive-a-agent");
    });
  });
});

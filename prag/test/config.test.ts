import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("applies defaults for an empty environment", () => {
    const config = loadConfig({});
    expect(config.port).toBe(3300);
    expect(config.host).toBe("127.0.0.1");
    expect(config.logLevel).toBe("info");
    expect(config.nodeEnv).toBe("development");
  });

  it("coerces PORT and keeps explicit values", () => {
    const config = loadConfig({ PORT: "4400", LOG_LEVEL: "debug" });
    expect(config.port).toBe(4400);
    expect(config.logLevel).toBe("debug");
  });

  it("rejects an invalid log level", () => {
    expect(() => loadConfig({ LOG_LEVEL: "loud" })).toThrow();
  });

  it("exposes the app version from package.json", () => {
    expect(loadConfig({}).appVersion.length).toBeGreaterThan(0);
  });
});

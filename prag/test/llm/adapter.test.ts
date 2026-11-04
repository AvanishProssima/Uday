import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  completeStructured,
  parseStructuredOutput,
  type LlmConfig,
} from "../../src/llm/adapter.js";

let server: Server;
let baseUrl: string;
let lastRequest: {
  authHeader: string | null;
  body: Record<string, unknown>;
} = { authHeader: null, body: {} };

type Canned = { status: number; payload: unknown };
let canned: Canned = { status: 200, payload: {} };

function llmCompletion(content: string): unknown {
  return { choices: [{ message: { role: "assistant", content } }] };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString();
    });
    req.on("end", () => {
      lastRequest = {
        authHeader: req.headers.authorization ?? null,
        body: JSON.parse(raw) as Record<string, unknown>,
      };
      const out = canned;
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify(out.payload));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${String(port)}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err === undefined ? resolve() : reject(err)));
  });
});

const OutSchema = z.object({ answer: z.number() });

function config(): LlmConfig {
  return {
    baseUrl,
    apiKey: "test-key",
    model: "test-model",
    timeoutMs: 5_000,
  };
}

describe("completeStructured", () => {
  it("sends the model, strict json_schema response_format, and bearer auth", async () => {
    canned = { status: 200, payload: llmCompletion('{"answer": 42}') };
    const result = await completeStructured(config(), {
      system: "be terse",
      user: "what is the answer?",
      schema: OutSchema,
      schemaName: "answer_schema",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.answer).toBe(42);
    }
    expect(lastRequest.authHeader).toBe("Bearer test-key");
    expect(lastRequest.body["model"]).toBe("test-model");
    const responseFormat = lastRequest.body["response_format"] as {
      type: string;
      json_schema: { name: string; strict: boolean; schema: unknown };
    };
    expect(responseFormat.type).toBe("json_schema");
    expect(responseFormat.json_schema.strict).toBe(true);
    expect(responseFormat.json_schema.name).toBe("answer_schema");
    const messages = lastRequest.body["messages"] as {
      role: string;
      content: string;
    }[];
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]?.content).toBe("what is the answer?");
  });

  it("sends strict:false when the schema has optional fields", async () => {
    canned = { status: 200, payload: llmCompletion('{"answer": 1}') };
    const OptSchema = z.object({
      answer: z.number(),
      note: z.string().optional(),
    });
    const result = await completeStructured(config(), {
      system: "s",
      user: "u",
      schema: OptSchema,
      schemaName: "opt_schema",
    });
    expect(result.isOk()).toBe(true);
    const responseFormat = lastRequest.body["response_format"] as {
      json_schema: { strict: boolean };
    };
    // Optional fields cannot satisfy OpenAI strict mode — honest flag beats
    // a strict:true the backend would reject every request for.
    expect(responseFormat.json_schema.strict).toBe(false);
  });

  it("strips markdown fences around the JSON", async () => {
    canned = {
      status: 200,
      payload: llmCompletion('```json\n{"answer": 7}\n```'),
    };
    const result = await completeStructured(config(), {
      system: "s",
      user: "u",
      schema: OutSchema,
      schemaName: "answer_schema",
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.answer).toBe(7);
    }
  });

  it("maps a non-200 response to a request_failed error", async () => {
    canned = { status: 500, payload: { error: "backend down" } };
    const result = await completeStructured(config(), {
      system: "s",
      user: "u",
      schema: OutSchema,
      schemaName: "answer_schema",
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("request_failed");
      expect(result.error.message).toContain("500");
    }
  });

  it("maps a malformed completion to a bad_output error", async () => {
    canned = { status: 200, payload: { choices: [] } };
    const result = await completeStructured(config(), {
      system: "s",
      user: "u",
      schema: OutSchema,
      schemaName: "answer_schema",
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("bad_output");
    }
  });

  it("reports not_configured without any request when unset", async () => {
    lastRequest = { authHeader: null, body: {} };
    const result = await completeStructured(
      { baseUrl: "", apiKey: "", model: "", timeoutMs: 1_000 },
      { system: "s", user: "u", schema: OutSchema, schemaName: "a" }
    );
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("not_configured");
      expect(lastRequest.body["messages"]).toBeUndefined();
    }
  });
});

describe("parseStructuredOutput", () => {
  it("rejects non-JSON content", () => {
    const result = parseStructuredOutput(OutSchema, "not json at all");
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("bad_output");
    }
  });

  it("rejects schema-violating JSON", () => {
    const result = parseStructuredOutput(OutSchema, '{"answer": "nope"}');
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("bad_output");
    }
  });
});

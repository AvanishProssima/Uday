import type { JSONSchema7 as JSONSchema } from "json-schema";
import { describe, expect, it } from "vitest";

import type { UdayAppRunInputType } from "./agent";
import {
  inputSchemaToUdayAppRunInputs,
  udayAppRunInputsToInputSchema,
} from "./agent";

describe("Agent Type Utilities", () => {
  describe("udayAppRunInputsToInputSchema", () => {
    it("should convert basic inputs to schema", () => {
      const inputs: UdayAppRunInputType[] = [
        {
          name: "query",
          type: "string",
          description: "Search query",
        },
        {
          name: "count",
          type: "number",
          description: "Number of results",
        },
      ];

      const expected: JSONSchema = {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query",
          },
          count: {
            type: "number",
            description: "Number of results",
          },
        },
        required: ["query", "count"],
      };

      expect(udayAppRunInputsToInputSchema(inputs)).toEqual(expected);
    });

    it("should handle array type inputs", () => {
      const inputs: UdayAppRunInputType[] = [
        {
          name: "tags",
          type: "array",
          description: "List of tags",
          items: {
            type: "string",
          },
        },
      ];

      const expected: JSONSchema = {
        type: "object",
        properties: {
          tags: {
            type: "array",
            description: "List of tags",
            items: {
              type: "string",
            },
          },
        },
        required: ["tags"],
      };

      expect(udayAppRunInputsToInputSchema(inputs)).toEqual(expected);
    });
  });

  describe("inputSchemaToUdayAppRunInputs", () => {
    it("should convert schema to basic inputs", () => {
      const schema: JSONSchema = {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query",
          },
          count: {
            type: "number",
            description: "Number of results",
          },
        },
        required: ["query", "count"],
      };

      const expected: UdayAppRunInputType[] = [
        {
          name: "query",
          type: "string",
          description: "Search query",
        },
        {
          name: "count",
          type: "number",
          description: "Number of results",
        },
      ];

      expect(inputSchemaToUdayAppRunInputs(schema)).toEqual(expected);
    });

    it("should handle array type properties", () => {
      const schema: JSONSchema = {
        type: "object",
        properties: {
          tags: {
            type: "array",
            description: "List of tags",
            items: {
              type: "string",
            },
          },
        },
        required: ["tags"],
      };

      const expected: UdayAppRunInputType[] = [
        {
          name: "tags",
          type: "array",
          description: "List of tags",
        },
      ];

      expect(inputSchemaToUdayAppRunInputs(schema)).toEqual(expected);
    });

    it("should handle missing properties", () => {
      const schema: JSONSchema = {
        type: "object",
        properties: {
          valid: {
            type: "string",
            description: "Valid property",
          },
          missingType: {
            description: "Missing type",
          },
        },
        required: ["valid", "missingType"],
      };

      const expected: UdayAppRunInputType[] = [
        {
          name: "valid",
          type: "string",
          description: "Valid property",
        },
        {
          name: "missingType",
          type: "string",
          description: "Missing type",
        },
      ];

      expect(inputSchemaToUdayAppRunInputs(schema)).toEqual(expected);
    });

    it("should handle empty properties object", () => {
      const schema: JSONSchema = {
        type: "object",
        properties: {},
        required: [],
      };

      expect(inputSchemaToUdayAppRunInputs(schema)).toEqual([]);
    });
  });
});

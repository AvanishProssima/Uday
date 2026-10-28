import { describe, expect, it } from "vitest";

import { PoExtractionSchema } from "../../src/extraction/po.js";
import { parseStructuredOutput } from "../../src/llm/adapter.js";

const CANNED_PO = {
  name: {
    value: "Supply of Flat AC RMPUs 2026-27",
    quote: "Supply of Flat AC RMPUs 2026-27",
  },
  poNumber: {
    value: "PO-2026-IR-0451",
    quote: "Letter of Acceptance No. PO-2026-IR-0451",
  },
  consignee: {
    value: "Railway Board",
    quote: "Consignee: Railway Board, New Delhi",
  },
  inspectionAgency: { value: "RITES", quote: "Inspection by RITES Ltd." },
  machineCategory: {
    value: "Flat AC RMPU",
    quote: "Flat AC RMPU per RDSO spec",
  },
  rmpuType: { value: 1, quote: "Type 1 (2 RMPUs per set)" },
  poEndDate: { value: "2027-05-31", quote: "completion by 31-05-2027" },
  totalValuePaise: { value: 25_00_00_000, quote: "Total value ₹2,50,00,000" },
  gstRate: { value: 18, quote: "GST @18%" },
  hsnCode: { value: "8479", quote: "HSN 8479" },
  description: { value: "Supply of RMPUs", quote: "supply of the following" },
  totalQuantityRmpu: { value: 100, quote: "100 RMPUs" },
  deliveryPhases: [
    { quantityRmpu: 10, endDate: "2026-12-31", quote: "10 by Dec 2026" },
    { quantityRmpu: 90, quote: "balance 90 thereafter" },
  ],
};

describe("PoExtractionSchema", () => {
  it("parses a complete canned extraction with quotes", () => {
    const result = parseStructuredOutput(
      PoExtractionSchema,
      JSON.stringify(CANNED_PO)
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.poNumber.value).toBe("PO-2026-IR-0451");
      expect(result.value.machineCategory.value).toBe("Flat AC RMPU");
      expect(result.value.deliveryPhases).toHaveLength(2);
      expect(result.value.totalQuantityRmpu.value).toBe(100);
    }
  });

  it("rejects a field without its source quote", () => {
    const broken = {
      ...CANNED_PO,
      consignee: { value: "Railway Board" },
    };
    const result = parseStructuredOutput(
      PoExtractionSchema,
      JSON.stringify(broken)
    );
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.type).toBe("bad_output");
    }
  });

  it("rejects an unknown machine category without OTHER", () => {
    const broken = {
      ...CANNED_PO,
      machineCategory: { value: "Underwater RMPU", quote: "q" },
    };
    const result = parseStructuredOutput(
      PoExtractionSchema,
      JSON.stringify(broken)
    );
    expect(result.isErr()).toBe(true);
  });

  it("accepts OTHER with a companion name", () => {
    const result = parseStructuredOutput(
      PoExtractionSchema,
      JSON.stringify({
        ...CANNED_PO,
        machineCategory: { value: "OTHER", quote: "Vande Bharat HVAC unit" },
        otherCategoryName: "Vande Bharat HVAC unit",
      })
    );
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.otherCategoryName).toBe("Vande Bharat HVAC unit");
    }
  });

  it("strips markdown fences", () => {
    const result = parseStructuredOutput(
      PoExtractionSchema,
      "```json\n" + JSON.stringify(CANNED_PO) + "\n```"
    );
    expect(result.isOk()).toBe(true);
  });
});

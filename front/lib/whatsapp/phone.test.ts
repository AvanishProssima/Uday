import { describe, expect, it } from "vitest";

import {
  isSameWhatsAppNumber,
  normalizeE164PhoneNumber,
  toWaIdForm,
  toWhatsAppToField,
} from "./phone";

// E.164 contract (spec #456, decision #427; research.md §10):
// - Phone Bindings STORE numbers as bare digits (no "+").
// - Sends address the Cloud API with the "+"-prefixed form (without it the
//   business number's country code is prepended — the docs' own wrong-number
//   example).
// - Inbound `from`/`wa_id` arrive WITHOUT "+" — comparisons run on the bare
//   form (the STOP-keyword matcher in a later ticket relies on this).

describe("normalizeE164PhoneNumber", () => {
  it("normalizes an Indian number with spaces and a plus to both canonical forms", () => {
    const result = normalizeE164PhoneNumber(" +91 98765 43210 ");
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.stored).toBe("919876543210");
    expect(result.value.toField).toBe("+919876543210");
  });

  it("strips hyphens, parentheses and dots", () => {
    const result = normalizeE164PhoneNumber("(631) 555-1234");
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.stored).toBe("6315551234");
    expect(result.value.toField).toBe("+6315551234");
  });

  it("accepts an already bare stored form unchanged", () => {
    const result = normalizeE164PhoneNumber("919876543210");
    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.stored).toBe("919876543210");
    expect(result.value.toField).toBe("+919876543210");
  });

  it("rejects letters", () => {
    const result = normalizeE164PhoneNumber("+91 98765 ABCDEF");
    expect(result.isErr()).toBe(true);
  });

  it("rejects a second plus", () => {
    const result = normalizeE164PhoneNumber("++919876543210");
    expect(result.isErr()).toBe(true);
  });

  it("rejects numbers shorter than 8 digits", () => {
    const result = normalizeE164PhoneNumber("1234567");
    expect(result.isErr()).toBe(true);
  });

  it("rejects numbers longer than 15 digits (E.164 ceiling)", () => {
    const result = normalizeE164PhoneNumber("1234567890123456");
    expect(result.isErr()).toBe(true);
  });

  it("rejects the empty string", () => {
    const result = normalizeE164PhoneNumber("");
    expect(result.isErr()).toBe(true);
  });
});

describe("toWhatsAppToField", () => {
  it("prefixes a bare stored number with the send-time plus", () => {
    expect(toWhatsAppToField("919876543210")).toBe("+919876543210");
  });
});

describe("toWaIdForm", () => {
  it("strips the plus from a send-form number for wa_id comparison", () => {
    expect(toWaIdForm("+919876543210")).toBe("919876543210");
  });

  it("leaves an already bare wa_id untouched", () => {
    expect(toWaIdForm("919876543210")).toBe("919876543210");
  });
});

describe("isSameWhatsAppNumber", () => {
  it("matches a stored bare form against an inbound wa_id", () => {
    expect(isSameWhatsAppNumber("919876543210", "919876543210")).toBe(true);
  });

  it("matches across the plus boundary (stored vs send form)", () => {
    expect(isSameWhatsAppNumber("+919876543210", "919876543210")).toBe(true);
  });

  it("distinguishes different numbers", () => {
    expect(isSameWhatsAppNumber("+919876543210", "919876543211")).toBe(false);
  });
});

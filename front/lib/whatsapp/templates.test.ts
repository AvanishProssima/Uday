import { describe, expect, it } from "vitest";

import {
  isWhatsAppCatalogTemplateName,
  STANDARD_TEMPLATE_CATALOG,
  sanitizeWhatsAppTemplateParam,
  WHATSAPP_CATALOG_LANGUAGES,
  WHATSAPP_CATALOG_TEMPLATE_NAMES,
  WHATSAPP_REOPENER_AGENT_PARAM_MAX_LENGTH,
  WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH,
  whatsappReopenerAgentParam,
  whatsappTaskTitleParam,
} from "./templates";

// Expected values are INDEPENDENT literals from the spec (#456, decision
// #428: the standard catalog — `task_assigned`, `task_due_soon`,
// `task_reminder`, `document_request`, each in `en` + `hi`, utility
// category) plus WA-5's `task_digest` (ticket #461: the daily due-soon
// digest — a NEW name, not an edit of a locked one, per the F8
// deletion-propagation lock) — never derived from the catalog module
// itself, so a corrupt definition cannot pass its own shadow. WA-6 adds
// `chat_reopener` (ticket #462: the Re-opener — a NEW name, never an edit
// of a locked one, F8).
const EXPECTED_NAMES = [
  "task_assigned",
  "task_due_soon",
  "task_reminder",
  "document_request",
  "task_digest",
  "chat_reopener",
] as const;

const EXPECTED_LANGUAGES = ["en", "hi"] as const;

// Variable counts from the copy deck (independent of any {{n}} extraction).
// task_digest aggregates the due-soon list into ONE body parameter (the
// template stays fixed-shape; variable arity would need a new template per
// count).
const EXPECTED_VARIABLE_COUNTS: Record<string, number> = {
  task_assigned: 2,
  task_due_soon: 2,
  task_reminder: 2,
  document_request: 3,
  task_digest: 1,
  // chat_reopener names the agent that replied ({{1}}); the window rule and
  // the call to action are fixed copy.
  chat_reopener: 1,
};

describe("STANDARD_TEMPLATE_CATALOG", () => {
  it("declares exactly the standard catalog names", () => {
    expect([...WHATSAPP_CATALOG_TEMPLATE_NAMES]).toEqual([...EXPECTED_NAMES]);
  });

  it("declares exactly en and hi (hi, never hi_IN — research §4.3)", () => {
    expect([...WHATSAPP_CATALOG_LANGUAGES]).toEqual([...EXPECTED_LANGUAGES]);
  });

  it("covers every name x language pair exactly once (12 entries)", () => {
    expect(STANDARD_TEMPLATE_CATALOG).toHaveLength(12);
    const seen = new Set(
      STANDARD_TEMPLATE_CATALOG.map((d) => `${d.name}:${d.language}`)
    );
    expect(seen.size).toBe(12);
    for (const name of EXPECTED_NAMES) {
      for (const language of EXPECTED_LANGUAGES) {
        expect(seen.has(`${name}:${language}`)).toBe(true);
      }
    }
  });

  it("declares every template as utility category", () => {
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      expect(definition.category).toBe("utility");
    }
  });

  it("uses Meta-legal names (lowercase alphanumeric + underscores)", () => {
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      expect(definition.name).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it("declares sequential variables {{1}}..{{n}} per the copy deck", () => {
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      const count = EXPECTED_VARIABLE_COUNTS[definition.name];
      for (let i = 1; i <= count; i++) {
        expect(definition.bodyText).toContain(`{{${i}}}`);
      }
      // No variables beyond the copy deck's count.
      expect(definition.bodyText).not.toContain(`{{${count + 1}}}`);
    }
  });

  it("provides exactly one example value per variable (creation requirement)", () => {
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      expect(definition.bodyExample).toHaveLength(
        EXPECTED_VARIABLE_COUNTS[definition.name]
      );
    }
  });

  it("keeps every body within the 1,024-character template body limit", () => {
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      expect(definition.bodyText.length).toBeLessThanOrEqual(1024);
    }
  });

  // Live-probed rule (ticket #432, finding F2 — subcode 2388293): Meta
  // rejects template creation when a body has too many variables relative
  // to its word count; 2-3 variables empirically need >= 15 words. Without
  // this gate a copy edit silently re-breaks every catalog creation.
  it("carries >=15 words in every body with 2-3 variables (parameter-to-word-ratio, subcode 2388293)", () => {
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      const variableCount = definition.bodyExample.length;
      const wordCount = definition.bodyText
        .split(/\s+/)
        .filter((token) => token.length > 0).length;
      if (variableCount >= 2 && variableCount <= 3) {
        expect(wordCount).toBeGreaterThanOrEqual(15);
      }
    }
  });

  // Live-probed rule (ticket #432, finding F3): Meta auto-reclassified the
  // probe's "friendly reminder" copy to MARKETING at submission (a silent
  // ~7.5x price shift in India). Transactional framing — task, assigner and
  // due date named explicitly — was accepted as UTILITY. These phrases are
  // the promotional register that triggers it.
  it("keeps the copy strictly transactional (no promotional phrasing — the F3 reclassification trigger)", () => {
    const promotionalPhrases =
      /friendly|check out|buy now|limited time|exclusive|sign up|subscribe|discount|free trial/i;
    for (const definition of STANDARD_TEMPLATE_CATALOG) {
      expect(promotionalPhrases.test(definition.bodyText)).toBe(false);
    }
  });
});

// Meta rejects a template send whose parameter value carries a newline, a
// tab or more than four consecutive spaces (error 132000), and the rendered
// body is capped at 1,024 characters. Task text is unbounded user content.
describe("sanitizeWhatsAppTemplateParam", () => {
  it("collapses newlines, tabs and whitespace runs to single spaces", () => {
    expect(
      sanitizeWhatsAppTemplateParam(
        "Prepare the EMD\n  documents\tfor   tender"
      )
    ).toBe("Prepare the EMD documents for tender");
  });

  it("trims the ends and leaves ordinary text untouched", () => {
    expect(sanitizeWhatsAppTemplateParam("  the GST certificate ")).toBe(
      "the GST certificate"
    );
  });
});

describe("whatsappTaskTitleParam (task text as a template parameter)", () => {
  it("flattens a multi-line title", () => {
    expect(whatsappTaskTitleParam("Prepare\nthe tender response")).toBe(
      "Prepare the tender response"
    );
  });

  it("bounds a long title with an ellipsis", () => {
    const title = whatsappTaskTitleParam("T".repeat(500));
    expect(title.length).toBe(WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH);
    expect(title.endsWith("…")).toBe(true);
  });

  it("keeps a short title whole", () => {
    expect(whatsappTaskTitleParam("File the paperwork")).toBe(
      "File the paperwork"
    );
  });

  it("names an untitled task instead of sending an empty parameter", () => {
    expect(whatsappTaskTitleParam("   \n  ")).toBe("Untitled task");
  });
});

describe("isWhatsAppCatalogTemplateName", () => {
  it("accepts exactly the catalog names", () => {
    for (const name of EXPECTED_NAMES) {
      expect(isWhatsAppCatalogTemplateName(name)).toBe(true);
    }
    expect(isWhatsAppCatalogTemplateName("task_reminder_v2")).toBe(false);
    expect(isWhatsAppCatalogTemplateName(null)).toBe(false);
    expect(isWhatsAppCatalogTemplateName(42)).toBe(false);
  });
});

// The Re-opener's single parameter (ticket #462): the replying agent's NAME,
// which is workspace-authored content, must reach Meta flattened and bounded
// like every other parameter (error 132000 on newlines; the 1,024 body cap).
describe("whatsappReopenerAgentParam (the Re-opener's agent-name parameter)", () => {
  it("flattens a multi-line agent name", () => {
    expect(whatsappReopenerAgentParam("Tender\n  Ops")).toBe("Tender Ops");
  });

  it("bounds a long agent name with an ellipsis", () => {
    const param = whatsappReopenerAgentParam("A".repeat(200));
    expect(param.length).toBe(WHATSAPP_REOPENER_AGENT_PARAM_MAX_LENGTH);
    expect(param.endsWith("…")).toBe(true);
  });

  it("names a fallback instead of sending an empty parameter", () => {
    expect(whatsappReopenerAgentParam("  \n ")).toBe("Your agent");
  });

  it("keeps a short agent name whole", () => {
    expect(whatsappReopenerAgentParam("Ravi's Assistant")).toBe(
      "Ravi's Assistant"
    );
  });
});

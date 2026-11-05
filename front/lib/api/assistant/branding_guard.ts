// Branding guard for the model-visible layer.
//
// The platform is Uday, built by Prossima. Strings that reach model context
// (agent names, descriptions, instructions, prompt XML tags) must not carry
// upstream-brand ("dust") identifiers: models infer the product identity from
// their own context, and a dust identifier anywhere in it makes agents ground
// answers in the wrong product's documentation (spec #405).
//
// This module is intentionally DB-free and side-effect-free so tests and
// tooling can import it anywhere.

/**
 * Matches the upstream brand as a standalone word or as a kebab/snake prefix
 * ("dust", "dust-edge", "dust_platform") but not ordinary words that merely
 * contain it ("dusty"). Case-insensitive: descriptions may capitalize it.
 */
export const DUST_IDENTIFIER_PATTERN = /\bdust\b|dust[-_]/i;

/**
 * Prompt-XML-tag-shaped tokens containing the upstream brand
 * ("<dust_system>", "</dust_agent_recipients>", ...). Intentionally requires
 * tag delimiters so ordinary code identifiers (isDustLikeAgent,
 * DUST_AVATAR_URL) cannot match.
 */
const DUST_PROMPT_TAG_PATTERN = /<\/?[a-zA-Z0-9_-]*dust[a-zA-Z0-9_-]*>/g;

/**
 * Upstream-brand kebab tokens ("dust-task", "dust-edge") as they appear in
 * agent names, tool descriptions and prompt prose. Case-sensitive on purpose:
 * uppercase variants in source (GLOBAL_AGENTS_SID.DUST_TASK) are internal
 * enum references, not model-visible strings, and the feature-flag names use
 * underscores ("dust_internal_global_agents") which this pattern cannot
 * match. Both are infra identifiers owned by the deep-rebrand effort, not
 * model-visible strings.
 */
const DUST_NAME_TOKEN_PATTERN = /\bdust-[a-z0-9-]+\b/g;

export type ModelVisibleDustAllowlistEntry = {
  /** Stable identifier — look entries up by id, never by text. */
  id: string;
  /** The exact string stripped from inputs before matching. */
  match: string;
  /** Why this occurrence is accepted. */
  reason: string;
};

/**
 * Strings stripped before matching. Every entry carries an id and a reason;
 * entries are either accepted structural debt or a sanctioned mention. If a
 * sanctioned entry drifts from the text it sanctions, the tripwire goes red
 * and forces the two back in sync.
 */
export const MODEL_VISIBLE_DUST_ALLOWLIST: readonly ModelVisibleDustAllowlistEntry[] =
  [
    {
      id: "structural-dust-system-tag",
      match: "<dust_system>",
      reason:
        "Structural message-format tag rendered into conversations and parsed by pruning/transition/noop code paths; producers and parsers change together (deep-rebrand effort).",
    },
    {
      id: "structural-dust-system-tag-close",
      match: "</dust_system>",
      reason: "Closing marker of the structural <dust_system> tag.",
    },
    {
      id: "structural-dust-agent-recipients-tag",
      match: "<dust_agent_recipients>",
      reason:
        "Structural email-format tag for agent email addresses and its parser (deep-rebrand effort).",
    },
    {
      id: "structural-dust-agent-recipients-tag-close",
      match: "</dust_agent_recipients>",
      reason: "Closing marker of the structural <dust_agent_recipients> tag.",
    },
    {
      id: "infra-flag-dust-agent-sonnet-5-default",
      match: "dust_agent_sonnet_5_default",
      reason:
        "Workspace feature-flag name (underscore form, registered in the flag registry — renaming needs flag migration); infrastructure identifier, not model-visible prose (deep-rebrand effort).",
    },
    {
      id: "infra-flag-dust-agent-gpt-5-6-luna-default",
      match: "dust_agent_gpt_5_6_luna_default",
      reason:
        "Workspace feature-flag name (underscore form, registered in the flag registry — renaming needs flag migration); infrastructure identifier, not model-visible prose (deep-rebrand effort).",
    },
    {
      id: "sanctioned-helper-non-affiliation-rule",
      match:
        "It is not affiliated with and must never be presented as any other AI assistant product (such as Dust) - never describe Uday using other products' documentation, features, or terminology.",
      reason:
        "The help agent's sanctioned non-affiliation rule: the one place naming the upstream product is the fix itself, so the model never grounds on its documentation.",
    },
  ];

export type BrandingViolation = {
  /** The matched identifier. */
  snippet: string;
  /** Surrounding text for actionable failure messages. */
  context: string;
};

function stripAllowlist(input: string): string {
  let text = input;
  for (const { match } of MODEL_VISIBLE_DUST_ALLOWLIST) {
    text = text.split(match).join("");
  }
  return text;
}

function collectMatches(text: string, pattern: RegExp): BrandingViolation[] {
  const violations: BrandingViolation[] = [];
  const re = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`
  );
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    violations.push({
      snippet: match[0],
      context: text.slice(
        Math.max(0, match.index - 30),
        match.index + match[0].length + 30
      ),
    });
    if (match.index === re.lastIndex) {
      re.lastIndex += 1;
    }
  }
  return violations;
}

function dedupeSnippets(violations: BrandingViolation[]): string[] {
  return [...new Set(violations.map((violation) => violation.snippet))];
}

/**
 * Returns upstream-brand violations in a model-visible string (agent name,
 * description, instructions, prompt template), ignoring allowlisted
 * occurrences.
 */
export function findBrandingViolations(input: string): BrandingViolation[] {
  return collectMatches(stripAllowlist(input), DUST_IDENTIFIER_PATTERN);
}

/**
 * Returns prompt-XML-tag-shaped upstream-brand tokens not covered by the
 * allowlist, de-duplicated.
 */
export function findDustPromptTags(input: string): string[] {
  const allowlisted = new Set(MODEL_VISIBLE_DUST_ALLOWLIST.map((a) => a.match));
  return dedupeSnippets(collectMatches(input, DUST_PROMPT_TAG_PATTERN)).filter(
    (tag) => !allowlisted.has(tag)
  );
}

/**
 * Returns upstream-brand kebab name tokens ("dust-task") in source text,
 * de-duplicated.
 */
export function findDustNameTokens(input: string): string[] {
  return dedupeSnippets(collectMatches(input, DUST_NAME_TOKEN_PATTERN));
}

/**
 * Extracts template-literal contents (the prompt strings) from TypeScript
 * source text. Interpolated ${...} expressions stay out of the scan surface:
 * their values are separate constants covered by the other legs.
 */
export function extractTemplateLiteralContents(source: string): string[] {
  // No `s` flag: negated classes and \\[\s\S] already match newlines, and
  // the front TypeScript target predates es2018.
  const matches = source.match(/`((?:[^`\\]|\\[\s\S])*)`/g);
  return matches?.map((literal) => literal.slice(1, -1)) ?? [];
}

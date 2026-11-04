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
export const DUST_PROMPT_TAG_PATTERN = /<\/?[a-zA-Z0-9_-]*dust[a-zA-Z0-9_-]*>/g;

/**
 * Upstream-brand kebab tokens ("dust-task", "dust-edge") as they appear in
 * agent names, tool descriptions and prompt prose. Case-sensitive on purpose:
 * uppercase variants in source (GLOBAL_AGENTS_SID.DUST_TASK) are internal
 * enum references, not model-visible strings, and the feature-flag names use
 * underscores ("dust_internal_global_agents") which this pattern cannot
 * match. Both are infra identifiers owned by the deep-rebrand effort, not
 * model-visible strings.
 */
export const DUST_NAME_TOKEN_PATTERN = /\bdust-[a-z0-9-]+\b/g;

/**
 * Strings stripped before matching. Every entry carries a reason; entries are
 * either accepted structural debt or a sanctioned mention. If a sanctioned
 * entry drifts from the text it sanctions, the tripwire goes red and forces
 * the two back in sync.
 */
export const MODEL_VISIBLE_DUST_ALLOWLIST: readonly {
  match: string;
  reason: string;
}[] = [
  {
    match: "<dust_system>",
    reason:
      "Structural message-format tag rendered into conversations and parsed by pruning/transition/noop code paths; producers and parsers change together (deep-rebrand effort).",
  },
  {
    match: "</dust_system>",
    reason: "Closing marker of the structural <dust_system> tag.",
  },
  {
    match: "<dust_agent_recipients>",
    reason:
      "Structural email-format tag for agent email addresses and its parser (deep-rebrand effort).",
  },
  {
    match: "</dust_agent_recipients>",
    reason: "Closing marker of the structural <dust_agent_recipients> tag.",
  },
  {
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

function collectMatches(
  text: string,
  pattern: RegExp,
  withContext: boolean
): BrandingViolation[] {
  const violations: BrandingViolation[] = [];
  const re = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`
  );
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    violations.push({
      snippet: match[0],
      context: withContext
        ? text.slice(
            Math.max(0, match.index - 30),
            match.index + match[0].length + 30
          )
        : match[0],
    });
    if (match.index === re.lastIndex) {
      re.lastIndex += 1;
    }
  }
  return violations;
}

/**
 * Returns upstream-brand violations in a model-visible string (agent name,
 * description, instructions, prompt template), ignoring allowlisted
 * occurrences.
 */
export function findBrandingViolations(input: string): BrandingViolation[] {
  return collectMatches(stripAllowlist(input), DUST_IDENTIFIER_PATTERN, true);
}

/**
 * Returns prompt-XML-tag-shaped upstream-brand tokens not covered by the
 * allowlist, de-duplicated.
 */
export function findDustPromptTags(input: string): string[] {
  const tags = collectMatches(input, DUST_PROMPT_TAG_PATTERN, false).map(
    (violation) => violation.snippet
  );
  const allowlisted = new Set(MODEL_VISIBLE_DUST_ALLOWLIST.map((a) => a.match));
  return [...new Set(tags)].filter((tag) => !allowlisted.has(tag));
}

/**
 * Returns upstream-brand kebab name tokens ("dust-task") in source text,
 * de-duplicated.
 */
export function findDustNameTokens(input: string): string[] {
  return [
    ...new Set(
      collectMatches(input, DUST_NAME_TOKEN_PATTERN, false).map(
        (v) => v.snippet
      )
    ),
  ];
}

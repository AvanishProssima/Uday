import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";

/**
 * E.164 phone-number forms for the WhatsApp integration (spec #456, decision
 * #427; research `.scratch/whatsapp/research.md` §10).
 *
 * One number, three canonical surfaces — the whole module exists to keep the
 * three from being confused:
 *
 * - STORED (bare digits, no "+"): the Phone Binding storage form, and the
 *   form every internal comparison uses.
 * - SEND ("+"-prefixed): the Cloud API `to` field. Without the "+", Meta
 *   prepends the BUSINESS number's country code — the docs' own wrong-number
 *   example — so the prefix is mandatory at send time.
 * - WA_ID (bare digits): inbound `from`/`wa_id` values arrive without "+".
 *
 * Length contract: 8..15 significant digits (the E.164 15-digit ceiling; the
 * same floor the platform already uses for relay phone numbers).
 */

export interface NormalizedE164PhoneNumber {
  /** Bare digits, no "+" — the stored + comparison form. */
  stored: string;
  /** "+"-prefixed — the Cloud API `to` field form. */
  toField: string;
}

const E164_MIN_DIGITS = 8;
const E164_MAX_DIGITS = 15;

// Presentation separators admins (and spreadsheets) leave in phone numbers.
// Two literals on purpose: validation uses the flagless form; only replace()
// takes a /g one (a /g regex is stateful under .test(), the ROLE_SESSION_NAME
// lesson in sandbox/s3/token.ts).
const PHONE_PRESENTATION_SEPARATORS = /[\s\-().]/;
const PHONE_PRESENTATION_SEPARATORS_GLOBAL = /[\s\-().]/g;

export function normalizeE164PhoneNumber(
  input: string
): Result<NormalizedE164PhoneNumber, Error> {
  const compact = input.replace(PHONE_PRESENTATION_SEPARATORS_GLOBAL, "");
  const withoutPlus = compact.startsWith("+") ? compact.slice(1) : compact;

  if (
    PHONE_PRESENTATION_SEPARATORS.test(withoutPlus) ||
    !/^\d+$/.test(withoutPlus) ||
    withoutPlus.length < E164_MIN_DIGITS ||
    withoutPlus.length > E164_MAX_DIGITS
  ) {
    return new Err(
      new Error(
        `Invalid E.164 phone number (expected 8-15 digits, optionally "+"-prefixed): ${input}`
      )
    );
  }

  return new Ok({ stored: withoutPlus, toField: `+${withoutPlus}` });
}

/** Prefix a bare stored number with the send-time "+". */
export function toWhatsAppToField(stored: string): string {
  return `+${stored}`;
}

/** Reduce any stored/send-form number to the bare wa_id comparison form. */
export function toWaIdForm(input: string): string {
  return input.replace(/[^0-9]/g, "");
}

/**
 * Compare two numbers across the plus/presentation boundary — the STOP-list
 * and inbound-binding matchers (later tickets) must equate a stored
 * "919876543210" with an inbound wa_id "919876543210" and a "+91..." display
 * form.
 */
export function isSameWhatsAppNumber(a: string, b: string): boolean {
  return toWaIdForm(a) === toWaIdForm(b);
}

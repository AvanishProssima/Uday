/**
 * The standard template catalog auto-created on every connected WhatsApp
 * account (spec #456, decision #428): four utility templates, each in `en` +
 * `hi` (Hindi's Meta language code is `hi` — there is no `hi_IN`).
 *
 * Copy rules (research §4.2): every body is deliberately transactional —
 * tied to a specific user action or request, never promotional — because
 * since April 2025 Meta auto-recategorizes utility templates that read as
 * marketing (approved AS MARKETING, ~7.5x the utility rate in India, flips
 * can be instant for previously-warned accounts). `getStandardCatalogDrift`
 * on the client watches for exactly that.
 *
 * Every body declares positional variables `{{1}}..{{n}}`; Meta REQUIRES one
 * example value per variable at creation time (`example.body_text`), and the
 * send-time parameter count must match or the API answers 132000 (the client
 * pre-flies that check).
 */

export type WhatsAppCatalogTemplateName =
  | "task_assigned"
  | "task_due_soon"
  | "task_reminder"
  | "document_request";

export type WhatsAppCatalogLanguage = "en" | "hi";

export const WHATSAPP_CATALOG_TEMPLATE_NAMES = [
  "task_assigned",
  "task_due_soon",
  "task_reminder",
  "document_request",
] as const satisfies readonly WhatsAppCatalogTemplateName[];

export const WHATSAPP_CATALOG_LANGUAGES = [
  "en",
  "hi",
] as const satisfies readonly WhatsAppCatalogLanguage[];

export interface WhatsAppCatalogTemplateDefinition {
  name: WhatsAppCatalogTemplateName;
  language: WhatsAppCatalogLanguage;
  /** Always utility — marketing templates are out of scope by decision. */
  category: "utility";
  /** Body text with positional `{{1}}..{{n}}` variables (1,024-char cap). */
  bodyText: string;
  /** Exactly one example value per variable, in order (creation requirement). */
  bodyExample: string[];
}

export const STANDARD_TEMPLATE_CATALOG: readonly WhatsAppCatalogTemplateDefinition[] =
  [
    {
      name: "task_assigned",
      language: "en",
      category: "utility",
      bodyText: `You've been assigned a task in Uday: "{{1}}". Due: {{2}}.`,
      bodyExample: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    },
    {
      name: "task_assigned",
      language: "hi",
      category: "utility",
      bodyText: `आपको Uday में एक कार्य सौंपा गया है: "{{1}}"। नियत तिथि: {{2}}।`,
      bodyExample: ["निविदा उत्तर तैयार करें", "शुक्र, 20 नवंबर, शाम 5:00"],
    },
    {
      name: "task_due_soon",
      language: "en",
      category: "utility",
      bodyText: `Task "{{1}}" is due {{2}}.`,
      bodyExample: ["Prepare tender response", "tomorrow at 5:00 PM"],
    },
    {
      name: "task_due_soon",
      language: "hi",
      category: "utility",
      bodyText: `कार्य "{{1}}" की नियत तिथि {{2}} है।`,
      bodyExample: ["निविदा उत्तर तैयार करें", "कल शाम 5:00 बजे"],
    },
    {
      name: "task_reminder",
      language: "en",
      category: "utility",
      bodyText: `Reminder from {{1}}: {{2}}`,
      bodyExample: ["Priya", "send the GST certificate to Ravi by 5 PM"],
    },
    {
      name: "task_reminder",
      language: "hi",
      category: "utility",
      bodyText: `{{1}} की ओर से अनुस्मारक: {{2}}`,
      bodyExample: ["प्रिया", "GST प्रमाणपत्र रवि को शाम 5 बजे तक भेजें"],
    },
    {
      name: "document_request",
      language: "en",
      category: "utility",
      // Document-upload requests have an explicit utility precedent in Meta's
      // categorization guide ("asking a user to upload a photo/document to
      // finish profile setup").
      bodyText: `Please share {{1}} for {{2}} by {{3}}.`,
      bodyExample: [
        "the GST certificate",
        "tender IREPS/2026/041",
        "Fri, 20 Nov",
      ],
    },
    {
      name: "document_request",
      language: "hi",
      category: "utility",
      bodyText: `कृपया {{2}} के लिए {{3}} तक {{1}} साझा करें।`,
      bodyExample: ["GST प्रमाणपत्र", "निविदा IREPS/2026/041", "शुक्र, 20 नवंबर"],
    },
  ];

export function findCatalogTemplateDefinition(
  name: WhatsAppCatalogTemplateName,
  language: WhatsAppCatalogLanguage
): WhatsAppCatalogTemplateDefinition | undefined {
  return STANDARD_TEMPLATE_CATALOG.find(
    (definition) => definition.name === name && definition.language === language
  );
}

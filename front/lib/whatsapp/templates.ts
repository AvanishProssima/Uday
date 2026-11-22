/**
 * The standard template catalog auto-created on every connected WhatsApp
 * account (spec #456, decision #428): four utility templates, each in `en` +
 * `hi` (Hindi's Meta language code is `hi` — there is no `hi_IN`).
 *
 * Copy rules (research §4.2 + the live probe, ticket #432):
 * - STRICTLY TRANSACTIONAL — tied to a specific user action or request,
 *   never promotional. Meta auto-recategorized the probe's "friendly
 *   reminder" copy to marketing at submission (approved AS MARKETING,
 *   ~7.5x the utility rate in India); transactional copy naming the task,
 *   assigner and due date explicitly was accepted as UTILITY. The
 *   `templates.test.ts` tripwires gate both rules below.
 * - PARAMETER-TO-WORD RATIO (probe finding F2, subcode 2388293): Meta
 *   rejects creation when a body has too many variables relative to its
 *   word count — empirically, 2-3 variables need >= 15 words of body.
 *   Every body here clears that bar; keep it that way on edits.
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
      // F2: 2 vars need >= 15 words (currently 35).
      bodyText: `You have been assigned the task "{{1}}" in Uday, and it is due by {{2}}. Please review the task details in the app, and reply here if you want to discuss it with your agent.`,
      bodyExample: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    },
    {
      name: "task_assigned",
      language: "hi",
      category: "utility",
      // F2: 2 vars need >= 15 words (currently 34).
      bodyText: `आपको Uday में कार्य "{{1}}" सौंपा गया है, और इसकी नियत तिथि {{2}} है। कृपया कार्य का विवरण ऐप में देखें, और इस पर अपने एजेंट से चर्चा करनी हो तो यहीं उत्तर दें।`,
      bodyExample: ["निविदा उत्तर तैयार करें", "शुक्र, 20 नवंबर, शाम 5:00"],
    },
    {
      name: "task_due_soon",
      language: "en",
      category: "utility",
      // F2: 2 vars need >= 15 words (currently 27).
      bodyText: `The task "{{1}}" in Uday is due {{2}}. Please complete it before the deadline, and reply here if you need more time or help from your agent.`,
      bodyExample: ["Prepare tender response", "tomorrow at 5:00 PM"],
    },
    {
      name: "task_due_soon",
      language: "hi",
      category: "utility",
      // F2: 2 vars need >= 15 words (currently 29).
      bodyText: `Uday में कार्य "{{1}}" की नियत तिथि {{2}} है। कृपया इसे समय-सीमा से पहले पूरा करें, और अधिक समय या अपने एजेंट की मदद चाहिए तो यहीं उत्तर दें।`,
      bodyExample: ["निविदा उत्तर तैयार करें", "कल शाम 5:00 बजे"],
    },
    {
      name: "task_reminder",
      language: "en",
      category: "utility",
      // F2: 2 vars need >= 15 words (currently 33). The requester names
      // itself via {{1}}; the phrasing stays transactional (F3) — the
      // probe's "friendly reminder" variant was reclassified MARKETING.
      bodyText: `{{1}} has sent you a reminder about your task in Uday: {{2}}. Please take the required action before the due date, and reply here if you want to discuss it with your agent.`,
      bodyExample: ["Priya", "send the GST certificate to Ravi by 5 PM"],
    },
    {
      name: "task_reminder",
      language: "hi",
      category: "utility",
      // F2: 2 vars need >= 15 words (currently 33).
      bodyText: `Uday में आपके कार्य के लिए {{1}} की ओर से अनुस्मारक: {{2}}। कृपया नियत तिथि से पहले आवश्यक कार्रवाई करें, और इस पर अपने एजेंट से चर्चा करनी हो तो यहीं उत्तर दें।`,
      bodyExample: ["प्रिया", "GST प्रमाणपत्र रवि को शाम 5 बजे तक भेजें"],
    },
    {
      name: "document_request",
      language: "en",
      category: "utility",
      // F2: 3 vars need >= 15 words (currently 38). Document-upload
      // requests have an explicit utility precedent in Meta's
      // categorization guide ("asking a user to upload a photo/document to
      // finish profile setup").
      bodyText: `Please share {{1}} for {{2}} by {{3}}. The related task in Uday cannot move forward without this document, so you can send it as a reply to this message and it will be attached to the task record.`,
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
      // F2: 3 vars need >= 15 words (currently 39).
      bodyText: `कृपया {{2}} के लिए {{3}} तक {{1}} साझा करें। Uday में संबंधित कार्य इस दस्तावेज़ के बिना आगे नहीं बढ़ सकता, इसलिए आप इसे इसी संदेश के उत्तर में भेज सकते हैं और यह कार्य रिकॉर्ड से जुड़ जाएगा।`,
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

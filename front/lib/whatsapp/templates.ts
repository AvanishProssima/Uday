/**
 * The standard template catalog auto-created on every connected WhatsApp
 * account (spec #456, decision #428): the Phase-1 notification templates
 * (`task_assigned`, `task_due_soon`, `task_reminder`, `document_request`),
 * WA-5's `task_digest`, and WA-6's `chat_reopener` — each in `en` + `hi`
 * (Hindi's Meta language code is `hi` — there is no `hi_IN`), all utility.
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
  | "document_request"
  | "task_digest"
  | "chat_reopener";

export type WhatsAppCatalogLanguage = "en" | "hi";

export const WHATSAPP_CATALOG_TEMPLATE_NAMES = [
  "task_assigned",
  "task_due_soon",
  "task_reminder",
  "document_request",
  "task_digest",
  "chat_reopener",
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
    {
      // WA-5 (ticket #461): the daily due-soon digest — ONE message carrying
      // the assignee's due-soon list (decision #428: "daily due-soon digest
      // for due-date noise"). The whole list rides a SINGLE body parameter
      // (the sender formats "1) task — due when; 2) …" into it): a template
      // is fixed-shape at Meta, so variable task counts must not multiply
      // variables. A NEW name (never an edit of a locked one — F8); the
      // name did not exist on connections created before WA-5, so digest
      // sends to those degrade to a typed skip until the catalog is
      // re-provisioned (reconnect).
      name: "task_digest",
      language: "en",
      category: "utility",
      bodyText: `Your daily Uday task digest: {{1}}. These tasks are due within the next 24 hours. Please complete them before their deadlines, and reply here if you want to discuss them with your agent.`,
      bodyExample: [
        "1) Prepare tender response — due tomorrow at 5:00 PM; 2) Collect GST certificate — due Friday 11:00 AM",
      ],
    },
    {
      name: "task_digest",
      language: "hi",
      category: "utility",
      bodyText: `आपके Uday कार्यों का दैनिक सारांश: {{1}}। ये कार्य अगले 24 घंटों में नियत हैं। कृपया इन्हें नियत तिथि से पहले पूरा करें, और अपने एजेंट से चर्चा करनी हो तो यहीं उत्तर दें।`,
      bodyExample: [
        "1) निविदा उत्तर तैयार करें — नियत कल शाम 5:00 बजे; 2) GST प्रमाणपत्र इकट्ठा करें — नियत शुक्र सुबह 11:00 बजे",
      ],
    },
    {
      // WA-6 (ticket #462): the Re-opener — a utility-template continuation
      // sent when a chat reply could not be delivered because the 24-hour
      // free-form window had expired (CONTEXT.md "Re-opener"). Transactional
      // by construction (F3): it reports the outcome of the teammate's OWN
      // request (the agent replied, the reply is waiting). A NEW name, never
      // an edit of a locked one (F8); connections created before WA-6 lack
      // it, so a re-opener to those degrades to a typed skip until the
      // catalog is re-provisioned (reconnect).
      name: "chat_reopener",
      language: "en",
      category: "utility",
      // One variable; the body clears the 15-word bar regardless (42 words).
      bodyText: `{{1}} replied to your message in Uday, but the reply could not be delivered here because more than 24 hours passed since your last message. Send any message in this chat to receive the reply and continue the conversation with your agent.`,
      bodyExample: ["Tender Ops"],
    },
    {
      name: "chat_reopener",
      language: "hi",
      category: "utility",
      bodyText: `{{1}} ने Uday में आपके संदेश का उत्तर दिया है, परंतु आपके अंतिम संदेश के 24 घंटे से अधिक समय बीत जाने के कारण वह उत्तर यहाँ नहीं भेजा जा सका। उत्तर पाने और अपने एजेंट से बातचीत जारी रखने के लिए इस चैट में कोई भी संदेश भेजें।`,
      bodyExample: ["निविदा संचालन"],
    },
  ];

/**
 * Meta rejects a template send whose parameter value carries a newline, a
 * tab or more than four consecutive spaces (error 132000): every body
 * parameter is flattened to single spaces before it leaves for Meta.
 */
export function sanitizeWhatsAppTemplateParam(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Task titles are unbounded user content, while the rendered template body
 * is capped at 1,024 characters. A single-task message (the assignment
 * ping, a due-date reminder) carries one title, bounded here.
 */
export const WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH = 160;

/** A task title as a single-task template parameter: flattened and bounded. */
export function whatsappTaskTitleParam(taskText: string): string {
  const title = sanitizeWhatsAppTemplateParam(taskText);
  if (title.length === 0) {
    return "Untitled task";
  }
  return title.length > WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH
    ? `${title.slice(0, WHATSAPP_TASK_TITLE_PARAM_MAX_LENGTH - 1)}…`
    : title;
}

export const WHATSAPP_REOPENER_AGENT_PARAM_MAX_LENGTH = 60;

/**
 * The Re-opener's `{{1}}`: the replying agent's name. Agent names are
 * workspace-authored content — flattened and bounded for the same reasons as
 * {@link whatsappTaskTitleParam}; a blank name still completes the sentence.
 */
export function whatsappReopenerAgentParam(agentName: string): string {
  const name = sanitizeWhatsAppTemplateParam(agentName);
  if (name.length === 0) {
    return "Your agent";
  }
  return name.length > WHATSAPP_REOPENER_AGENT_PARAM_MAX_LENGTH
    ? `${name.slice(0, WHATSAPP_REOPENER_AGENT_PARAM_MAX_LENGTH - 1)}…`
    : name;
}

/** Type guard for a value that must name a standard catalog template. */
export function isWhatsAppCatalogTemplateName(
  value: unknown
): value is WhatsAppCatalogTemplateName {
  return WHATSAPP_CATALOG_TEMPLATE_NAMES.some((name) => name === value);
}

export function findCatalogTemplateDefinition(
  name: WhatsAppCatalogTemplateName,
  language: WhatsAppCatalogLanguage
): WhatsAppCatalogTemplateDefinition | undefined {
  return STANDARD_TEMPLATE_CATALOG.find(
    (definition) => definition.name === name && definition.language === language
  );
}

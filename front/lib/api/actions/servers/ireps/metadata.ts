import type { ServerMetadata } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { z } from "zod";

export const IREPS_SERVER_NAME = "ireps" as const;

export const IREPS_ACTION_DESCRIPTION =
  "Search IREPS (Indian Railways E-Procurement System) tenders. " +
  "When the IREPS session is expired, the tools relay a guest login: they show " +
  "a captcha image for the user to read, then request and submit the SMS OTP " +
  "(the user's phone receives it).";

export const IREPS_TOOLS_METADATA = [
  {
    name: "ireps_search",
    description:
      "Search IREPS (Indian Railways e-procurement) tenders by keyword and " +
      "optional filters, returning structured results (tender number, title, " +
      "organisation, status, work area, due date, detail URL). " +
      "If the tool returns login_required, call ireps_login_start and walk the " +
      "user through the captcha + OTP relay, then retry this search. " +
      "IREPS rules: OTP can be requested at most twice per hour and the same " +
      "OTP is valid for a full day.",
    schema: {
      query: z
        .string()
        .min(3)
        .describe(
          "Tender search text: any 3+ consecutive characters of a tender title or item description, or a tender number / PLNO"
        ),
      filters: z
        .record(z.string())
        .optional()
        .describe(
          "Optional IREPS filters as key-value pairs, e.g. {'workArea': 'Works', 'tenderStage': 'Published', 'railwayZone': 'Central Railway', 'organisation': '...'}"
        ),
    },
    stake: "never_ask",
    enableAlerting: true,
    displayLabels: {
      running: "Searching IREPS tenders",
      done: "IREPS tender search",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
  {
    name: "ireps_get_tender",
    description:
      "Fetch one IREPS tender's detail page (dates, value, organisation, " +
      "document list) by its tender number or detail reference, as returned " +
      "by ireps_search.",
    schema: {
      tenderId: z
        .string()
        .min(1)
        .describe(
          "Tender number or detail reference from ireps_search results"
        ),
    },
    stake: "never_ask",
    enableAlerting: true,
    displayLabels: {
      running: "Fetching IREPS tender details",
      done: "IREPS tender details",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
  {
    name: "ireps_login_status",
    description:
      "Report the IREPS guest-session state: none, awaiting_captcha, " +
      "awaiting_otp, logged_in, or expired.",
    schema: {},
    stake: "never_ask",
    enableAlerting: true,
    displayLabels: {
      running: "Checking IREPS session",
      done: "IREPS session check",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
  {
    name: "ireps_login_start",
    description:
      "Start the IREPS guest-login relay. Returns a captcha image — show it " +
      "to the user and ask them to type the code, then pass it to " +
      "ireps_login_submit_captcha. No SMS is sent until the captcha is accepted.",
    schema: {},
    stake: "low",
    enableAlerting: true,
    displayLabels: {
      running: "Starting IREPS login",
      done: "IREPS captcha ready",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
  {
    name: "ireps_login_submit_captcha",
    description:
      "Submit the captcha code the user read from the ireps_login_start " +
      "image. On acceptance the sidecar clicks 'Get OTP' and the user's phone " +
      "receives the SMS OTP (IREPS allows at most two OTP requests per hour; " +
      "the same OTP is valid for a full day). Then collect the OTP from the " +
      "user and pass it to ireps_login_submit_otp.",
    schema: {
      captchaText: z
        .string()
        .min(1)
        .describe("The captcha code exactly as the user read it"),
    },
    stake: "low",
    enableAlerting: true,
    displayLabels: {
      running: "Submitting IREPS captcha",
      done: "IREPS captcha submitted",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
  {
    name: "ireps_login_submit_otp",
    description:
      "Submit the SMS OTP the user received on their registered mobile. On " +
      "success the IREPS session is stored and ireps_search works without " +
      "further login until it expires.",
    schema: {
      otp: z
        .string()
        .regex(/^\d{4,6}$/)
        .describe("The numeric OTP from the user's SMS"),
    },
    stake: "low",
    enableAlerting: true,
    displayLabels: {
      running: "Submitting IREPS OTP",
      done: "IREPS OTP submitted",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
] as const;

export const IREPS_SERVER = {
  serverInfo: {
    name: IREPS_SERVER_NAME,
    version: "1.0.0",
    description: IREPS_ACTION_DESCRIPTION,
    authorization: null,
    icon: "ActionGlobeAltIcon" as const,
    documentationUrl: null,
  },
  tools: IREPS_TOOLS_METADATA,
} as const satisfies ServerMetadata;

/**
 * Client-facing WhatsApp Connection types (ticket #459). The serialized
 * shape the workspace admin surface reads — no Sequelize models here
 * (BACK4).
 */

import type {
  WhatsAppCatalogLanguage,
  WhatsAppCatalogTemplateName,
} from "@app/lib/whatsapp/templates";

/** One standard-catalog entry's creation state (the connect flow's report). */
export type WhatsAppCatalogEntryOutcomeType = "created" | "existed" | "failed";

export interface WhatsAppCatalogEntryStateType {
  name: WhatsAppCatalogTemplateName;
  language: WhatsAppCatalogLanguage;
  outcome: WhatsAppCatalogEntryOutcomeType;
  remoteId: string | null;
  errorCode: number | null;
  errorSubcode: number | null;
  errorMessage: string | null;
}

/** The workspace's WhatsApp Connection as the admin surface sees it. */
export interface WhatsAppConnectionType {
  sId: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  /** The core OAuth connection id — token resolvable at send time. */
  oauthConnectionId: string;
  /** The connected workspace's feature-flag state at serialization time. */
  createdAt: string;
  catalogState: WhatsAppCatalogEntryStateType[];
}

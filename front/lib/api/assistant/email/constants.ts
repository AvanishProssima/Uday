import { isDevelopment } from "@app/types/shared/env";

export const ASSISTANT_EMAIL_SUBDOMAIN = isDevelopment()
  ? "dev.uday.help"
  : "uday.team";

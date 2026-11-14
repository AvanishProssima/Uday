import config from "@marketing/lib/api/config";
import { appendUTMParams } from "@marketing/lib/utils/utm";
import { useEffect } from "react";

// Redirect to the in-app sign-up screen (social connectors + email) instead
// of deep-linking the WorkOS hosted page. The screen carries utm_* params
// through to /api/workos/login, so attribution survives the extra hop.
export default function SignUpNextJS() {
  useEffect(() => {
    window.location.replace(appendUTMParams(`${config.getAppUrl()}/signup`));
  }, []);

  return null;
}

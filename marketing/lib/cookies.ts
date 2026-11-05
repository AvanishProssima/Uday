import type { UserType } from "@marketing/types/user";

export const UDAY_COOKIES_ACCEPTED = "uday-cookies-accepted";
export const UDAY_HAS_SESSION = "uday-has-session";

export function hasSessionIndicator(
  cookieValue: string | number | boolean | undefined
): boolean {
  return cookieValue === "1" || cookieValue === 1 || cookieValue === true;
}

export function hasCookiesAccepted(
  cookieValue: string | boolean | undefined,
  user?: UserType | null
): boolean {
  if (user) {
    return true;
  }

  return (
    cookieValue === "true" || cookieValue === "auto" || cookieValue === true
  );
}

export function shouldCheckGeolocation(
  cookieValue: string | boolean | undefined
): boolean {
  return cookieValue === undefined;
}

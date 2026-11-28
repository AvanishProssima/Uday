import { normalizeError } from "@app/types/shared/utils/error_utils";

/**
 * Failure of one AWS-backed source of the Cost & Architecture collector
 * (spec #505). A domain error, not an HTTP envelope: the collector records it on
 * the run and the dashboard renders it as the source's state.
 */
export class CostAwsError extends Error {
  constructor(
    readonly sourceId: CostAwsSourceId,
    message: string,
    options?: { cause: unknown }
  ) {
    super(message, options);
    this.name = "CostAwsError";
  }
}

export type CostAwsSourceId =
  | "account_identity"
  | "cost_explorer"
  | "ecs_inventory"
  | "alarms"
  | "budget";

function hasStringMessage(value: unknown): value is { message: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "message" in value &&
    typeof value.message === "string"
  );
}

function hasStringName(value: unknown): value is { name: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string"
  );
}

const ACCESS_DENIED_NAMES = new Set([
  "AccessDenied",
  "AccessDeniedException",
  "NotAuthorizedException",
  "UnauthorizedOperation",
  "UnrecognizedClientException",
  "InvalidClientTokenId",
]);

const ACCESS_DENIED_MESSAGE_FRAGMENTS = [
  "is not authorized to perform",
  "not authorized",
  "access denied",
  "unable to locate credentials",
  "the security token included in the request is invalid",
];

/**
 * True when an AWS call failed for lack of permission or credentials. The
 * collector ships before its read-only IAM policy is applied, so the dashboard
 * must be able to say "missing permission" rather than just "error".
 */
export function isAwsAccessDenied(err: unknown): boolean {
  const error = normalizeError(err);
  const name = hasStringName(error) ? error.name : "";
  const message = error.message.toLowerCase();
  return (
    ACCESS_DENIED_NAMES.has(name) ||
    ACCESS_DENIED_MESSAGE_FRAGMENTS.some((fragment) =>
      message.includes(fragment)
    )
  );
}

/** A credential-free, single-line description of a failed AWS call. */
export function describeAwsError(err: unknown): string {
  const error = normalizeError(err);
  const name = hasStringName(error) ? error.name : "";
  const raw = hasStringMessage(error) ? error.message : String(error);
  const message = raw.split("\n")[0].slice(0, 300);
  return name ? `${name}: ${message}` : message;
}

/** Wrap a failed AWS call in the collector's domain error for `sourceId`. */
export function awsSourceError(
  sourceId: CostAwsSourceId,
  err: unknown
): CostAwsError {
  const detail = describeAwsError(err);
  const hint = isAwsAccessDenied(err)
    ? " (missing IAM permission or credentials)"
    : "";
  return new CostAwsError(sourceId, `${detail}${hint}`, { cause: err });
}

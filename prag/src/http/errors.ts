import type { ActionError } from "../actions/types.js";

/** The one ActionError → HTTP mapping every route shares. */
const STATUS_FOR_ERROR: Record<ActionError["type"], number> = {
  validation: 400,
  not_found: 404,
  conflict: 409,
  apply_failed: 409,
  storage: 500,
};

export function errorBody(error: ActionError): {
  statusCode: number;
  payload: { error: ActionError };
} {
  return {
    statusCode: STATUS_FOR_ERROR[error.type],
    payload: { error },
  };
}

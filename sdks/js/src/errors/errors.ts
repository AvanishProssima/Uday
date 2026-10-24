import type { APIError } from "../types";

export interface BaseErrorOptions {
  requestId?: string;
  statusCode?: number;
  cause?: Error;
}

export abstract class UdayError extends Error {
  abstract readonly code: string;
  readonly requestId?: string;
  readonly statusCode?: number;
  readonly cause?: Error;

  constructor(message: string, options?: BaseErrorOptions) {
    super(message);
    this.name = this.constructor.name;
    this.requestId = options?.requestId;
    this.statusCode = options?.statusCode;
    this.cause = options?.cause;

    // Remove constructor call from stack trace so error points to throw site
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }

  get isRetryable(): boolean {
    return false;
  }

  toString(): string {
    let str = `${this.name} [${this.code}]: ${this.message}`;
    if (this.statusCode) {
      str += ` (status: ${this.statusCode})`;
    }
    if (this.requestId) {
      str += ` (requestId: ${this.requestId})`;
    }
    return str;
  }
}

export class UdayAuthenticationError extends UdayError {
  readonly code = "authentication_error";
}

export class UdayRateLimitError extends UdayError {
  readonly code = "rate_limit_error";
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options?: BaseErrorOptions & { retryAfterMs?: number }
  ) {
    super(message, options);
    this.retryAfterMs = options?.retryAfterMs;
  }

  override get isRetryable(): boolean {
    return true;
  }
}

export class UdayValidationError extends UdayError {
  readonly code = "validation_error";
  readonly field?: string;

  constructor(
    message: string,
    options?: BaseErrorOptions & { field?: string }
  ) {
    super(message, options);
    this.field = options?.field;
  }
}

export class UdayAgentError extends UdayError {
  readonly code = "agent_error";
  readonly agentId?: string;

  constructor(
    message: string,
    options?: BaseErrorOptions & { agentId?: string }
  ) {
    super(message, options);
    this.agentId = options?.agentId;
  }
}

export class UdayNetworkError extends UdayError {
  readonly code = "network_error";
  private readonly _isRetryable: boolean;

  constructor(
    message: string,
    options?: BaseErrorOptions & { isRetryable?: boolean }
  ) {
    super(message, options);
    this._isRetryable = options?.isRetryable ?? true;
  }

  override get isRetryable(): boolean {
    return this._isRetryable;
  }
}

export class UdayCancelledError extends UdayError {
  readonly code = "cancelled";

  constructor(message = "Operation cancelled") {
    super(message);
  }
}

export class UdayTimeoutError extends UdayError {
  readonly code = "timeout";
  readonly timeoutMs?: number;

  constructor(
    message: string,
    options?: BaseErrorOptions & { timeoutMs?: number }
  ) {
    super(message, options);
    this.timeoutMs = options?.timeoutMs;
  }

  override get isRetryable(): boolean {
    return true;
  }
}

export class UdayNotFoundError extends UdayError {
  readonly code = "not_found";
  readonly resourceType?: string;
  readonly resourceId?: string;

  constructor(
    message: string,
    options?: BaseErrorOptions & { resourceType?: string; resourceId?: string }
  ) {
    super(message, options);
    this.resourceType = options?.resourceType;
    this.resourceId = options?.resourceId;
  }
}

export class UdayPermissionError extends UdayError {
  readonly code = "permission_denied";
}

export class UdayServerError extends UdayError {
  readonly code = "server_error";

  override get isRetryable(): boolean {
    return true;
  }
}

export class UdayContentTooLargeError extends UdayError {
  readonly code = "content_too_large";
}

export class UdayUnknownError extends UdayError {
  readonly code = "unknown_error";
  readonly originalError?: APIError;

  constructor(
    message: string,
    options?: BaseErrorOptions & { originalError?: APIError }
  ) {
    super(message, options);
    this.originalError = options?.originalError;
  }
}

export type UdayErrorType =
  | UdayAuthenticationError
  | UdayRateLimitError
  | UdayValidationError
  | UdayAgentError
  | UdayNetworkError
  | UdayCancelledError
  | UdayTimeoutError
  | UdayNotFoundError
  | UdayPermissionError
  | UdayServerError
  | UdayContentTooLargeError
  | UdayUnknownError;

export type UdayErrorCode = UdayErrorType["code"];

const errorTypeMapping: Record<
  string,
  new (
    message: string,
    options?: BaseErrorOptions
  ) => UdayError
> = {
  not_authenticated: UdayAuthenticationError,
  invalid_api_key_error: UdayAuthenticationError,
  malformed_authorization_header_error: UdayAuthenticationError,
  workspace_auth_error: UdayAuthenticationError,
  rate_limit_error: UdayRateLimitError,
  invalid_request_error: UdayValidationError,
  invalid_pagination_parameters: UdayValidationError,
  missing_required_parameters: UdayValidationError,
  file_type_not_supported: UdayValidationError,
  conversation_not_found: UdayNotFoundError,
  agent_configuration_not_found: UdayNotFoundError,
  data_source_not_found: UdayNotFoundError,
  file_not_found: UdayNotFoundError,
  message_not_found: UdayNotFoundError,
  workspace_not_found: UdayNotFoundError,
  space_not_found: UdayNotFoundError,
  user_not_found: UdayNotFoundError,
  not_found: UdayNotFoundError,
  subscription_payment_failed: UdayPermissionError,
  plan_limit_error: UdayPermissionError,
  plan_message_limit_exceeded: UdayPermissionError,
  credits_exhausted: UdayPermissionError,
  user_cap_reached: UdayPermissionError,
  subscription_required: UdayPermissionError,
  workspace_can_use_product_required_error: UdayPermissionError,
  content_too_large: UdayContentTooLargeError,
  internal_server_error: UdayServerError,
  unexpected_network_error: UdayNetworkError,
};

const statusCodeMapping: Record<
  number,
  new (
    message: string,
    options?: BaseErrorOptions
  ) => UdayError
> = {
  401: UdayAuthenticationError,
  403: UdayPermissionError,
  404: UdayNotFoundError,
  408: UdayTimeoutError,
  413: UdayContentTooLargeError,
  429: UdayRateLimitError,
};

export function apiErrorToUdayError(
  apiError: APIError,
  statusCode?: number
): UdayError {
  const ErrorClass = errorTypeMapping[apiError.type];
  if (ErrorClass) {
    return new ErrorClass(apiError.message, { statusCode });
  }

  if (statusCode) {
    const StatusErrorClass = statusCodeMapping[statusCode];
    if (StatusErrorClass) {
      return new StatusErrorClass(apiError.message, { statusCode });
    }
    if (statusCode >= 500) {
      return new UdayServerError(apiError.message, { statusCode });
    }
  }

  return new UdayUnknownError(apiError.message, {
    statusCode,
    originalError: apiError,
  });
}

export function isUdayError(error: unknown): error is UdayError {
  return error instanceof UdayError;
}

export function isRetryableError(error: unknown): boolean {
  if (error instanceof UdayError) {
    return error.isRetryable;
  }
  return false;
}

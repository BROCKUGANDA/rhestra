/**
 * Shared API error catalog - the single source of truth for machine codes,
 * HTTP status and the human-friendly message shown in the UI.
 *
 * Every JSON error response from the app carries `{ error, message }` where
 * `error` is one of these codes. Client components resolve the message
 * through `friendlyError()` so server wording and UI wording never drift,
 * and unknown codes still degrade to a readable sentence.
 *
 * Client-safe: no server imports.
 */

export const ERROR_CODES = {
  invalid_body: {
    status: 400,
    message: "Some details are missing or malformed. Check the highlighted fields and try again.",
  },
  invalid_workspace: {
    status: 400,
    message: "Workspace IDs look like org_acme: lowercase letters, numbers and underscores.",
  },
  bad_origin: {
    status: 400,
    message: "The request came from an unexpected origin. Reload the page and retry.",
  },
  invalid_credentials: {
    status: 401,
    message: "Email or password is incorrect.",
  },
  unauthorized: {
    status: 401,
    message: "Sign in to continue.",
  },
  role_not_allowed: {
    status: 403,
    message: "That role cannot be self-assigned on this deployment.",
  },
  forbidden_role: {
    status: 403,
    message: "Your role is not authorized for this action.",
  },
  cross_origin_blocked: {
    status: 403,
    message: "Cross-origin requests are not allowed.",
  },
  email_taken: {
    status: 409,
    message: "An account with this email already exists. Sign in instead.",
  },
  rate_limited: {
    status: 429,
    message: "Too many attempts. Wait a moment and try again.",
  },
  locked: {
    status: 429,
    message: "Account temporarily locked after repeated failures. Try again in a few minutes.",
  },
  server_error: {
    status: 500,
    message: "The server hit an unexpected error. Nothing was changed - retry in a moment.",
  },
  payment_unavailable: {
    status: 503,
    message: "Payments are temporarily unavailable. Try again later.",
  },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ApiErrorBody {
  error: string;
  message?: string;
  /** Present on rate limits: seconds the client should wait. */
  retryAfterSeconds?: number;
  [extra: string]: unknown;
}

export function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(ERROR_CODES, code);
}

export function errorStatus(code: ErrorCode): number {
  return ERROR_CODES[code].status;
}

/** Catalog message, optionally overridden by a more specific server message. */
export function errorMessage(code: ErrorCode, detail?: string): string {
  return detail?.trim() || ERROR_CODES[code].message;
}

/**
 * Resolve a UI message from a parsed API error body. Prefers the server's
 * specific message, falls back to the catalog, then to a generic sentence
 * for codes this build does not know.
 */
export function friendlyError(body: ApiErrorBody | null | undefined, fallbackStatus?: number): string {
  if (body?.error && isErrorCode(body.error)) {
    return errorMessage(body.error, body.message);
  }
  if (body?.message?.trim()) return body.message.trim();
  if (body?.error) return `Request failed (${body.error}). Try again.`;
  if (fallbackStatus === 429) return ERROR_CODES.rate_limited.message;
  if (fallbackStatus && fallbackStatus >= 500) return ERROR_CODES.server_error.message;
  return ERROR_CODES.server_error.message;
}

/** Per-field errors the auth form can render under the input. */
export interface FieldErrors {
  email?: string;
  password?: string;
  workspace?: string;
  role?: string;
}

const FIELD_BY_CODE: Partial<Record<ErrorCode, keyof FieldErrors>> = {
  email_taken: "email",
  invalid_credentials: "email",
  invalid_workspace: "workspace",
  role_not_allowed: "role",
};

/** Map an API error body onto inline field errors (auth forms). */
export function fieldErrorsFrom(body: ApiErrorBody | null | undefined): FieldErrors {
  if (!body?.error || !isErrorCode(body.error)) return {};
  const field = FIELD_BY_CODE[body.error];
  if (!field) return {};
  return { [field]: errorMessage(body.error, body.message) };
}

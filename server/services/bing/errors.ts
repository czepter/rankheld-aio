/**
 * The errors every Bing call throws, so sync, connect flow and workers react
 * without knowing HTTP details. Messages are fixed texts built from the method
 * name and the class: nothing Bing answered is ever copied into one.
 */

export type BingErrorCode =
  | "AUTH_ERROR"
  | "PERMISSION_ERROR"
  | "RATE_LIMIT"
  | "SITE_NOT_FOUND"
  | "BAD_REQUEST"
  | "DEPRECATED"
  | "SCHEMA"
  | "TRANSIENT";

export class BingClientError extends Error {
  constructor(
    public code: BingErrorCode,
    /** The API method, e.g. `GetQueryStats`; the only detail a message carries. */
    public method?: string,
    public details: {
      /** HTTP status of the answer, when there was one. */
      status?: number;
      /** Bing's `ApiErrorCode` number, when the body had one. */
      apiErrorCode?: number;
      /** From `Retry-After`, in seconds. */
      retryAfterSeconds?: number;
    } = {},
  ) {
    super(method ? `Bing ${method} failed: ${code}` : `Bing failed: ${code}`);
    this.name = "BingClientError";
  }

  get status(): number | undefined {
    return this.details.status;
  }

  get retryAfterSeconds(): number | undefined {
    return this.details.retryAfterSeconds;
  }
}

/** Bing's `ApiErrorCode` enum names, for bodies that carry only `Message`. */
const API_CODE_BY_NAME: Record<string, number> = {
  internalerror: 1,
  unknownerror: 2,
  invalidapikey: 3,
  throttleuser: 4,
  throttlehost: 5,
  userblocked: 6,
  invalidurl: 7,
  invalidparameter: 8,
  toomanysites: 9,
  usernotfound: 10,
  notfound: 11,
  alreadyexists: 12,
  notallowed: 13,
  notauthorized: 14,
  unexpectedstate: 15,
  deprecated: 16,
};

function codeOfApiError(apiCode: number): BingErrorCode | null {
  switch (apiCode) {
    case 3:
    case 6:
      return "AUTH_ERROR";
    case 13:
    case 14:
      return "PERMISSION_ERROR";
    case 4:
    case 5:
      return "RATE_LIMIT";
    case 10:
    case 11:
      return "SITE_NOT_FOUND";
    case 7:
    case 8:
    case 9:
    case 12:
      return "BAD_REQUEST";
    case 16:
      return "DEPRECATED";
    case 1:
    case 2:
    case 15:
      return "TRANSIENT";
    default:
      return null;
  }
}

function apiCodeOfBody(body: unknown): number | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const inner =
    typeof record.d === "object" && record.d !== null
      ? (record.d as Record<string, unknown>)
      : record;
  const lower = Object.fromEntries(
    Object.entries(inner).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const numeric = lower.errorcode;
  if (typeof numeric === "number" && Number.isInteger(numeric)) return numeric;
  if (typeof numeric === "string" && /^\d+$/.test(numeric)) {
    return Number(numeric);
  }
  const message = lower.message;
  if (typeof message === "string") {
    return API_CODE_BY_NAME[message.trim().toLowerCase()] ?? null;
  }
  return null;
}

/** Whether a parsed 200 body is in fact an error answer. */
export function bodyIsApiError(body: unknown): boolean {
  return apiCodeOfBody(body) !== null && hasErrorShape(body);
}

function hasErrorShape(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const keys = Object.keys(body as Record<string, unknown>).map((key) =>
    key.toLowerCase(),
  );
  return keys.includes("errorcode");
}

/**
 * Maps an HTTP status and the parsed body (or null) to an error. The body's
 * `ErrorCode` wins over the status; without one the status decides.
 */
export function classifyBingError(
  status: number,
  body: unknown,
  method?: string,
  retryAfterSeconds?: number,
): BingClientError {
  const apiErrorCode = apiCodeOfBody(body) ?? undefined;
  const details = {
    status,
    ...(apiErrorCode === undefined ? {} : { apiErrorCode }),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
  if (status === 401) return new BingClientError("AUTH_ERROR", method, details);
  if (apiErrorCode !== undefined) {
    const code = codeOfApiError(apiErrorCode);
    if (code) return new BingClientError(code, method, details);
  }
  if (status === 429) return new BingClientError("RATE_LIMIT", method, details);
  if (status === 403) {
    return new BingClientError("PERMISSION_ERROR", method, details);
  }
  if (status >= 500 || status === 408) {
    return new BingClientError("TRANSIENT", method, details);
  }
  if (status >= 400) return new BingClientError("BAD_REQUEST", method, details);
  return new BingClientError("TRANSIENT", method, details);
}

/** The stored grant no longer works; only the user can fix that. */
export function isBingReauthError(error: unknown): boolean {
  return error instanceof BingClientError && error.code === "AUTH_ERROR";
}

/** Errors a retry of the same job cannot resolve. */
export function isPermanentBingError(error: unknown): boolean {
  return (
    error instanceof BingClientError &&
    (error.code === "AUTH_ERROR" ||
      error.code === "PERMISSION_ERROR" ||
      error.code === "SITE_NOT_FOUND" ||
      error.code === "BAD_REQUEST" ||
      error.code === "DEPRECATED")
  );
}

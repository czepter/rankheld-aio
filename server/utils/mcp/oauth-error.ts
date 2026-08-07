// RFC 6749 §5.2 / RFC 7591 §3.2.2 OAuth error codes. MCP clients such as
// Claude rely on these codes (especially `invalid_grant`) to decide when a
// stored token is unrecoverable and the authorization flow must be re-run.
export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "unsupported_response_type"
  | "invalid_scope"
  | "invalid_target"
  | "server_error";

export type OAuthError = Error & {
  statusCode: number;
  oauthError: OAuthErrorCode;
  errorDescription: string;
};

export function oauthError(
  statusCode: number,
  code: OAuthErrorCode,
  description: string,
): OAuthError {
  const error = new Error(description) as OAuthError;
  error.statusCode = statusCode;
  error.oauthError = code;
  error.errorDescription = description;
  return error;
}

export function isOAuthError(error: unknown): error is OAuthError {
  return (
    error instanceof Error &&
    typeof (error as Partial<OAuthError>).oauthError === "string" &&
    typeof (error as Partial<OAuthError>).statusCode === "number"
  );
}

export function toOAuthErrorResponse(error: unknown): {
  statusCode: number;
  body: { error: OAuthErrorCode; error_description: string };
} {
  if (isOAuthError(error)) {
    return {
      statusCode: error.statusCode,
      body: {
        error: error.oauthError,
        error_description: error.errorDescription,
      },
    };
  }
  return {
    statusCode: 500,
    body: {
      error: "server_error",
      error_description: "Unexpected OAuth error",
    },
  };
}

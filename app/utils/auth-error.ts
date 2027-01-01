/* Better Auth's error text is English and can give away internals, so a page
   shows a key of its own, chosen by code and status only. */

export type AuthContext =
  | "signIn"
  | "signUp"
  | "resetPassword"
  | "changePassword"
  | "changeEmail"
  | "updateUser"
  | "requestReset"
  | "verifyEmail";

export type AuthErrorLike = {
  code?: string;
  status?: number;
  message?: string;
};

/* A sign-in answers all of these alike: whether an address has an account is
   nobody's business. */
const WRONG_CREDENTIALS = new Set([
  "INVALID_EMAIL_OR_PASSWORD",
  "USER_NOT_FOUND",
  "INVALID_PASSWORD",
  "CREDENTIAL_ACCOUNT_NOT_FOUND",
  "INVALID_EMAIL",
]);

export function authErrorKey(
  error: AuthErrorLike | null | undefined,
  context: AuthContext,
): string {
  const code = error?.code ?? "";

  if (error?.status === 429) {
    if (code === "TOO_MANY_SIGN_IN_ATTEMPTS") {
      return "auth.errors.tooManySignInAttempts";
    }
    return "auth.errors.tooManyRequests";
  }
  if (
    context === "signIn" &&
    (WRONG_CREDENTIALS.has(code) || error?.status === 401)
  ) {
    return "auth.errors.invalidCredentials";
  }
  if (context === "changePassword" && code === "INVALID_PASSWORD") {
    return "auth.errors.currentPasswordWrong";
  }
  if (
    (context === "signUp" || context === "changeEmail") &&
    code.startsWith("USER_ALREADY_EXISTS")
  ) {
    return "auth.errors.emailInUse";
  }

  switch (code) {
    case "INVALID_TOKEN":
    case "TOKEN_EXPIRED":
      return "auth.errors.linkInvalid";
    case "PASSWORD_TOO_SHORT":
      return "auth.errors.passwordTooShort";
    case "PASSWORD_TOO_LONG":
      return "auth.errors.passwordTooLong";
    case "INVALID_EMAIL":
      return "auth.errors.emailInvalid";
    case "SESSION_EXPIRED":
    case "SESSION_NOT_FRESH":
      return "auth.errors.signInAgain";
    default:
      return "auth.errors.generic";
  }
}

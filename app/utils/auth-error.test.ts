import { describe, expect, it } from "vitest";

import { englishT, germanT } from "../test/locale-t";
import { authErrorKey, type AuthContext } from "./auth-error";

const CONTEXTS: AuthContext[] = [
  "signIn",
  "signUp",
  "resetPassword",
  "changePassword",
  "changeEmail",
  "updateUser",
  "requestReset",
  "verifyEmail",
];

describe("authErrorKey", () => {
  it("says too many attempts for a 429 before anything else", () => {
    for (const context of CONTEXTS) {
      expect(
        authErrorKey({ status: 429, code: "INVALID_PASSWORD" }, context),
      ).toBe("auth.errors.tooManyRequests");
    }
  });

  it("answers every wrong sign-in alike", () => {
    const keys = [
      { code: "USER_NOT_FOUND" },
      { code: "INVALID_PASSWORD" },
      { code: "CREDENTIAL_ACCOUNT_NOT_FOUND" },
      { code: "INVALID_EMAIL_OR_PASSWORD" },
      { code: "INVALID_EMAIL" },
      { status: 401 },
    ].map((error) => authErrorKey(error, "signIn"));

    expect(new Set(keys)).toEqual(new Set(["auth.errors.invalidCredentials"]));
  });

  it.each([
    ["changePassword", "INVALID_PASSWORD", "currentPasswordWrong"],
    ["resetPassword", "INVALID_TOKEN", "linkInvalid"],
    ["verifyEmail", "TOKEN_EXPIRED", "linkInvalid"],
    ["resetPassword", "PASSWORD_TOO_SHORT", "passwordTooShort"],
    ["signUp", "PASSWORD_TOO_LONG", "passwordTooLong"],
    ["signUp", "INVALID_EMAIL", "emailInvalid"],
    ["signUp", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "emailInUse"],
    ["changeEmail", "USER_ALREADY_EXISTS", "emailInUse"],
    ["updateUser", "SESSION_EXPIRED", "signInAgain"],
    ["changeEmail", "SESSION_NOT_FRESH", "signInAgain"],
    ["signUp", "REGISTRATION_FAILED", "generic"],
    ["updateUser", "SOMETHING_NEW", "generic"],
  ] as const)("%s %s is %s", (context, code, key) => {
    expect(authErrorKey({ code, status: 400 }, context)).toBe(
      `auth.errors.${key}`,
    );
  });

  it("never hands the server's text on, and every key has words", () => {
    for (const context of CONTEXTS) {
      for (const code of [undefined, "INVALID_PASSWORD", "INVALID_TOKEN"]) {
        const key = authErrorKey({ code, message: "raw text" }, context);
        expect(key).toMatch(/^auth\.errors\.\w+$/);
        expect(germanT(key)).not.toBe(key);
        expect(englishT(key)).not.toBe(key);
      }
    }
    expect(authErrorKey(undefined, "signIn")).toBe("auth.errors.generic");
  });
});

import { describe, expect, it } from "vitest";

import deAuthAccount from "~~/i18n/locales/de/auth-account";
import enAuthAccount from "~~/i18n/locales/en/auth-account";
import { authErrorKey } from "./auth-error";

describe("authErrorKey", () => {
  it("maps per-account sign-in 429 errors to the dedicated UX message in de and en", () => {
    expect(
      authErrorKey(
        { status: 429, code: "TOO_MANY_SIGN_IN_ATTEMPTS" },
        "signIn",
      ),
    ).toBe("auth.errors.tooManySignInAttempts");
    expect(deAuthAccount.auth.errors.tooManySignInAttempts).toContain(
      "Passwort",
    );
    expect(enAuthAccount.auth.errors.tooManySignInAttempts).toContain(
      "password",
    );
  });

  it("keeps generic 429 mapped to tooManyRequests", () => {
    expect(authErrorKey({ status: 429 }, "signIn")).toBe(
      "auth.errors.tooManyRequests",
    );
  });
});

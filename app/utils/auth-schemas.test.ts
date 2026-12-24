import { describe, expect, it } from "vitest";

import { englishT, germanT } from "../test/locale-t";
import { emailField, nameField, passwordField } from "./auth-schemas";

const messages = (
  schema: ReturnType<typeof emailField | typeof passwordField>,
  value: unknown,
) => schema.safeParse(value).error?.issues.map((issue) => issue.message) ?? [];

describe.each([
  [
    "de",
    germanT,
    {
      email: "Bitte gib deine E-Mail-Adresse ein.",
      invalid: "Bitte gib eine gültige E-Mail-Adresse ein.",
      password: "Bitte gib ein Passwort ein.",
      short: "Das Passwort braucht mindestens 8 Zeichen.",
      long: "Das Passwort darf höchstens 128 Zeichen haben.",
      name: "Bitte gib deinen Namen ein.",
    },
  ],
  [
    "en",
    englishT,
    {
      email: "Please enter your email address.",
      invalid: "Please enter a valid email address.",
      password: "Please enter a password.",
      short: "The password needs at least 8 characters.",
      long: "The password can have at most 128 characters.",
      name: "Please enter your name.",
    },
  ],
] as const)("auth fields in %s", (_locale, t, text) => {
  it.each([undefined, ""])("asks for a value when it is %j", (value) => {
    expect(messages(emailField(t), value)).toEqual([text.email]);
    expect(messages(passwordField(t), value)).toEqual([text.password]);
    expect(messages(nameField(t), value)).toEqual([text.name]);
  });

  it("says what is wrong with a value", () => {
    expect(messages(emailField(t), "jana@")).toEqual([text.invalid]);
    expect(messages(passwordField(t), "short")).toEqual([text.short]);
    expect(messages(passwordField(t), "x".repeat(129))).toEqual([text.long]);
    expect(messages(emailField(t), "jana@example.com")).toEqual([]);
    expect(messages(passwordField(t), "long-enough")).toEqual([]);
  });
});

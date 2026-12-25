/* The fields of the sign-in and account forms, with messages in the reader's
   language. A field that is missing or empty says so and nothing else. */
import { z } from "zod";

type Translate = (key: string) => string;

const required = (t: Translate, key: string) => {
  const error = () => t(key);
  return z.string({ error }).min(1, { error, abort: true });
};

export const emailField = (t: Translate) =>
  required(t, "auth.errors.emailRequired").check(
    z.email({ error: () => t("auth.errors.emailInvalid") }),
  );

export const passwordField = (t: Translate) =>
  required(t, "auth.errors.passwordRequired")
    .min(8, { error: () => t("auth.errors.passwordTooShort") })
    .max(128, { error: () => t("auth.errors.passwordTooLong") });

export const nameField = (t: Translate) =>
  required(t, "auth.errors.nameRequired")
    .min(2, { error: () => t("auth.errors.nameTooShort") })
    .max(64, { error: () => t("auth.errors.nameTooLong") });

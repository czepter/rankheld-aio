/* RANKH-128: the browser's own bubble covered the messages of the sign-in
   forms. They validate themselves now: no bubble, every case has a message of
   its own (also an empty field), and a refused submit puts the keyboard on the
   first wrong field. The server still checks on its own (registration.itest). */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { focusFirstInvalid } from "../utils/auth-schemas";

const FORMS = [
  ["/login", "app/pages/login.vue", ["email", "password"]],
  ["/register", "app/pages/register.vue", ["email", "password"]],
  ["/forgot-password", "app/pages/forgot-password.vue", ["email"]],
] as const;

describe.each(FORMS)("%s", (_path, file, fields) => {
  const page = readFileSync(file, "utf8");
  const form = page.match(/<form[\s\S]*?>/)?.[0] ?? "";

  it("shows no browser bubble", () => {
    expect(form).toMatch(/\snovalidate[\s>]/);
    /* A field that the browser would refuse by itself needs `novalidate`. */
    expect(page).toContain('type="email"');
  });

  it("has a message for every field, an empty one included", () => {
    for (const field of fields) {
      expect(page).toMatch(new RegExp(`${field}: ${field}Field\\(t\\)`));
      expect(page).toContain(`name="${field}"`);
    }
  });

  it("puts the keyboard on the first wrong field after a refused submit", () => {
    expect(page).toContain('ref="form"');
    expect(page).toMatch(/handleSubmit\([\s\S]*\}, onInvalid\)/);
    expect(page).toContain("focusFirstInvalid(form.value)");
  });
});

describe("focusFirstInvalid", () => {
  it("focuses the first field marked invalid", () => {
    const field = { focus: vi.fn() };
    const querySelector = vi.fn(() => field);

    expect(focusFirstInvalid({ querySelector })).toBe(true);
    expect(querySelector).toHaveBeenCalledWith('[aria-invalid="true"]');
    expect(field.focus).toHaveBeenCalledOnce();
  });

  it("does nothing without a form or a wrong field", () => {
    expect(focusFirstInvalid(null)).toBe(false);
    expect(focusFirstInvalid({ querySelector: () => null })).toBe(false);
  });
});

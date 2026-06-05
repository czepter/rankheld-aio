import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("forgot password page", () => {
  it("requests password resets through Better Auth's supported endpoint", () => {
    const page = readFileSync("app/pages/forgot-password.vue", "utf8");

    expect(page).toContain("requestPasswordReset");
    expect(page).toContain('"/api/auth/request-password-reset"');
    expect(page).not.toContain("forgetPassword");
    expect(page).not.toContain('"/api/auth/forget-password"');
  });
});

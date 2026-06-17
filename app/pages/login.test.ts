import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("login remember me", () => {
  it("renders a localized remember-me switch in the login form", () => {
    const page = read("app/pages/login.vue");
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");

    expect(page).toContain("<Switch");
    expect(page).toContain('import { Switch } from "~/components/ui/switch"');
    expect(page).toContain('id="login-remember-me"');
    expect(page).toContain('name="rememberMe"');
    expect(page).toContain('$t("auth.login.rememberMe")');
    expect(de).toContain('rememberMe: "Angemeldet bleiben"');
    expect(en).toContain('rememberMe: "Remember me"');
  });

  it("submits the switch value to Better Auth email sign-in", () => {
    const page = read("app/pages/login.vue");

    expect(page).toContain("rememberMe: z.boolean()");
    expect(page).toContain("rememberMe: false");
    expect(page).toContain("rememberMe: values.rememberMe");
    expect(page).not.toContain("z.boolean().default(false)");
  });

  it("precomputes localized auth links instead of calling localePath in the template", () => {
    const page = read("app/pages/login.vue");
    const template = page.split("<template>")[1] ?? "";

    expect(page).toContain(
      'const forgotPasswordPath = localePath("/forgot-password")',
    );
    expect(page).toContain('const registerPath = localePath("/register")');
    expect(template).toContain(':to="forgotPasswordPath"');
    expect(template).toContain(':to="registerPath"');
    expect(template).not.toContain("localePath(");
  });
});

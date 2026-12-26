/* RANKH-103: the way from sign-in to the first data has no dead ends. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";

const read = (path: string) => readFileSync(path, "utf8");

describe("first use", () => {
  it("asks for an account on the login page, not whether one exists", () => {
    const page = read("app/pages/login.vue");
    expect(page).toContain('$t("auth.login.noAccountPrompt")');
    expect(page).not.toContain("auth.register.haveAccount");
    expect(de.auth.login.noAccountPrompt).toBe("Noch kein Konto?");
    expect(en.auth.login.noAccountPrompt).toBe("No account yet?");
  });

  it.each(["login", "register", "onboarding"])(
    "names Rankheld in the logo of /%s",
    (name) => {
      const logo = read(`app/pages/${name}.vue`).match(
        /<span class="text-sm font-bold tracking-tight text-foreground">\s*([^<]+?)\s*<\/span>/,
      );
      expect(logo?.[1]).toBe("Rankheld");
    },
  );

  it("names the password button for screen readers", () => {
    const input = read("app/components/ui/input/Input.vue");
    expect(input).not.toContain('aria-label="Toggle"');
    expect(input).toContain("$t('input.hidePassword')");
    expect(input).toContain("$t('input.showPassword')");
    expect(de.input).toEqual({
      showPassword: "Passwort anzeigen",
      hidePassword: "Passwort verbergen",
    });
    expect(en.input).toEqual({
      showPassword: "Show password",
      hidePassword: "Hide password",
    });
  });

  it("has no empty about page and no link to one", () => {
    expect(existsSync("app/pages/about.vue")).toBe(false);
    expect(read("app/stores/link-groups.ts")).not.toContain("/about");
    expect("about" in de.meta).toBe(false);
    expect("about" in en.meta).toBe(false);
  });

  it("offers a way on when the property list is empty or failed", () => {
    const form = read("app/components/app/GscPropertySelectForm.vue");
    expect(form).toContain("$emit('reload')");
    expect(form).toContain(':href="switchAccountHref"');
    expect(form).toContain('href="https://search.google.com/search-console"');
    const page = read("app/pages/project/[project]/gsc-select.vue");
    expect(page).toContain('selectAccount: "1"');
    expect(page.match(/@reload="refresh\(\)"/g)).toHaveLength(2);
    expect(de.gscSelect).toMatchObject({
      reload: "Erneut laden",
      switchAccount: "Anderes Google-Konto wählen",
    });
  });

  it("shows the cancel notice on the dashboard in both languages", () => {
    const page = read("app/pages/dashboard.vue");
    expect(page).toContain('"gscOauth.cancelled"');
    expect(page).toContain('"gscOauth.expired"');
    expect(page).toContain("withoutGscOauthNotice(route.query)");
    expect(de.gscOauth).toEqual({
      cancelled:
        "Google wurde nicht verbunden. Du kannst es jederzeit erneut versuchen.",
      reconnect: "Erneut verbinden",
      expired: expect.any(String),
    });
    expect(en.gscOauth.reconnect).toBe("Connect again");
  });
});

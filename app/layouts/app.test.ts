import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layout = () => readFileSync("app/layouts/app.vue", "utf8");

describe("app layout shell", () => {
  it("keeps page scrolling inside main so header and sidebar stay fixed", () => {
    expect(layout()).toContain("grid h-screen overflow-hidden");
    expect(layout()).toContain("overflow-y-auto");
  });

  it("is a 58px header over a 244px sidebar and a rounded content panel", () => {
    expect(layout()).toContain("grid-template-columns: 244px minmax(0, 1fr)");
    expect(layout()).toContain("grid-template-rows: 58px minmax(0, 1fr)");
    expect(layout()).toContain("&quot;topbar topbar&quot;");
    expect(layout()).toMatch(/<main[\s\S]*rounded-tl-xl bg-surface/);
  });

  it("is the shell of the Search Console property picker too", () => {
    const picker = readFileSync(
      "app/pages/project/[project]/gsc-select.vue",
      "utf8",
    );

    expect(picker).toContain('<NuxtLayout v-else name="app">');
    expect(picker).not.toContain("<AppSidebar");
  });

  it("puts wordmark, theme switch, account and data pill in the header", () => {
    const topbar = readFileSync("app/components/app/AppTopbar.vue", "utf8");

    expect(topbar).toContain("localePath('/dashboard')");
    expect(topbar).toContain("font-serif");
    expect(topbar).toContain("<AppThemeSwitch />");
    expect(topbar).toContain("localePath('/account')");
    expect(topbar).toContain("shell.dataThrough");
    // The pill shows the newest data day, never the last sync time.
    expect(topbar).toContain("useProjectDataFreshness");
    expect(topbar).not.toContain("lastSyncAt");
    // No global search, help or notification centre exists, so none is drawn.
    expect(topbar).not.toMatch(/lucide:(search|bell|help)/);
  });

  it("switches the theme in both directions and persists the choice", () => {
    const themeSwitch = readFileSync(
      "app/components/app/ThemeSwitch.vue",
      "utf8",
    );

    expect(themeSwitch).toContain(
      'colorMode.preference = colorMode.value === "dark" ? "light" : "dark";',
    );
    expect(themeSwitch).toContain(":aria-label=\"$t('colorMode.toggle')\"");

    const config = readFileSync("nuxt.config.ts", "utf8");
    expect(config).toMatch(
      /colorMode: \{\s*preference: "system",\s*fallback: "dark",\s*classSuffix: ""/,
    );
  });

  it("does not read the preference the old dark default stored", () => {
    const config = readFileSync("nuxt.config.ts", "utf8");
    const key = config.match(/colorMode: \{[^}]*?storageKey: "([^"]+)"/)?.[1];

    // The module writes its preference on the first load, so every browser
    // that opened the old app holds "dark" under the default key.
    expect(key).toBe("rankheld-color-mode");
    expect(key).not.toBe("nuxt-color-mode");
  });
});

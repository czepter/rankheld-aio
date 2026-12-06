import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const layout = () => readFileSync("app/layouts/app.vue", "utf8");

describe("app layout shell", () => {
  it("keeps page scrolling inside main so header and sidebar stay fixed", () => {
    expect(layout()).toContain("grid h-dvh overflow-clip overscroll-none");
    expect(layout()).toContain("overflow-y-auto overscroll-contain");
  });

  it("clips the shell instead of hiding it, so focus cannot scroll it", () => {
    // overflow-hidden still scrolls programmatically (focus, scrollIntoView)
    // and pushed the header and sidebar out of view.
    expect(layout()).not.toContain("overflow-hidden bg-shell");
    expect(readFileSync("app/components/app/AppSidebar.vue", "utf8")).toContain(
      "overflow-y-auto overscroll-contain",
    );
  });

  it("is a 58px header over a 244px sidebar and a rounded content panel", () => {
    expect(layout()).toContain("grid-rows-[58px_minmax(0,1fr)]");
    expect(layout()).toContain("md:grid-cols-[244px_minmax(0,1fr)]");
    expect(layout()).toContain('<AppTopbar class="col-span-full" />');
    expect(layout()).toMatch(/<main[\s\S]*bg-surface md:rounded-tl-xl/);
  });

  it("drops the sidebar column below md with CSS alone", () => {
    // One column and no sidebar until md, so a direct load on a phone is right
    // before hydration: no inline style and nothing decided by script.
    expect(layout()).toContain("grid-cols-[minmax(0,1fr)]");
    expect(layout()).toContain('<AppSidebar class="max-md:hidden" />');
    expect(layout()).not.toContain("style=");
    expect(layout()).not.toContain("<script");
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
    expect(topbar).toContain("<AppGlobalSearch />");
    expect(topbar).toContain("<AppNotifications />");
    // No help centre exists, so none is drawn.
    expect(topbar).not.toMatch(/lucide:help/);
  });

  it("opens the one sidebar as a drawer from the header below md", () => {
    const topbar = readFileSync("app/components/app/AppTopbar.vue", "utf8");
    const drawer = readFileSync("app/components/app/AppNavDrawer.vue", "utf8");

    // Left of the wordmark.
    expect(topbar.indexOf("<AppNavDrawer />")).toBeGreaterThan(-1);
    expect(topbar.indexOf("<AppNavDrawer />")).toBeLessThan(
      topbar.indexOf("<NuxtLink"),
    );
    // SheetTrigger carries aria-expanded and gets the focus back.
    expect(drawer).toMatch(
      /<SheetTrigger as-child>\s*<button[\s\S]*md:hidden[\s\S]*:aria-label="\$t\('shell\.openNav'\)"/,
    );
    expect(drawer).toContain('side="left"');
    expect(drawer).toContain("<SheetTitle");
    expect(drawer).toContain("shell.navTitle");
    // The same component as in the shell, never a second nav definition.
    expect(drawer).toContain("<AppSidebar");
    expect(drawer).not.toContain("useAppNav");
  });

  it("closes the drawer on a chosen link, a route change and from md up", () => {
    const drawer = readFileSync("app/components/app/AppNavDrawer.vue", "utf8");
    const sidebar = readFileSync("app/components/app/AppSidebar.vue", "utf8");

    expect(drawer).toContain('@navigate="close"');
    expect(drawer).toContain("watch(() => route.fullPath, close);");
    expect(drawer).toContain('useMediaQuery("(min-width: 48rem)")');
    // Every link reports itself, also those in the property dropdown, whose
    // menu is rendered outside the drawer.
    const links = sidebar.match(/<NuxtLink\b[^>]*>/g) ?? [];
    expect(links.length).toBeGreaterThanOrEqual(7);
    for (const link of links) {
      expect(link).toContain("@click=\"emit('navigate')\"");
    }
  });

  it("keeps ids unique with a second sidebar in the drawer", () => {
    const sidebar = readFileSync("app/components/app/AppSidebar.vue", "utf8");

    expect(sidebar).toContain("const uid = useId();");
    expect(sidebar).toContain(':id="groupId(entry.key)"');
    expect(sidebar).toContain(':aria-controls="groupId(entry.key)"');
    expect(sidebar).not.toContain("`nav-group-");
  });

  it("names the menu button and the drawer in both languages", () => {
    for (const locale of ["de", "en"]) {
      const messages = readFileSync(`i18n/locales/${locale}.ts`, "utf8");

      expect(messages).toMatch(
        /shell: \{\s*dataThrough: "[^"]+",\s*openNav: "[^"]+",\s*navTitle: "[^"]+",/,
      );
    }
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

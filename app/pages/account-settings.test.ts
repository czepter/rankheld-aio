import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("account settings routes", () => {
  it("uses /account as a redirect entry point to the profile settings subpage", () => {
    const page = read("app/pages/account/index.vue");

    expect(page).toContain('definePageMeta({ middleware: "auth"');
    expect(page).toContain('localePath("/account/profile")');
    expect(page).toContain("navigateTo");
  });

  it("provides real settings subpages that share the settings shell", () => {
    const routes = [
      "app/pages/account/profile.vue",
      "app/pages/account/email.vue",
      "app/pages/account/security.vue",
      "app/pages/account/mcp/index.vue",
      "app/pages/account/costs.vue",
      "app/pages/account/tracking.vue",
      "app/pages/account/sessions.vue",
    ];

    for (const route of routes) {
      expect(existsSync(route), `${route} should exist`).toBe(true);
      expect(read(route)).toContain("AppAccountSettingsShell");
    }
  });

  it("uses Nuxt's resolved app component name for the settings shell", () => {
    const components = read(".nuxt/components.d.ts");
    const profile = read("app/pages/account/profile.vue");

    expect(components).toContain("AppAccountSettingsShell");
    expect(profile).toContain("<AppAccountSettingsShell");
    expect(profile).not.toContain("<AccountSettingsShell");
  });

  it("renders the settings nav as an unframed side nav", () => {
    const shell = read("app/components/app/AccountSettingsShell.vue");

    expect(shell).toContain("/account/profile");
    expect(shell).not.toContain("/account/mcp/setup");
    expect(shell).not.toContain("mcpSetup");
    expect(shell).toContain("border-l-2");
    expect(shell).not.toContain("prototype-card");
    expect(shell).not.toContain("bg-card p-");
  });

  it("uses localized labels for settings navigation", () => {
    const shell = read("app/components/app/AccountSettingsShell.vue");
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");

    expect(shell).toContain('t("account.nav.profile")');
    expect(shell).toContain("{{ item.label }}");
    expect(shell).not.toContain('label: "Profile"');
    expect(de).toContain("nav:");
    expect(en).toContain("nav:");
  });

  it("keeps existing Better Auth account operations on dedicated pages", () => {
    expect(read("app/pages/account/profile.vue")).toContain("updateUser");
    expect(read("app/pages/account/email.vue")).toContain("changeEmail");
    expect(read("app/pages/account/security.vue")).toContain("changePassword");
  });

  it("keeps profile page copy localized", () => {
    const profile = read("app/pages/account/profile.vue");
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");

    expect(profile).toContain('$t("account.profile.emailManaged")');
    expect(profile).not.toContain("Email changes are managed");
    expect(de).toContain("emailManaged:");
    expect(en).toContain("emailManaged:");
  });

  it("redirects the old MCP setup route without rendering the shell", () => {
    const setup = read("app/pages/account/mcp/setup.vue");

    expect(setup).toContain('localePath("/account/mcp")');
    expect(setup).toContain("navigateTo");
    expect(setup).not.toContain("AppAccountSettingsShell");
    expect(read("i18n/locales/de.ts")).not.toContain("mcpSetup");
    expect(read("i18n/locales/en.ts")).not.toContain("mcpSetup");
  });

  it("shows each MCP fact once on the merged page", () => {
    const page = read("app/pages/account/mcp/index.vue");
    const count = (needle: string) => page.split(needle).length - 1;

    expect(count("const scopes = [")).toBe(1);
    expect(count('v-for="scope in scopes"')).toBe(1);
    expect(count('id="mcp-server-url"')).toBe(1);
    expect(count("authorizeUrl.value")).toBe(1);
    expect(count("consent.createdAt")).toBe(1);
    expect(page).toContain("scopeCount(consent.scope)");
  });

  it("adds MCP client examples, OAuth URLs and scopes to the access page", () => {
    const setup = read("app/pages/account/mcp/index.vue");

    expect(setup).toContain("ChatGPT Apps");
    expect(setup).toContain("Claude Code");
    expect(setup).toContain("Codex");
    expect(setup).toContain("codex mcp login rankheld");
    expect(setup).toContain("claude mcp add");
    expect(setup).toContain("RANKHELD_MCP_TOKEN");
    expect(setup).toContain("/api/oauth/authorize");
    expect(setup).toContain("rankheld:project:read");
    expect(setup).toContain("rankheld:keyword:write");
    expect(setup).toContain("offline_access");
  });

  it("does not publish local or private third-party MCP connector config", () => {
    const setup = read("app/pages/account/mcp/index.vue");

    expect(setup).not.toContain("/Users/christian");
    expect(setup).not.toContain("n8n.czpt.de");
    expect(setup).not.toContain("@bschauer/strapi-mcp-server");
    expect(setup).not.toContain("authorization:Bearer <n8n-token>");
  });

  it("advertises keyword write scope on the MCP access page", () => {
    const access = read("app/pages/account/mcp/index.vue");

    expect(access).toContain("rankheld:keyword:write");
  });

  it("initializes MCP URLs from the request origin during SSR", () => {
    const page = read("app/pages/account/mcp/index.vue");

    expect(page).toContain("useRequestURL");
    expect(page).not.toContain('ref("https://aio.rankheld.de")');
  });

  it("wires the connected clients card to the consent API with a revoke action", () => {
    const access = read("app/pages/account/mcp/index.vue");

    expect(access).toContain("/api/account/mcp/consents");
    expect(access).toContain("revokeConsent");
    expect(access).not.toContain(
      "Active MCP client listing and per-client revocation will appear here",
    );
  });

  it("exposes a visible chart annotation creation control", () => {
    const chart = read("app/components/app/PrototypeTrendChart.vue");

    expect(chart).toContain('aria-label="Notiz hinzufügen"');
    expect(chart).toContain("openAnnotationDialog(hoverPoint)");
  });

  it("lists Kosten and Tracking after MCP and no notifications item", () => {
    const shell = read("app/components/app/AccountSettingsShell.vue");
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");

    const mcp = shell.indexOf('t("account.nav.mcp")');
    const costs = shell.indexOf('t("account.nav.costs")');
    const tracking = shell.indexOf('t("account.nav.tracking")');
    expect(mcp).toBeGreaterThan(-1);
    expect(costs).toBeGreaterThan(mcp);
    expect(tracking).toBeGreaterThan(costs);
    expect(shell).toContain('localePath("/account/costs")');
    expect(shell).toContain('localePath("/account/tracking")');
    expect(shell).not.toMatch(/notification/i);
    expect(de).toContain('costs: "Kosten"');
    expect(en).toContain('costs: "Costs"');
  });

  it("renders the cost overview with budget field, KPIs and project rows", () => {
    const page = read("app/pages/account/costs.vue");

    expect(page).toContain("/api/account/tracking-costs");
    expect(page).toContain('method: "PATCH"');
    expect(page).toContain("monthlyBudgetUsd");
    expect(page).toContain("formatUsdEstimate");
    for (const key of [
      "typical",
      "worstCase",
      "headroom",
      "keywords",
      "byProject",
      "hint",
    ]) {
      expect(page).toContain(`account.costs.${key}`);
    }
    expect(page).toContain("/settings/serp-tracking");
    expect(page).toContain("text-destructive");
  });

  it("renders the tracking defaults form and sends only changed keys", () => {
    const page = read("app/pages/account/tracking.vue");

    expect(page).toContain("/api/account/tracking");
    expect(page).toContain("trackingDefaultsPatch");
    expect(page).toContain("clearTrackingDefaultsPatch");
    expect(page).toContain('$t("account.tracking.reset")');
    expect(page).toContain("AppSerpLocationPicker");
    expect(page).toContain("SERP_FETCH_FREQUENCIES");
    expect(page).toContain(`t("account.tracking.saved")`);
    expect(page).toContain("$toast.success(successMessage)");
    expect(page).toContain("status === 400");
  });

  it("keeps the cost copy honest about the daily versus weekly ratio", () => {
    expect(read("i18n/locales/de.ts")).toContain("Siebenfache von wöchentlich");
    expect(read("i18n/locales/en.ts")).toContain("seven times");
  });

  it("blocks keyword dialogs over budget and prefills account defaults", () => {
    const track = read("app/components/app/TrackKeywordDialog.vue");
    const detail = read("app/components/app/KeywordDetailTrackingDialog.vue");
    const keywords = read(
      "app/pages/project/[project]/serp-tracking/keywords/index.vue",
    );

    expect(track).toContain("useAccountTracking()");
    expect(track).toContain("estimate?.budget?.exceeds");
    expect(track).toContain("budgetExceededFromError");
    expect(detail).toContain("overBudget");
    expect(detail).toContain("budgetExceededFromError");
    expect(keywords).toContain("budgetExceededFromError");
  });
});

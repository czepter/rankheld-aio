/* The settings sub-page for Google and Bing, the entry that leads to it and the
   Bing site picker: what each one is wired to. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const settings = read("./project/[project]/settings.vue");
const page = read("./project/[project]/settings/search-console.vue");
const select = read("./project/[project]/bing-select.vue");
const google = read("../components/app/GoogleConnectionCard.vue");
const bing = read("../components/bing/BingConnectionCard.vue");

describe("settings navigation entry", () => {
  it("keeps the route and renames the entry to Search Performance", () => {
    expect(settings).toContain('key: "search-console"');
    expect(settings).toContain("`${base}/search-console`");
    expect(settings).toContain('t("settingsNav.searchPerformance")');
    expect(settings).not.toContain('label: "Search Console"');
    expect(de.settingsNav.searchPerformance).toBe("Search Performance");
    expect(en.settingsNav.searchPerformance).toBe("Search Performance");
  });

  it("shows attention when either source needs it, a source not connected does not", () => {
    expect(settings).toContain("searchPerformanceDot(");
    expect(settings).toContain("syncNavDot(syncOverview.value.property)");
    expect(settings).toContain("bingNavDot(bingStatus.value)");
  });
});

describe("Search Performance sub-page", () => {
  it("puts the Google card above the Bing card and one log below both", () => {
    const google = page.indexOf("<AppGoogleConnectionCard");
    const bing = page.indexOf("<BingConnectionCard");
    const log = page.indexOf('$t("searchConsole.sync.history")');

    expect(google).toBeGreaterThan(-1);
    expect(bing).toBeGreaterThan(google);
    expect(log).toBeGreaterThan(bing);
    expect(page.match(/<AppPrototypeDataTable/g)).toHaveLength(1);
  });

  it("labels every log row with its source", () => {
    expect(page).toContain('type.startsWith("bing-")');
    expect(page).toContain("bing.sync.source");
  });

  it("hands the OAuth problem of the return address to the Bing card", () => {
    expect(page).toContain("route.query.bing");
    expect(page).toContain(':problem="bingProblem"');
    expect(bing).toContain("missing-refresh-token");
  });

  it("refreshes both sources on a project event and after a Bing action", () => {
    expect(page).toContain("Promise.all([refresh(), refreshBing()])");
    expect(page).toContain('@refresh="refreshAll"');
  });
});

describe("connection cards", () => {
  it("keeps the Google actions on their routes", () => {
    expect(google).toContain("/api/gsc/oauth-start");
    expect(google).toContain("returnTo=settings-syncs");
    expect(google).toContain("/gsc-sync");
    expect(google).toContain("/gsc-connect");
  });

  it("sends Bing through its own OAuth start and back to this page", () => {
    expect(bing).toContain("/api/bing/oauth-start?projectCuid=");
    expect(bing).toContain("returnTo=settings-bing");
    expect(bing).toContain("/bing/sync");
    expect(bing).toContain("/bing/connect");
  });

  it("asks before it deletes the stored Bing data", () => {
    expect(bing).toContain("disconnectDialogOpen");
    expect(de.bing.settings.disconnectWarning).toContain("gelöscht");
    expect(en.bing.settings.disconnectWarning).toContain("deleted");
  });
});

describe("bing-select", () => {
  it("lists verified sites of the connection and preselects the suggested one", () => {
    expect(select).toContain("/api/bing/connections/");
    expect(select).toContain("site.verified");
    expect(select).toContain("data.value.suggestedSiteUrl");
  });

  it("connects with the connection id and the site, as a reconnect from settings", () => {
    expect(select).toContain("bingConnectionId: connectionId.value");
    expect(select).toContain("siteUrl: selectedSiteUrl.value");
    expect(select).toContain("reconnect: reconnect.value");
    expect(select).toContain('route.query.returnTo === "settings-bing"');
    expect(select).toContain("/settings/search-console");
  });

  it("has no backfill control and no native select", () => {
    expect(select).not.toContain("backfill");
    expect(select).not.toContain("<select");
  });
});

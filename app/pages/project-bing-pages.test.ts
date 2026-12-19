/* The Bing-only pages: what each one is wired to, and that every key they read
   exists in both languages. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { BING_ISSUE_FLAGS } from "../../shared/utils/bing-issues";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const crawl = read("./project/[project]/search-console/crawl.vue");
const submit = read("./project/[project]/search-console/submit.vue");
const backlinks = read("./project/[project]/search-console/backlinks.vue");
const nav = read("../composables/useAppNav.ts");

const leaves = (value: unknown, prefix = ""): string[] =>
  typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, next]) =>
        leaves(next, prefix ? `${prefix}.${key}` : key),
      )
    : [prefix];

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(strings)
      : [];

describe("placement", () => {
  it("sits at the routes the Bing block of the sidebar group links to", () => {
    for (const route of ["crawl", "submit", "backlinks"]) {
      expect(nav).toContain(`/search-console/${route}`);
    }
  });

  it("wraps each page in the connect gate and the app layout", () => {
    for (const page of [crawl, submit, backlinks]) {
      expect(page).toContain("<BingConnectGate");
      expect(page).toContain('layout: "app"');
      expect(page).toContain('middleware: "auth"');
    }
  });

  it("has no source switch, native select or Google data", () => {
    for (const page of [crawl, submit, backlinks]) {
      expect(page).not.toContain("SourceSwitch");
      expect(page).not.toContain("<select");
      expect(page).not.toContain("search-console/overview");
    }
  });
});

describe("Crawl & Index", () => {
  it("reads the crawl series for the chosen period and the issue list", () => {
    expect(crawl).toContain('"bing/crawl"');
    expect(crawl).toContain('"bing/crawl-issues"');
    expect(crawl).toContain("startDate: filters.value.startDate");
    expect(crawl).toContain("<BingIssueList");
  });

  it("draws the response codes from the newest crawl day", () => {
    expect(crawl).toContain("crawlStatusSegments(crawl.value?.latest");
  });
});

describe("URL-Einreichung", () => {
  it("asks the quota in the browser and only with working access", () => {
    expect(submit).toContain("/bing/quota");
    expect(submit).toContain("server: false");
    expect(submit).toContain('status.value.gate === "ok"');
  });

  it("shows the submission log and refreshes it after a submission", () => {
    expect(submit).toContain('"bing/submissions"');
    expect(submit).toContain("log.refresh()");
    expect(submit).toContain("<BingSubmitForm");
    expect(submit).toContain("<BingQuotaCard");
  });
});

describe("Backlinks", () => {
  it("reads the link counts and the link totals, and opens links per page", () => {
    expect(backlinks).toContain('"bing/link-counts"');
    expect(backlinks).toContain('"bing/crawl"');
    expect(backlinks).toContain("<BingUrlLinks");
    expect(backlinks).toContain("has-row-detail");
  });
});

describe("copy", () => {
  it("has the same keys in German and English", () => {
    for (const part of ["crawl", "submit", "backlinks"] as const) {
      expect(leaves(en.bing[part]).sort()).toEqual(
        leaves(de.bing[part]).sort(),
      );
    }
  });

  it("words every issue flag Bing reports, and the unknown one", () => {
    for (const flag of BING_ISSUE_FLAGS) {
      expect(de.bing.crawl.issueFlags).toHaveProperty(flag.key);
      expect(en.bing.crawl.issueFlags).toHaveProperty(flag.key);
    }
    expect(de.bing.crawl.issueFlags.unknown).toBeTruthy();
  });

  it("words every result of a submission and every reason for skipping", () => {
    for (const result of ["sent", "quota_exceeded", "rejected", "error"]) {
      expect(de.bing.submit.results).toHaveProperty(result);
      expect(en.bing.submit.results).toHaveProperty(result);
    }
    for (const reason of ["otherHost", "duplicate", "invalid", "batchLimit"]) {
      expect(de.bing.submit.skipped).toHaveProperty(reason);
    }
  });

  it("keeps explainer sentences and keyboard hints out", () => {
    const text = [
      ...strings(de.bing.crawl),
      ...strings(de.bing.submit),
      ...strings(de.bing.backlinks),
    ].join("\n");
    expect(text).not.toMatch(/IndexNow|Esc|Enter|Strg/);
  });
});

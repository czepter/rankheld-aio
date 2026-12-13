import { describe, expect, it } from "vitest";

import type { StructuredDataSummary } from "~~/shared/types/structured-data";
import de from "../../../../i18n/locales/de";
import en from "../../../../i18n/locales/en";
import { extractPageSignals } from "../../crawl/extract-page-signals";
import {
  AUDIT_CHECKS,
  GRAPH_CHECKS,
  GROUP_CHECKS,
  judgePage,
  redirectPaths,
  RUN_CHECKS,
  type PageFacts,
  type RedirectRow,
  type RunFacts,
} from "../checks/registry";

const URL_ = "https://example.com/a";

/** A page with nothing to report. */
function page(overrides: Partial<PageFacts> = {}): PageFacts {
  return {
    url: URL_,
    crawlResult: "fetched",
    statusCode: 200,
    blockReason: null,
    responseTimeMs: 200,
    title: "A title of fine length",
    canonicalUrl: null,
    canonicalHeader: null,
    metaRobots: null,
    xRobotsTag: null,
    noindex: false,
    metaDescription: "d".repeat(100),
    h1Count: 1,
    h1Texts: ["Heading"],
    headingSequence: "123",
    wordCount: 400,
    contentHash: "hash",
    imageCount: 1,
    imagesMissingAlt: 0,
    internalLinkCount: 3,
    externalLinkCount: 0,
    htmlTruncated: false,
    rendered: false,
    hasAppRoot: false,
    scriptCount: 1,
    structuredData: null,
    clickDepth: 1,
    ...overrides,
  };
}

const raised = (overrides: Partial<PageFacts> = {}) =>
  judgePage(page(overrides)).findings.map((finding) => finding.checkId);

const valueOf = (checkId: string, overrides: Partial<PageFacts>) =>
  judgePage(page(overrides)).findings.find(
    (finding) => finding.checkId === checkId,
  )?.value;

const CATALOGUE = {
  critical: [
    "blocked-page",
    "server-error",
    "broken-internal-link",
    "missing-title",
  ],
  warning: [
    "target-title",
    "title-brand-only",
    "target-description",
    "target-h1",
    "target-headings",
    "target-keyword-stuffing",
    "target-shared-keyword",
    "keyword-without-page",
    "javascript-rendering-suspected",
    "rate-limited-page",
    "crawl-rate-limited",
    "crawl-time-limit",
    "crawl-credits-exhausted",
    "crawl-page-limit",
    "broken-page",
    "duplicate-title",
    "duplicate-meta-description",
    "duplicate-content",
    "missing-meta-description",
    "missing-h1",
    "multiple-h1",
    "redirect-chain",
    "redirect-loop",
    "canonical-conflict",
    "thin-content",
    "images-missing-alt",
    "orphan-page",
    "no-outgoing-links",
    "structured-data-invalid-json",
    "structured-data-breadcrumb-errors",
    "structured-data-product-snippet-errors",
    "structured-data-merchant-listing-errors",
  ],
  info: [
    "title-too-long",
    "title-too-short",
    "meta-description-too-long",
    "meta-description-too-short",
    "heading-order-skip",
    "slow-response",
    "noindex-page",
    "canonicalized-page",
    "deep-page",
    "structured-data-breadcrumb-warnings",
    "structured-data-product-snippet-warnings",
    "structured-data-merchant-listing-warnings",
  ],
} as const;

describe("the catalogue", () => {
  it("holds exactly the 48 checks with their severities", () => {
    for (const [severity, ids] of Object.entries(CATALOGUE)) {
      expect(
        AUDIT_CHECKS.filter((check) => check.severity === severity)
          .map((check) => check.id)
          .sort(),
      ).toEqual([...ids].sort());
    }
    expect(AUDIT_CHECKS).toHaveLength(48);
  });

  it.each([
    ["de", de],
    ["en", en],
  ])("has every text in %s", (_, locale) => {
    const texts: Record<string, Record<string, string>> = locale.audit.checks;
    expect(Object.keys(texts).sort()).toEqual(
      AUDIT_CHECKS.map((check) => check.id).sort(),
    );
    for (const { id } of AUDIT_CHECKS) {
      for (const key of ["title", "explanation", "fix"]) {
        expect(texts[id]?.[key]?.trim(), `${id}.${key}`).toBeTruthy();
      }
    }
  });
});

describe("page checks", () => {
  it("says nothing about a healthy page", () => {
    expect(raised()).toEqual([]);
  });

  it.each([
    ["title-too-long", "title", "t".repeat(60), "t".repeat(61)],
    ["title-too-short", "title", "t".repeat(10), "t".repeat(9)],
    [
      "meta-description-too-long",
      "metaDescription",
      "d".repeat(160),
      "d".repeat(161),
    ],
    [
      "meta-description-too-short",
      "metaDescription",
      "d".repeat(70),
      "d".repeat(69),
    ],
    ["thin-content", "wordCount", 150, 149],
    ["slow-response", "responseTimeMs", 1_500, 1_501],
    ["deep-page", "clickDepth", 4, 5],
    ["multiple-h1", "h1Count", 1, 2],
    ["missing-h1", "h1Count", 1, 0],
    ["images-missing-alt", "imagesMissingAlt", 0, 1],
    ["missing-title", "title", "A title of fine length", null],
    ["missing-meta-description", "metaDescription", "d".repeat(100), null],
    ["heading-order-skip", "headingSequence", "1232", "124"],
    ["no-outgoing-links", "internalLinkCount", 1, 0],
  ] as const)("%s", (checkId, field, passes, fails) => {
    expect(raised({ [field]: passes })).not.toContain(checkId);
    expect(raised({ [field]: fails })).toContain(checkId);
  });

  it("counts characters as code points", () => {
    expect(raised({ title: "😀".repeat(60) })).toEqual([]);
    expect(valueOf("title-too-long", { title: "😀".repeat(61) })).toMatchObject(
      {
        length: 61,
      },
    );
  });

  it.each([
    [401, "blocked", "blocked-page"],
    [429, "rate_limited", "rate-limited-page"],
    [404, "error_http", "broken-page"],
    [499, "error_http", "broken-page"],
    [500, "error_http", "server-error"],
    [503, "blocked", "blocked-page"],
  ] as const)(
    "gives status %i (%s) only %s",
    (statusCode, crawlResult, checkId) => {
      expect(
        raised({ statusCode, crawlResult, wordCount: null, title: null }),
      ).toEqual([checkId]);
    },
  );

  it("raises none of them for a page that answered fine", () => {
    expect(raised({ statusCode: 399, crawlResult: "redirected" })).toEqual([]);
  });

  it("suspects rendering below 20 words only, and then skips the body", () => {
    const shell = {
      hasAppRoot: true,
      headingSequence: "",
      h1Count: 0,
      internalLinkCount: 0,
      imageCount: 0,
    };
    expect(raised({ ...shell, wordCount: 19 })).toEqual([
      "javascript-rendering-suspected",
    ]);
    expect(raised({ ...shell, wordCount: 20 })).not.toContain(
      "javascript-rendering-suspected",
    );
    expect(raised({ ...shell, wordCount: 19, rendered: true })).toContain(
      "thin-content",
    );
    expect(raised({ ...shell, wordCount: 19, scriptCount: 0 })).toContain(
      "missing-h1",
    );
  });

  it("does not judge a cut document as thin", () => {
    const cut = {
      htmlTruncated: true,
      wordCount: 5,
      h1Count: 0,
      internalLinkCount: 0,
      imagesMissingAlt: 2,
    };
    expect(raised(cut)).toEqual(["images-missing-alt"]);
    expect(judgePage(page(cut)).groups).not.toContain("contentHash");
  });

  it("reads the canonicals", () => {
    expect(raised({ canonicalUrl: URL_ })).toEqual([]);
    expect(raised({ canonicalUrl: `${URL_}#top` })).toEqual([]);
    expect(
      raised({ canonicalUrl: "https://example.com/b", wordCount: 5 }),
    ).toEqual(["canonicalized-page"]);
    expect(
      raised({ canonicalUrl: URL_, canonicalHeader: "https://example.com/b" }),
    ).toEqual(["canonical-conflict", "canonicalized-page"]);
  });

  it("says where a noindex comes from", () => {
    expect(
      valueOf("noindex-page", { noindex: true, metaRobots: "noindex, follow" }),
    ).toEqual({ source: "meta", directive: "noindex" });
    expect(
      valueOf("noindex-page", { noindex: true, xRobotsTag: "none" }),
    ).toEqual({ source: "header", directive: "none" });
  });

  it("judges only the speed of what is not HTML", () => {
    expect(
      raised({
        crawlResult: "non_html",
        wordCount: null,
        title: null,
        responseTimeMs: 2_000,
      }),
    ).toEqual(["slow-response"]);
  });

  it("keeps a canonicalised copy out of the duplicate groups", () => {
    expect(judgePage(page()).groups).toEqual([
      "title",
      "metaDescription",
      "contentHash",
    ]);
    expect(
      judgePage(page({ canonicalUrl: "https://example.com/b" })).groups,
    ).toEqual(["contentHash"]);
  });
});

describe("duplicates", () => {
  it.each(GROUP_CHECKS)("$id needs two", (check) => {
    const member = { text: "Same", words: 10, others: [] };
    expect(check.rule({ ...member, size: 1 })).toBeNull();
    expect(check.rule({ ...member, size: 2 })).not.toBeNull();
  });
});

const hop = (
  from: string,
  to: string,
  targetStatus: number | null = null,
): RedirectRow => ({
  id: from.charCodeAt(0),
  url: from,
  redirectTo: to,
  statusCode: 301,
  targetStatus,
});

describe("redirects", () => {
  it("passes a single redirect", () => {
    expect(redirectPaths([hop("a", "b", 200)])).toEqual({
      chains: [],
      loops: [],
    });
  });

  it("reports a chain once, on its first URL", () => {
    const { chains, loops } = redirectPaths([
      hop("c", "d", 200),
      hop("a", "b", 301),
      hop("b", "c", 301),
    ]);
    expect(loops).toEqual([]);
    expect(chains).toHaveLength(1);
    expect(chains[0]!.row.url).toBe("a");
    expect(chains[0]!.value).toEqual({
      length: 3,
      hops: [
        { url: "a", status: 301 },
        { url: "b", status: 301 },
        { url: "c", status: 301 },
        { url: "d", status: 200 },
      ],
    });
  });

  it("reports a loop once, on its smallest URL, and no chain for it", () => {
    const { chains, loops } = redirectPaths([hop("b", "a"), hop("a", "b")]);
    expect(chains).toEqual([]);
    expect(loops.map((found) => found.row.url)).toEqual(["a"]);
    expect(loops[0]!.value).toMatchObject({ length: 2 });
  });

  it("sees a URL redirecting to itself", () => {
    expect(redirectPaths([hop("a", "a")]).loops).toHaveLength(1);
  });

  it("keeps a way into a loop apart from the loop", () => {
    const { chains, loops } = redirectPaths([
      hop("x", "c"),
      hop("c", "b"),
      hop("b", "c"),
    ]);
    expect(loops.map((found) => found.row.url)).toEqual(["b"]);
    expect(chains.map((found) => found.row.url)).toEqual(["x"]);
  });
});

describe("links and orphans", () => {
  it("keeps 20 targets and the exact count", () => {
    const targets = Array.from({ length: 25 }, (_, i) => ({
      url: `/${i}`,
      status: 404,
      anchor: "x",
    }));
    const value = GRAPH_CHECKS["broken-internal-link"].rule({
      total: 25,
      targets,
    });
    expect(value.count).toBe(25);
    expect(value.targets).toHaveLength(20);
  });

  it("judges orphans only when every link is known", () => {
    const { applies } = GRAPH_CHECKS["orphan-page"];
    expect(applies({ isComplete: true, excludePaths: [] })).toBe(true);
    expect(applies({ isComplete: false, excludePaths: [] })).toBe(false);
    expect(applies({ isComplete: true, excludePaths: ["/x"] })).toBe(false);
  });
});

describe("run checks", () => {
  const facts: RunFacts = {
    stopReason: "finished",
    waitedMs: 0,
    durationMs: 1,
    pagesCrawled: 10,
    refused: 0,
    frontierRemaining: 0,
    maxPages: 50,
    renderJavascript: false,
    renderedPages: 0,
    renderCap: 100,
  };
  const of = (overrides: Partial<RunFacts>) =>
    RUN_CHECKS.filter((check) => check.rule({ ...facts, ...overrides })).map(
      (check) => check.id,
    );

  it.each([
    [{ stopReason: "rate_limited" }, ["crawl-rate-limited"]],
    [{ stopReason: "time_limit" }, ["crawl-time-limit"]],
    [{ renderJavascript: true, renderedPages: 99 }, []],
    [
      { renderJavascript: true, renderedPages: 100 },
      ["crawl-credits-exhausted"],
    ],
    [{ renderedPages: 100 }, []],
    [{ stopReason: "page_limit", frontierRemaining: 0 }, []],
    [{ stopReason: "page_limit", frontierRemaining: 1 }, ["crawl-page-limit"]],
    [{}, []],
  ] as const)("reads %o", (overrides, expected) => {
    expect(of(overrides)).toEqual(expected);
  });
});

describe("structured data checks", () => {
  const data = (overrides: Partial<StructuredDataSummary> = {}) => ({
    blocks: 1,
    parseErrors: 0,
    types: ["Product"],
    features: [],
    ...overrides,
  });

  it("is quiet for a page without or with sound structured data", () => {
    expect(raised({ structuredData: null })).toEqual([]);
    expect(raised({ structuredData: data() })).toEqual([]);
    // A page that was read and has no JSON-LD raises nothing.
    expect(raised({ structuredData: data({ blocks: 0, types: [] }) })).toEqual(
      [],
    );
  });

  it("raises invalid JSON with the counts, but not on a cut document", () => {
    const structuredData = data({ blocks: 3, parseErrors: 2 });
    expect(valueOf("structured-data-invalid-json", { structuredData })).toEqual(
      { count: 2, blocks: 3 },
    );
    expect(raised({ structuredData, htmlTruncated: true })).toEqual([]);
  });

  it("raises errors and notes of a feature as separate checks", () => {
    const structuredData = data({
      features: [
        {
          feature: "product-snippet",
          items: 2,
          errors: ["missing:name"],
          warnings: ["missing:offers.availability"],
        },
      ],
    });
    expect(raised({ structuredData }).sort()).toEqual([
      "structured-data-product-snippet-errors",
      "structured-data-product-snippet-warnings",
    ]);
    expect(
      valueOf("structured-data-product-snippet-errors", { structuredData }),
    ).toEqual({ codes: ["missing:name"], items: 2 });
  });

  it("says nothing about a page that is not content", () => {
    const structuredData = data({
      features: [
        { feature: "breadcrumb", items: 1, errors: ["x"], warnings: [] },
      ],
    });
    expect(raised({ structuredData, statusCode: 404 })).not.toContain(
      "structured-data-breadcrumb-errors",
    );
  });
});

describe("the signals the checks add", () => {
  const read = (body: string) =>
    extractPageSignals({
      body: `<html><head><script>a()</script></head><body>${body}</body></html>`,
      headers: new Headers(),
      finalUrl: URL_,
      truncated: false,
      siteHosts: ["example.com"],
    });

  it.each(["root", "app", "__next", "__nuxt"])("sees an empty #%s", (id) => {
    expect(read(`<div id="${id}"> <!-- c --> </div>`)).toMatchObject({
      hasAppRoot: true,
      scriptCount: 1,
    });
  });

  it.each([
    '<div id="root">text</div>',
    '<div id="root"><span></span></div>',
    '<main><div id="root"></div></main>',
    '<div id="other"></div>',
  ])("does not take %s for an app root", (body) => {
    expect(read(body).hasAppRoot).toBe(false);
  });
});

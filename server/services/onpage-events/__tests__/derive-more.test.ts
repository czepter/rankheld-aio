import { describe, expect, it } from "vitest";

import type {
  NewFindingsRow,
  NewStructuredDataRow,
} from "#server/repositories/audit-finding.repo";
import type {
  FailedRunRow,
  VitalsTransitionRow,
} from "#server/repositories/cwv-run.repo";
import type {
  CheckCountRow,
  ContentReading,
  ContentRecoveryRow,
  PageIdentityRow,
  ResponseTimeShiftRow,
  SignalTransitionRow,
  StatusTransitionRow,
} from "#server/repositories/page.repo";

import { deriveEvents } from "../derive";
import { deriveAuditEvents, deriveStructuredDataEvents } from "../derive-audit";
import {
  deriveContentEvents,
  deriveContentRecoveries,
  deriveRenderingEvents,
} from "../derive-content";
import { deriveCwvEvents, deriveCwvFailures } from "../derive-cwv";
import {
  deriveRedirectLoops,
  deriveSignalEvents,
  deriveStatusEvents,
} from "../derive-pages";
import {
  deriveSitemapConflicts,
  type SitemapUrlChange,
} from "../derive-sitemaps";
import { deriveResponseTimeEvents } from "../derive-timing";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-29T06:00:00.000Z");
const at = (hoursAgo: number) => NOW - hoursAgo * HOUR;

const page = (
  id: number,
  extra: Partial<PageIdentityRow> = {},
): PageIdentityRow => ({
  id,
  cuid: `page-${id}`,
  url: `https://example.com/p${id}`,
  title: null,
  firstSeenDate: "2026-01-01",
  createdAt: new Date("2026-01-01T08:00:00Z"),
  statusCode: 200,
  redirectCount: null,
  metaRobots: null,
  xRobotsTag: null,
  ...extra,
});

const pagesOf = (...list: PageIdentityRow[]) =>
  new Map(list.map((entry) => [entry.id, entry]));

const reading = (extra: Partial<ContentReading> = {}): ContentReading => ({
  title: null,
  metaDescription: null,
  h1Texts: null,
  imagesMissingAlt: null,
  wordCount: null,
  contentHash: null,
  mainWordCount: null,
  contentInternalLinkCount: null,
  frameHash: null,
  frameInternalLinkCount: null,
  extractionVersion: null,
  headingSequence: null,
  canonicalHeader: null,
  contentType: null,
  htmlTruncated: null,
  contentBytes: null,
  ...extra,
});

/** A change between two checks of page `pageId`; `was` and `now` are readings. */
const change = (
  was: Partial<ContentReading>,
  now: Partial<ContentReading>,
  extra: Partial<SignalTransitionRow> = {},
): SignalTransitionRow => ({
  pageId: 1,
  capturedMs: at(2),
  statusCode: 200,
  metaRobots: null,
  xRobotsTag: null,
  canonicalUrl: null,
  robotsBlocked: null,
  finalUrl: null,
  redirectCount: null,
  prevStatusCode: 200,
  prevMetaRobots: null,
  prevXRobotsTag: null,
  prevCanonicalUrl: null,
  prevRobotsBlocked: null,
  prevFinalUrl: null,
  prevRedirectCount: null,
  title: now.title ?? null,
  prevTitle: was.title ?? null,
  content: reading(now),
  prevContent: reading(was),
  ...extra,
});

const V1 = { extractionVersion: 1 };
const events = (rows: SignalTransitionRow[], counts: CheckCountRow[] = []) =>
  deriveContentEvents(rows, pagesOf(page(1), page(2)), counts);
const kinds = (list: { kind: string }[]) => list.map((event) => event.kind);

describe("content shortened", () => {
  it("reports a main content that lost half its words", () => {
    const [event] = events([
      change({ ...V1, mainWordCount: 1240 }, { ...V1, mainWordCount: 310 }),
    ]);
    expect(event).toMatchObject({
      kind: "content-shortened",
      category: "content",
      severity: "warn",
      data: { wordsFrom: 1240, wordsTo: 310 },
    });
  });

  it("is quiet at 51 % of the words, below 150 words and at exactly half", () => {
    expect(
      events([
        change({ ...V1, mainWordCount: 400 }, { ...V1, mainWordCount: 210 }),
      ]),
    ).toEqual([]);
    expect(
      events([
        change({ ...V1, mainWordCount: 140 }, { ...V1, mainWordCount: 10 }),
      ]),
    ).toEqual([]);
    expect(
      kinds(
        events([
          change({ ...V1, mainWordCount: 400 }, { ...V1, mainWordCount: 200 }),
        ]),
      ),
    ).toEqual(["content-shortened"]);
  });

  it("falls back to the old word count for rows that both predate the main content", () => {
    expect(
      kinds(events([change({ wordCount: 800 }, { wordCount: 300 })])),
    ).toEqual(["content-shortened"]);
  });

  it("never sets an old word count against a new main content count", () => {
    expect(
      events([
        change(
          { wordCount: 2000 },
          { ...V1, wordCount: 2000, mainWordCount: 300 },
        ),
      ]),
    ).toEqual([]);
  });

  it("ignores rows of different extraction versions", () => {
    expect(
      events([
        change(
          { extractionVersion: 1, mainWordCount: 1000 },
          { extractionVersion: 2, mainWordCount: 100 },
        ),
      ]),
    ).toEqual([]);
  });
});

describe("content changed", () => {
  it("reports a changed hash of the same version", () => {
    const [event] = events([
      change(
        { ...V1, contentHash: "a", mainWordCount: 400 },
        { ...V1, contentHash: "b", mainWordCount: 420 },
      ),
    ]);
    expect(event).toMatchObject({
      kind: "content-changed",
      severity: "info",
      data: { wordsFrom: 400, wordsTo: 420 },
    });
  });

  it("is quiet for an equal hash, an unread side or another version", () => {
    expect(
      events([
        change({ ...V1, contentHash: "a" }, { ...V1, contentHash: "a" }),
      ]),
    ).toEqual([]);
    expect(events([change({ ...V1 }, { ...V1, contentHash: "b" })])).toEqual(
      [],
    );
    // The first check after the migration: nothing to compare with.
    expect(events([change({}, { ...V1, contentHash: "b" })])).toEqual([]);
    expect(
      events([
        change(
          { extractionVersion: 1, contentHash: "a" },
          { extractionVersion: 2, contentHash: "b" },
        ),
      ]),
    ).toEqual([]);
  });

  it("gives way to a more specific event of the same check", () => {
    const hash = { ...V1, contentHash: "a" };
    const other = { ...V1, contentHash: "b" };
    expect(
      kinds(
        events([change({ ...hash, title: "A" }, { ...other, title: "B" })]),
      ),
    ).toEqual([]);
    expect(
      kinds(
        events([
          change({ ...hash, h1Texts: ["A"] }, { ...other, h1Texts: ["B"] }),
        ]),
      ),
    ).toEqual(["h1-changed"]);
    expect(
      kinds(
        events([
          change(
            { ...hash, metaDescription: "a" },
            { ...other, metaDescription: "b" },
          ),
        ]),
      ),
    ).toEqual(["meta-description-changed"]);
    expect(
      kinds(
        events([
          change(
            { ...hash, mainWordCount: 600 },
            { ...other, mainWordCount: 100 },
          ),
        ]),
      ),
    ).toEqual(["content-shortened"]);
  });

  it("leaves an error page out", () => {
    expect(
      events([
        change(
          { ...V1, contentHash: "a" },
          { ...V1, contentHash: "b" },
          { statusCode: 404 },
        ),
      ]),
    ).toEqual([]);
  });
});

describe("meta description, H1, images and links", () => {
  it("reports a changed and a removed description", () => {
    expect(
      events([
        change({ metaDescription: "alt" }, { metaDescription: "neu" }),
      ])[0],
    ).toMatchObject({
      kind: "meta-description-changed",
      severity: "info",
      data: { metaFrom: "alt", metaTo: "neu" },
    });
    expect(
      events([change({ metaDescription: "alt" }, { metaDescription: "" })])[0],
    ).toMatchObject({ kind: "meta-description-removed", severity: "warn" });
  });

  it("does not read a missing description as a change", () => {
    expect(
      events([change({ metaDescription: null }, { metaDescription: "x" })]),
    ).toEqual([]);
    expect(
      events([change({ metaDescription: "x" }, { metaDescription: "x" })]),
    ).toEqual([]);
  });

  it("reports a changed, a removed and a doubled H1", () => {
    expect(
      events([change({ h1Texts: ["A"] }, { h1Texts: ["B"] })])[0],
    ).toMatchObject({ kind: "h1-changed", severity: "info" });
    expect(
      events([change({ h1Texts: ["A"] }, { h1Texts: [] })])[0],
    ).toMatchObject({ kind: "h1-removed", severity: "warn" });
    expect(
      events([change({ h1Texts: ["A"] }, { h1Texts: ["A", "B"] })])[0],
    ).toMatchObject({ kind: "h1-multiple", severity: "info" });
    expect(
      events([
        change({ h1Texts: ["A", "B"] }, { h1Texts: ["A", "B", "C"] }),
      ])[0],
    ).toMatchObject({ kind: "h1-changed" });
    expect(events([change({ h1Texts: null }, { h1Texts: ["A"] })])).toEqual([]);
  });

  it("reports three more images without alt text, not two", () => {
    expect(
      events([change({ imagesMissingAlt: 1 }, { imagesMissingAlt: 4 })])[0],
    ).toMatchObject({
      kind: "images-missing-alt",
      data: { imagesFrom: 1, imagesTo: 4 },
    });
    expect(
      events([change({ imagesMissingAlt: 1 }, { imagesMissingAlt: 3 })]),
    ).toEqual([]);
  });

  it("reports internal links of the content that halved from 10 or more", () => {
    expect(
      events([
        change(
          { ...V1, contentInternalLinkCount: 24 },
          { ...V1, contentInternalLinkCount: 9 },
        ),
      ])[0],
    ).toMatchObject({
      kind: "internal-links-dropped",
      severity: "warn",
      data: { linksFrom: 24, linksTo: 9 },
    });
    expect(
      events([
        change(
          { ...V1, contentInternalLinkCount: 9 },
          { ...V1, contentInternalLinkCount: 1 },
        ),
      ]),
    ).toEqual([]);
    expect(
      events([
        change(
          { ...V1, contentInternalLinkCount: 20 },
          { ...V1, contentInternalLinkCount: 11 },
        ),
      ]),
    ).toEqual([]);
    // Another extraction version: not comparable.
    expect(
      events([
        change(
          { extractionVersion: 1, contentInternalLinkCount: 40 },
          { extractionVersion: 2, contentInternalLinkCount: 2 },
        ),
      ]),
    ).toEqual([]);
  });
});

describe("a change of the site frame", () => {
  const frame = (pageId: number, ms: number, from = 20, to = 21) =>
    change(
      { ...V1, frameHash: "old", frameInternalLinkCount: from },
      { ...V1, frameHash: "new", frameInternalLinkCount: to },
      { pageId, capturedMs: ms },
    );
  const many = (n: number) => Array.from({ length: n }, (_, i) => page(i + 1));
  const checked = (framePages: number): CheckCountRow[] => [
    { hourMs: at(3), contentPages: framePages, framePages },
  ];
  const run = (rows: SignalTransitionRow[], framePages: number) =>
    deriveContentEvents(rows, pagesOf(...many(12)), checked(framePages));

  it("is one row for many pages, not one row per page", () => {
    const rows = Array.from({ length: 6 }, (_, i) =>
      frame(i + 1, at(3) + i * 60_000),
    );
    const result = run(rows, 10);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      kind: "frame-changed",
      category: "content",
      severity: "info",
      count: 6,
      pageCuid: null,
      url: "",
      data: {
        pages: 6,
        pagesChecked: 10,
        frameLinksFrom: 120,
        frameLinksTo: 126,
      },
    });
  });

  it("is a warning when the frame lost 30 % of its links", () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      frame(i + 1, at(3) + i * 60_000, 20, 12),
    );
    expect(run(rows, 10)[0]).toMatchObject({
      kind: "frame-changed",
      severity: "warn",
    });
  });

  it("says nothing for fewer than five pages or under a fifth of the pages", () => {
    const four = Array.from({ length: 4 }, (_, i) => frame(i + 1, at(3) + i));
    expect(run(four, 4)).toEqual([]);
    const six = Array.from({ length: 6 }, (_, i) => frame(i + 1, at(3) + i));
    expect(run(six, 100)).toEqual([]);
  });

  it("leaves the content and its links alone when only the frame changed", () => {
    const rows = Array.from({ length: 6 }, (_, i) =>
      change(
        {
          ...V1,
          contentHash: "same",
          mainWordCount: 500,
          contentInternalLinkCount: 12,
          frameHash: "old",
          frameInternalLinkCount: 30,
        },
        {
          ...V1,
          contentHash: "same",
          mainWordCount: 500,
          contentInternalLinkCount: 12,
          frameHash: "new",
          frameInternalLinkCount: 18,
        },
        { pageId: i + 1, capturedMs: at(3) },
      ),
    );
    expect(kinds(run(rows, 10))).toEqual(["frame-changed"]);
  });

  it("does not compare frames of different versions", () => {
    const rows = Array.from({ length: 6 }, (_, i) =>
      change(
        { extractionVersion: 1, frameHash: "old" },
        { extractionVersion: 2, frameHash: "new" },
        { pageId: i + 1, capturedMs: at(3) },
      ),
    );
    expect(run(rows, 10)).toEqual([]);
  });
});

describe("the same content change on many pages", () => {
  const edit = (pageId: number, delta: number) =>
    change(
      { ...V1, contentHash: "a", mainWordCount: 400 },
      { ...V1, contentHash: "b", mainWordCount: 400 + delta },
      { pageId, capturedMs: at(3) + pageId },
    );
  const counts: CheckCountRow[] = [
    { hourMs: at(3), contentPages: 12, framePages: 12 },
  ];
  const run = (rows: SignalTransitionRow[]) =>
    deriveContentEvents(
      rows,
      pagesOf(...Array.from({ length: 12 }, (_, i) => page(i + 1))),
      counts,
    );

  it("is one row when six pages gained the same words", () => {
    const rows = Array.from({ length: 6 }, (_, i) => edit(i + 1, 12));
    const result = run(rows);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      kind: "content-changed-many",
      count: 6,
      data: { pages: 6, pagesChecked: 12, wordsDelta: 12 },
    });
  });

  it("stays one row per page when the changes differ", () => {
    const rows = Array.from({ length: 6 }, (_, i) => edit(i + 1, i + 1));
    expect(kinds(run(rows))).toEqual(Array(6).fill("content-changed"));
  });

  it("stays one row per page below five pages", () => {
    const rows = Array.from({ length: 4 }, (_, i) => edit(i + 1, 12));
    expect(kinds(run(rows))).toEqual(Array(4).fill("content-changed"));
  });
});

describe("response time", () => {
  const shift = (
    direction: "slower" | "faster",
    extra: Partial<ResponseTimeShiftRow> = {},
  ): ResponseTimeShiftRow => ({
    pageId: 1,
    capturedMs: at(2),
    direction,
    recentMs: 2400.4,
    beforeMs: 600,
    ...extra,
  });

  it("names a slower and a faster stretch", () => {
    const [slower] = deriveResponseTimeEvents(
      [shift("slower")],
      pagesOf(page(1)),
    );
    expect(slower).toMatchObject({
      kind: "response-slower",
      category: "reachability",
      severity: "warn",
      recovery: false,
      data: { msFrom: 600, msTo: 2400 },
    });
    const [faster] = deriveResponseTimeEvents(
      [shift("faster", { recentMs: 500, beforeMs: 2000 })],
      pagesOf(page(1)),
    );
    expect(faster).toMatchObject({
      kind: "response-faster",
      severity: "info",
      recovery: true,
      data: { msFrom: 2000, msTo: 500 },
    });
  });

  it("skips pages that are not known", () => {
    expect(
      deriveResponseTimeEvents([shift("slower")], pagesOf(page(2))),
    ).toEqual([]);
  });
});

describe("redirect chains and loops", () => {
  const chain = (from: number | null, to: number | null) =>
    deriveSignalEvents(
      [change({}, {}, { prevRedirectCount: from, redirectCount: to })],
      pagesOf(page(1)),
    ).filter((event) => event.kind === "redirect-chain-longer");

  it("reports a chain that grew from one redirect to two", () => {
    expect(chain(1, 2)[0]).toMatchObject({
      kind: "redirect-chain-longer",
      category: "redirects",
      severity: "warn",
      data: { chainFrom: 1, chainTo: 2 },
    });
    expect(chain(0, 3)).toHaveLength(1);
  });

  it("is quiet for a chain that stays short, long or unknown", () => {
    expect(chain(1, 1)).toEqual([]);
    expect(chain(2, 3)).toEqual([]);
    expect(chain(2, 1)).toEqual([]);
    expect(chain(null, 3)).toEqual([]);
  });

  const hop = (url: string, status = 301) => ({ url, status });
  const loopRow = (
    message: string | null,
    previous: string | null,
    extra: Partial<StatusTransitionRow> = {},
  ): StatusTransitionRow => ({
    pageId: 1,
    capturedMs: at(2),
    prevCapturedMs: at(26),
    statusCode: 301,
    errorMessage: message,
    prevStatusCode: 301,
    prevErrorMessage: previous,
    loopCandidate: message !== null,
    prevLoopCandidate: previous !== null,
    redirectChain: null,
    ...extra,
  });
  const A = "https://example.com/a";
  const B = "https://example.com/b";

  it("reports the first check that ends in a loop as an error, not a status change", () => {
    const rows = [
      loopRow(`Redirect loop at ${A}`, null, {
        redirectChain: [hop(A), hop(B)],
      }),
    ];
    const [event] = deriveRedirectLoops(rows, pagesOf(page(1)));
    expect(event).toMatchObject({
      kind: "redirect-loop",
      category: "redirects",
      severity: "err",
      data: { cycle: [A, B, A], hopLimit: false },
    });
    expect(deriveStatusEvents(rows, pagesOf(page(1)))).toEqual([]);
  });

  it("reads a self-redirect from the message alone", () => {
    const [event] = deriveRedirectLoops(
      [loopRow(`Redirect loop at ${A}`, null)],
      pagesOf(page(1)),
    );
    expect(event!.data.cycle).toEqual([A, A]);
  });

  it("reads the stored code the same way as the old message", () => {
    const [event] = deriveRedirectLoops(
      [
        loopRow(`REDIRECT_LOOP ${A}`, null, {
          redirectChain: [hop(A), hop(B)],
        }),
      ],
      pagesOf(page(1)),
    );
    expect(event!.data.cycle).toEqual([A, B, A]);
    expect(
      deriveRedirectLoops(
        [loopRow(null, `REDIRECT_LOOP ${A}`, { redirectChain: [hop(A)] })],
        pagesOf(page(1)),
      )[0]?.kind,
    ).toBe("redirect-loop-resolved");
  });

  it("finds a loop in the stored chain without an error message", () => {
    const [event] = deriveRedirectLoops(
      [
        loopRow(null, null, {
          loopCandidate: true,
          redirectChain: [hop(A), hop(B), hop(A)],
        }),
      ],
      pagesOf(page(1)),
    );
    expect(event).toMatchObject({
      kind: "redirect-loop",
      data: { cycle: [A, B, A] },
    });
  });

  it("normalises scheme, host case, default port and trailing slash", () => {
    const [event] = deriveRedirectLoops(
      [
        loopRow(null, null, {
          loopCandidate: true,
          redirectChain: [
            hop("https://Example.com:443/a/"),
            hop(B),
            hop("HTTPS://example.com/a"),
          ],
        }),
      ],
      pagesOf(page(1)),
    );
    expect(event!.data.cycle).toEqual([
      "https://Example.com:443/a/",
      B,
      "HTTPS://example.com/a",
    ]);
    // Different paths, or query strings, are not a repeat.
    expect(
      deriveRedirectLoops(
        [
          loopRow(null, null, {
            loopCandidate: true,
            redirectChain: [hop(`${A}?x=1`), hop(B), hop(`${A}?x=2`, 200)],
          }),
        ],
        pagesOf(page(1)),
      ),
    ).toEqual([]);
  });

  it("reports a chain that hits the hop limit without a final response", () => {
    const chain = Array.from({ length: 11 }, (_, i) =>
      hop(`https://example.com/h${i}`),
    );
    const [event] = deriveRedirectLoops(
      [
        loopRow("Too many redirects", null, {
          loopCandidate: true,
          redirectChain: chain,
        }),
      ],
      pagesOf(page(1)),
    );
    expect(event).toMatchObject({
      kind: "redirect-loop",
      data: { hopLimit: true },
    });
    // A long chain that ends in a page is not a loop.
    expect(
      deriveRedirectLoops(
        [
          loopRow(null, null, {
            loopCandidate: true,
            redirectChain: [
              ...chain.slice(0, 10),
              hop("https://example.com/end", 200),
            ],
          }),
        ],
        pagesOf(page(1)),
      ),
    ).toEqual([]);
  });

  it("normalises legacy error messages to safe codes so internal hostnames never leak", () => {
    const chain = Array.from({ length: 11 }, (_, i) =>
      hop(`https://example.com/h${i}`),
    );
    const cases: Array<[string | null, string | null]> = [
      [
        "Too many redirects while fetching http://internal.local:8080/secret",
        "TOO_MANY_REDIRECTS",
      ],
      [
        "fetch failed: connect ECONNREFUSED http://internal.local:8080/api",
        "FETCH_FAILED",
      ],
      ["Redirect loop at https://example.com/a", "REDIRECT_LOOP"],
      ["REDIRECT_LOOP https://example.com/a", "REDIRECT_LOOP"],
      [
        "Unexpected failure talking to http://internal.local:8080/admin",
        "CHECK_FAILED",
      ],
      [null, null],
    ];

    for (const [raw, expectedCode] of cases) {
      const [event] = deriveRedirectLoops(
        [
          loopRow(raw, null, {
            loopCandidate: true,
            redirectChain: chain,
          }),
        ],
        pagesOf(page(1)),
      );
      expect(event?.kind).toBe("redirect-loop");
      expect(event?.data.errorMessage).toBe(expectedCode);
      expect(event?.data.errorMessage ?? "").not.toContain("internal.local");
    }
  });

  it("does not repeat a loop that was already there", () => {
    const rows = [
      loopRow(`Redirect loop at ${A}`, `Redirect loop at ${A}`, {
        redirectChain: [hop(A), hop(B)],
      }),
    ];
    expect(deriveRedirectLoops(rows, pagesOf(page(1)))).toEqual([]);
    expect(
      deriveRedirectLoops([loopRow("timeout", null)], pagesOf(page(1))),
    ).toEqual([]);
  });

  it("reports the first clean check after a loop as resolved, not a timeout", () => {
    const clean = loopRow(null, `Redirect loop at ${A}`, {
      loopCandidate: false,
      prevLoopCandidate: true,
      statusCode: 200,
    });
    const [event] = deriveRedirectLoops([clean], pagesOf(page(1)));
    expect(event).toMatchObject({
      kind: "redirect-loop-resolved",
      category: "redirects",
      severity: "info",
      recovery: true,
    });
    const failed = loopRow("timeout", `Redirect loop at ${A}`, {
      loopCandidate: false,
      prevLoopCandidate: true,
    });
    expect(deriveRedirectLoops([failed], pagesOf(page(1)))).toEqual([]);
  });
});

describe("content recovered", () => {
  const row = (
    extra: Partial<ContentRecoveryRow> = {},
  ): ContentRecoveryRow => ({
    pageId: 1,
    capturedMs: at(2),
    words: 1180,
    dropWords: 310,
    preDropWords: 1240,
    dropMs: at(100),
    ...extra,
  });

  it("names the drop value, the words now and the words before", () => {
    const [event] = deriveContentRecoveries([row()], pagesOf(page(1)));
    expect(event).toMatchObject({
      kind: "content-recovered",
      category: "content",
      severity: "info",
      recovery: true,
      data: { wordsFrom: 310, wordsTo: 1180, wordsBefore: 1240 },
    });
  });

  it("skips pages that are not known", () => {
    expect(
      deriveContentRecoveries([row({ pageId: 9 })], pagesOf(page(1))),
    ).toEqual([]);
  });
});

describe("Lighthouse scores", () => {
  const run = (extra: Partial<VitalsTransitionRow>) =>
    deriveCwvEvents(
      [
        {
          pageId: 1,
          capturedMs: at(3),
          device: "mobile",
          lcp: null,
          inp: null,
          cls: null,
          prevLcp: null,
          prevInp: null,
          prevCls: null,
          performanceScore: null,
          seoScore: null,
          prevPerformanceScore: null,
          prevSeoScore: null,
          ...extra,
        },
      ],
      pagesOf(page(1)),
    );

  it("reports a fall of 15 points as a warning and a rise as a note", () => {
    expect(
      run({ prevPerformanceScore: 90, performanceScore: 75 })[0],
    ).toMatchObject({
      kind: "lighthouse-dropped",
      category: "cwv",
      severity: "warn",
      data: {
        scoreMetric: "performance",
        scoreFrom: 90,
        scoreTo: 75,
        device: "mobile",
      },
    });
    expect(run({ prevSeoScore: 60, seoScore: 80 })[0]).toMatchObject({
      kind: "lighthouse-rose",
      severity: "info",
      data: { scoreMetric: "seo" },
    });
  });

  it("is quiet below 15 points or when a score is missing", () => {
    expect(run({ prevPerformanceScore: 90, performanceScore: 76 })).toEqual([]);
    expect(run({ prevPerformanceScore: null, performanceScore: 10 })).toEqual(
      [],
    );
  });
});

describe("failed CWV runs", () => {
  const failed = (
    ms: number,
    previousWorked: boolean,
    extra: Partial<FailedRunRow> = {},
  ): FailedRunRow => ({
    pageId: 1,
    capturedMs: ms,
    device: "mobile",
    errorMessage: "Lighthouse timeout",
    previousWorked,
    ...extra,
  });

  it("is one row at the first failure, with the number of failures", () => {
    const result = deriveCwvFailures(
      [failed(at(30), true), failed(at(20), false), failed(at(10), false)],
      pagesOf(page(1)),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      kind: "cwv-run-failed",
      category: "cwv",
      severity: "warn",
      count: 3,
      at: new Date(at(30)).toISOString(),
    });
  });

  it("starts a new series after a success, per device", () => {
    const result = deriveCwvFailures(
      [
        failed(at(30), true),
        failed(at(20), true),
        failed(at(10), true, { device: "desktop" }),
      ],
      pagesOf(page(1)),
    );
    expect(result.map((event) => event.count)).toEqual([1, 1, 1]);
  });

  it("ignores a failure that does not follow a success", () => {
    expect(deriveCwvFailures([failed(at(5), false)], pagesOf(page(1)))).toEqual(
      [],
    );
  });
});

describe("pages against their sitemap", () => {
  const source = {
    eventId: "sitemap-changed:s:1",
    sitemapId: "https://example.com/sitemap.xml",
    fetchMs: at(4),
    previousOkMs: at(28),
  };
  const urlChange = (
    added: string[],
    removed: string[] = [],
  ): SitemapUrlChange => ({
    source: {
      ...source,
      addedCount: added.length,
      removedCount: removed.length,
    },
    sitemapCuid: "sm-1",
    sitemapUrl: source.sitemapId,
    added,
    removed,
  });
  const byUrl = (...list: PageIdentityRow[]) =>
    new Map(list.map((entry) => [entry.url, entry]));

  it("reports a new URL whose page is an error, a redirect or noindex", () => {
    const pages = byUrl(
      page(1, { statusCode: 404 }),
      page(2, { statusCode: 301 }),
      page(3, { metaRobots: "noindex, follow" }),
      page(4, { xRobotsTag: "noindex" }),
      page(5),
    );
    const result = deriveSitemapConflicts(
      [urlChange([...pages.keys()])],
      pages,
      new Set(),
    );
    expect(result.map((event) => event.data.conflict)).toEqual([
      "404",
      "Weiterleitung",
      "noindex",
      "noindex",
    ]);
    expect(result[0]).toMatchObject({
      kind: "sitemap-page-conflict",
      category: "sitemaps",
      severity: "warn",
      pageCuid: "page-1",
      sitemapCuid: "sm-1",
      url: "https://example.com/p1",
      at: new Date(at(4)).toISOString(),
    });
  });

  it("ignores URLs without a page", () => {
    expect(
      deriveSitemapConflicts(
        [urlChange(["https://example.com/unknown"])],
        byUrl(page(1, { statusCode: 404 })),
        new Set(),
      ),
    ).toEqual([]);
  });

  it("reports an indexable page that left every sitemap", () => {
    const pages = byUrl(
      page(1),
      page(2),
      page(3, { statusCode: 404 }),
      page(4),
    );
    const result = deriveSitemapConflicts(
      [urlChange([], [...pages.keys()])],
      pages,
      new Set(["https://example.com/p2"]),
    );
    // p2 is still listed elsewhere and p3 is gone anyway.
    expect(result.map((event) => event.url)).toEqual([
      "https://example.com/p1",
      "https://example.com/p4",
    ]);
    expect(result[0]).toMatchObject({
      kind: "sitemap-page-removed",
      severity: "info",
    });
  });
});

describe("site audits", () => {
  const row = (extra: Partial<NewFindingsRow> = {}): NewFindingsRow => ({
    runCuid: "run-1",
    finishedMs: at(5),
    critical: 0,
    warning: 0,
    info: 0,
    ...extra,
  });

  it("takes the severity of the worst new finding", () => {
    const result = deriveAuditEvents([
      row({ runCuid: "a", critical: 1, warning: 2, info: 3 }),
      row({ runCuid: "b", warning: 2, info: 3 }),
      row({ runCuid: "c", info: 4 }),
    ]);
    expect(result.map((event) => [event.severity, event.count])).toEqual([
      ["err", 6],
      ["warn", 5],
      ["info", 4],
    ]);
    expect(result[0]).toMatchObject({
      kind: "audit-new-findings",
      category: "audit",
      pageCuid: null,
      data: { auditRunCuid: "a", newCritical: 1, newWarning: 2, newInfo: 3 },
    });
  });

  it("says nothing for a run without new findings", () => {
    expect(deriveAuditEvents([row()])).toEqual([]);
  });
});

describe("structured data issues", () => {
  const row = (extra: Partial<NewStructuredDataRow> = {}) => ({
    runCuid: "run-1",
    finishedMs: at(5),
    checkId: "structured-data-breadcrumb-errors",
    pages: 3,
    ...extra,
  });

  it("gives one event per run and group with the pages newly affected", () => {
    const result = deriveStructuredDataEvents([
      row(),
      row({ checkId: "structured-data-invalid-json", pages: 1 }),
      row({ checkId: "structured-data-breadcrumb-warnings" }),
      row({ pages: 0, checkId: "structured-data-merchant-listing-errors" }),
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: "structured-data-new-issues:run-1:breadcrumb",
      kind: "structured-data-new-issues",
      category: "structured-data",
      severity: "warn",
      count: 3,
      data: {
        auditRunCuid: "run-1",
        structuredFeature: "breadcrumb",
        pages: 3,
      },
    });
    expect(result[1]?.data.structuredFeature).toBe("invalid-json");
  });

  it("comes through deriveEvents, unless a page group filters", () => {
    const input = {
      now: new Date(NOW),
      days: 7,
      pages: [],
      statusRows: [],
      signalRows: [],
      vitalRows: [],
      fetchRows: [],
      structuredDataRows: [row()],
      sitemapCuid: (url: string) => url,
    };
    expect(deriveEvents(input).current.map((e) => e.kind)).toEqual([
      "structured-data-new-issues",
    ]);
    expect(
      deriveEvents({ ...input, pageCuids: new Set(["p"]) }).current,
    ).toEqual([]);
  });
});

describe("signals of the response", () => {
  it("reports a changed canonical header as a warning, and not an unread one", () => {
    const [event] = events([
      change(
        { canonicalHeader: "https://example.com/a" },
        { canonicalHeader: "https://example.com/b" },
      ),
    ]);
    expect(event).toMatchObject({
      kind: "canonical-header-changed",
      category: "indexing",
      severity: "warn",
      data: {
        canonicalFrom: "https://example.com/a",
        canonicalTo: "https://example.com/b",
      },
    });
    expect(
      events([change({ canonicalHeader: null }, { canonicalHeader: "x" })]),
    ).toEqual([]);
    expect(
      events([change({ canonicalHeader: "x" }, { canonicalHeader: "x" })]),
    ).toEqual([]);
  });

  it("reports a header that was dropped, since empty is a reading", () => {
    const [event] = events([
      change(
        { canonicalHeader: "https://example.com/a" },
        { canonicalHeader: "" },
      ),
    ]);
    expect(event).toMatchObject({
      kind: "canonical-header-changed",
      data: { canonicalTo: "" },
    });
  });

  it("compares the media type, not the charset", () => {
    expect(
      events([
        change(
          { contentType: "text/html; charset=utf-8" },
          { contentType: "text/html" },
        ),
      ]),
    ).toEqual([]);
    const [event] = events([
      change(
        { contentType: "text/html; charset=utf-8" },
        { contentType: "application/pdf" },
      ),
    ]);
    expect(event).toMatchObject({
      kind: "content-type-changed",
      category: "reachability",
      severity: "warn",
      data: { contentTypeFrom: "text/html", contentTypeTo: "application/pdf" },
    });
    expect(
      events([change({ contentType: null }, { contentType: "text/html" })]),
    ).toEqual([]);
  });

  it("reports a document that is cut off, and when it is whole again", () => {
    const [cut] = events([
      change({ htmlTruncated: false }, { htmlTruncated: true }),
    ]);
    expect(cut).toMatchObject({
      kind: "page-truncated",
      category: "content",
      severity: "warn",
      recovery: false,
    });
    const [whole] = events([
      change({ htmlTruncated: true }, { htmlTruncated: false }),
    ]);
    expect(whole).toMatchObject({
      kind: "page-untruncated",
      severity: "info",
      recovery: true,
    });
    expect(
      events([change({ htmlTruncated: null }, { htmlTruncated: true })]),
    ).toEqual([]);
    expect(
      events([change({ htmlTruncated: true }, { htmlTruncated: true })]),
    ).toEqual([]);
  });

  it("reports a response that doubled and is at least 500 KB", () => {
    const [event] = events([
      change({ contentBytes: 400_000 }, { contentBytes: 900_000 }),
    ]);
    expect(event).toMatchObject({
      kind: "page-grown",
      category: "reachability",
      severity: "info",
      data: { bytesFrom: 400_000, bytesTo: 900_000 },
    });
  });

  it("is quiet below the factor, below 500 KB, or without a size", () => {
    expect(
      events([change({ contentBytes: 400_000 }, { contentBytes: 700_000 })]),
    ).toEqual([]);
    expect(
      events([change({ contentBytes: 100_000 }, { contentBytes: 400_000 })]),
    ).toEqual([]);
    expect(
      events([change({ contentBytes: 0 }, { contentBytes: 900_000 })]),
    ).toEqual([]);
    expect(
      events([change({ contentBytes: null }, { contentBytes: 900_000 })]),
    ).toEqual([]);
  });

  it("ignores error responses", () => {
    expect(
      events([
        change(
          { contentType: "text/html" },
          { contentType: "application/json" },
          { statusCode: 500 },
        ),
      ]),
    ).toEqual([]);
  });
});

describe("heading structure", () => {
  it("reports a new outline as a note", () => {
    const [event] = events([
      change({ headingSequence: "1223" }, { headingSequence: "123" }),
    ]);
    expect(event).toMatchObject({
      kind: "heading-structure-changed",
      category: "content",
      severity: "info",
      data: { headingFrom: "1223", headingTo: "123" },
    });
  });

  it("is left out when a more specific content event fired", () => {
    expect(
      kinds(
        events([
          change(
            { headingSequence: "1223", h1Texts: ["A"] },
            { headingSequence: "223", h1Texts: [] },
          ),
        ]),
      ),
    ).toEqual(["h1-removed"]);
  });

  it("is left out for a document that was cut off, or not read", () => {
    expect(
      events([
        change(
          { headingSequence: "12", htmlTruncated: false },
          { headingSequence: "1", htmlTruncated: true },
        ),
      ]).map((event) => event.kind),
    ).toEqual(["page-truncated"]);
    expect(
      events([change({ headingSequence: null }, { headingSequence: "1" })]),
    ).toEqual([]);
  });
});

describe("rendering of the project", () => {
  const row = (previousMode: string | null, renderingMode: string) => ({
    capturedMs: at(3),
    previousMode,
    renderingMode,
  });

  it("warns when the pages now need a browser, and notes the way back", () => {
    const [toClient] = deriveRenderingEvents([row("static", "dynamic")]);
    expect(toClient).toMatchObject({
      kind: "rendering-changed",
      category: "content",
      severity: "warn",
      pageCuid: null,
      data: { renderingFrom: "static", renderingTo: "dynamic" },
    });
    const [back] = deriveRenderingEvents([row("dynamic", "static")]);
    expect(back).toMatchObject({ severity: "info" });
  });

  it("says nothing for the first detection or an unchanged mode", () => {
    expect(deriveRenderingEvents([row(null, "static")])).toEqual([]);
    expect(deriveRenderingEvents([row("auto", "dynamic")])).toEqual([]);
    expect(deriveRenderingEvents([row("static", "static")])).toEqual([]);
  });
});

import { afterEach, expect, it, vi } from "vitest";

import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import type { CwvMeasurement } from "#server/workers/lib/cwv-measure";
import {
  makePageComparison,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { createSafeFetch } from "#server/infra/outbound/safe-fetch";

import { FETCH_TIMEOUT_MS, RUN_DEADLINE_MS } from "../limits";
import { runPageComparison, type FetchedPage, type RunDeps } from "../run";

const NOW = new Date("2026-07-15T12:00:00.000Z");

const SENTENCE =
  "Unser Hochzeitsfotograf in Jena begleitet Paare mit Ruhe und viel Erfahrung durch den ganzen Tag und liefert natuerliche Bilder. ";
const article = (title: string) =>
  `<!doctype html><html lang="de"><head><title>${title}</title><meta name="description" content="Hochzeitsfotograf in Jena mit Erfahrung"></head><body><header><nav><a href="/">Start</a></nav></header><main><h1>Hochzeitsfotograf Jena</h1><p>${SENTENCE.repeat(30)}</p><h2>Preise und Pakete</h2><p>${SENTENCE.repeat(10)}</p></main><footer><a href="/impressum">Impressum</a></footer></body></html>`;
const SHELL = `<!doctype html><html><head><title>App</title></head><body><div id="root"></div>${'<script src="/a.js"></script>'.repeat(6)}</body></html>`;
const CHALLENGE = `<!doctype html><html><head><title>Just a moment...</title></head><body><p>Checking your browser before accessing the site.</p><script src="/cdn-cgi/challenge-platform/x.js"></script></body></html>`;

const URLS = {
  own: "https://meine-seite.example/hochzeit/",
  a: "https://rivale-beispiel.de/a/",
  b: "https://zweite-beispiel.de/b/",
};

function reply(body: string, over: Partial<FetchedPage> = {}): FetchedPage {
  return {
    status: 200,
    finalStatus: 200,
    finalUrl: "",
    headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
    body: Buffer.from(body),
    truncated: false,
    redirectCount: 0,
    robotsTags: [],
    responseTimeMs: 120,
    error: null,
    ...over,
  };
}

const measurement = (performance: number): CwvMeasurement => ({
  metrics: {
    lcp: 1.5,
    fid: null,
    cls: 0.01,
    inp: null,
    ttfb: 200,
    fcp: 1,
    si: 2000,
    tbt: 100,
    tti: null,
  },
  scores: {
    performanceScore: performance,
    accessibilityScore: 95,
    bestPracticesScore: 90,
    seoScore: 100,
    pwaScore: null,
  },
  failedAudits: [],
  lighthouseVersion: "12.0.0",
  durationMs: 4000,
  result: {},
});

function deps(
  pages: Record<string, FetchedPage>,
  over: Partial<RunDeps> = {},
): RunDeps & {
  fetchPage: ReturnType<typeof vi.fn>;
  measure: ReturnType<typeof vi.fn>;
} {
  const performances = [80, 90, 100];
  let call = 0;
  return {
    fetchPage: vi.fn(async (url: string) => ({
      ...pages[url]!,
      finalUrl: pages[url]!.finalUrl || url,
    })),
    renderPage: null,
    measure: vi.fn(async () => measurement(performances[call++ % 3]!)),
    now: () => NOW,
    ...over,
  } as never;
}

async function seed(
  statuses: ("queued" | "done" | "fetching")[] = ["queued", "queued", "queued"],
) {
  const user = await makeUser();
  const project = await makeProject({
    userId: user.id,
    rootUrl: "https://meine-seite.example",
  });
  const unit = await makeSerpKeyword({
    keyword: "hochzeitsfotograf jena",
    normalizedKeyword: "hochzeitsfotograf jena",
  });
  const tracked = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "hochzeitsfotograf jena",
    normalizedKeyword: "hochzeitsfotograf jena",
  });
  const urls = [URLS.own, URLS.a, URLS.b];
  const comparison = await makePageComparison({
    projectId: project.id,
    trackedKeywordId: tracked.id,
    pages: urls.map((url, slot) => ({
      slot: slot as 0 | 1 | 2,
      url,
      domain: new URL(url).hostname,
      status: statuses[slot],
    })),
  });
  return { project, tracked, comparison };
}

const pagesOf = (id: number) => pageRepo.listByComparison(id);

describeIntegration("runPageComparison", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads three pages, takes the median of three runs and stores the score", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const d = deps({
        [URLS.own]: reply(article("Hochzeitsfotograf Jena")),
        [URLS.a]: reply(article("Rivale")),
        [URLS.b]: reply(article("Zweiter")),
      });

      const result = await runPageComparison(comparison.id, d);

      expect(result).toEqual({ status: "done" });
      const pages = await pagesOf(comparison.id);
      expect(pages.map((p) => p.status)).toEqual(["done", "done", "done"]);
      expect(pages[0]?.lighthouse?.median?.performance).toBe(90);
      expect(pages[0]?.lighthouse?.runsOk).toBe(3);
      expect(pages[0]?.lighthouseRunsDone).toBe(3);
      expect(pages[0]?.score?.version).toBe(1);
      expect(pages[0]?.scoreTotal).toBe(pages[0]?.score?.total);
      expect(pages[0]?.extractionVersion).toBe(1);
      expect(pages[0]?.signals?.content.mainWordCount).toBeGreaterThan(150);
      expect(d.measure).toHaveBeenCalledTimes(9);
      const row = await comparisonRepo.findById(comparison.id);
      expect(row?.status).toBe("done");
      expect(row?.startedAt).not.toBeNull();
      expect(row?.finishedAt).not.toBeNull();
    }));

  it("blocks a rival that answers 403, keeps the rest and skips its Lighthouse runs", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const d = deps({
        [URLS.own]: reply(article("Hochzeitsfotograf Jena")),
        [URLS.a]: reply("<html><body>Forbidden</body></html>", {
          status: 403,
          finalStatus: 403,
        }),
        [URLS.b]: reply(article("Zweiter")),
      });

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "partial",
      });

      const pages = await pagesOf(comparison.id);
      expect(pages.map((p) => [p.status, p.statusReason])).toEqual([
        ["done", null],
        ["blocked", "http_403"],
        ["done", null],
      ]);
      expect(pages[1]?.signals).toBeNull();
      expect(pages[1]?.score).toBeNull();
      expect(pages[0]?.signals).not.toBeNull();
      expect(d.measure).toHaveBeenCalledTimes(6);
    }));

  it("blocks a bot challenge that answers 200", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const d = deps({
        [URLS.own]: reply(article("Hochzeitsfotograf Jena")),
        [URLS.a]: reply(CHALLENGE),
        [URLS.b]: reply(article("Zweiter")),
      });

      await runPageComparison(comparison.id, d);

      const pages = await pagesOf(comparison.id);
      expect([pages[1]?.status, pages[1]?.statusReason]).toEqual([
        "blocked",
        "bot_challenge",
      ]);
    }));

  it("blocks a challenge whose wording sits in a paragraph", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const wall = `<!doctype html><html><head><title>rivale-beispiel.de</title></head><body><p>Bitte bestaetigen Sie: verify you are human, bevor Sie fortfahren.</p></body></html>`;
      const d = deps({
        [URLS.own]: reply(article("Hochzeitsfotograf Jena")),
        [URLS.a]: reply(wall),
        [URLS.b]: reply(article("Zweiter")),
      });

      await runPageComparison(comparison.id, d);

      const pages = await pagesOf(comparison.id);
      expect([pages[1]?.status, pages[1]?.statusReason]).toEqual([
        "blocked",
        "bot_challenge",
      ]);
    }));

  it("reports a fetch that stalls as timeout, not deadline", () =>
    withCleanDb(async () => {
      const { comparison } = await seed(["queued", "queued", "queued"]);
      const timers = vi.spyOn(AbortSignal, "timeout");
      const stalled = createSafeFetch({
        resolve: async () => ["93.184.216.34"],
        connect: (_url, _address, options) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener("abort", () =>
              reject(options.signal?.reason),
            );
          }),
      });
      const d = deps(
        {
          [URLS.own]: reply(article("a")),
          [URLS.a]: reply(article("b")),
          [URLS.b]: reply(article("c")),
        },
        {
          fetchPage: vi.fn(async (url: string, signal: AbortSignal) => {
            const result = await stalled(url, { timeoutMs: 20, signal });
            return {
              status: result.firstStatus,
              finalStatus: result.finalStatus,
              finalUrl: result.finalUrl,
              headers: result.headers,
              body: result.body ?? Buffer.alloc(0),
              truncated: result.truncated,
              redirectCount: 0,
              robotsTags: [],
              responseTimeMs: result.responseTimeMs,
              error: result.error ? { code: result.error.code } : null,
            };
          }),
        },
      );

      await runPageComparison(comparison.id, d);

      const pages = await pagesOf(comparison.id);
      expect(pages.map((p) => p.statusReason)).toEqual([
        "timeout",
        "timeout",
        "timeout",
      ]);
      // Only the run deadline is a caller timer; the page limit is the fetcher's.
      expect(timers.mock.calls.map(([ms]) => ms)).not.toContain(
        FETCH_TIMEOUT_MS,
      );
    }));

  it("fails an own page that answers 404 and finishes partial", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const d = deps({
        [URLS.own]: reply("<html><body>weg</body></html>", {
          status: 404,
          finalStatus: 404,
        }),
        [URLS.a]: reply(article("Rivale")),
        [URLS.b]: reply(article("Zweiter")),
      });

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "partial",
      });
      const pages = await pagesOf(comparison.id);
      expect([pages[0]?.status, pages[0]?.statusReason]).toEqual([
        "failed",
        "http_404",
      ]);
    }));

  it("finishes failed when no page could be read", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const gone = reply("", {
        status: null,
        finalStatus: null,
        error: { code: "TIMEOUT" },
      });
      const d = deps({ [URLS.own]: gone, [URLS.a]: gone, [URLS.b]: gone });

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "failed",
      });
      const pages = await pagesOf(comparison.id);
      expect(pages.every((p) => p.statusReason === "timeout")).toBe(true);
    }));

  it("renders a page built on the client and keeps it when the render is larger", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const renderPage = vi.fn(async () => ({
        html: article("Hochzeitsfotograf Jena"),
      }));
      const d = deps(
        {
          [URLS.own]: reply(SHELL),
          [URLS.a]: reply(article("Rivale")),
          [URLS.b]: reply(article("Zweiter")),
        },
        { renderPage },
      );

      await runPageComparison(comparison.id, d);

      expect(renderPage).toHaveBeenCalledTimes(1);
      const pages = await pagesOf(comparison.id);
      expect(pages[0]?.status).toBe("done");
      expect(pages[0]?.rendered).toBe(true);
    }));

  it("fails the shell page when rendering throws, without ending the run", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const renderPage = vi.fn(async () => {
        throw new Error("browser down");
      });
      const d = deps(
        {
          [URLS.own]: reply(SHELL),
          [URLS.a]: reply(article("Rivale")),
          [URLS.b]: reply(article("Zweiter")),
        },
        { renderPage },
      );

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "partial",
      });
      const pages = await pagesOf(comparison.id);
      expect([pages[0]?.status, pages[0]?.statusReason]).toEqual([
        "failed",
        "empty_page",
      ]);
    }));

  describeLighthouse();

  it("fails what the deadline skipped", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const real = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
        ms === RUN_DEADLINE_MS ? AbortSignal.abort() : real(ms),
      );
      const d = deps({
        [URLS.own]: reply(article("a")),
        [URLS.a]: reply(article("b")),
        [URLS.b]: reply(article("c")),
      });

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "failed",
      });
      const pages = await pagesOf(comparison.id);
      expect(
        pages.every(
          (p) => p.status === "failed" && p.statusReason === "deadline",
        ),
      ).toBe(true);
      expect(d.fetchPage).not.toHaveBeenCalled();
    }));

  it("resumes a retry with the pages that are not finished", () =>
    withCleanDb(async () => {
      const { comparison } = await seed(["done", "fetching", "queued"]);
      const d = deps({
        [URLS.own]: reply(article("a")),
        [URLS.a]: reply(article("b")),
        [URLS.b]: reply(article("c")),
      });

      await runPageComparison(comparison.id, d);

      expect(d.fetchPage.mock.calls.map((c) => c[0])).toEqual([URLS.a, URLS.b]);
      const pages = await pagesOf(comparison.id);
      expect(pages.map((p) => p.status)).toEqual(["done", "done", "done"]);
    }));

  it("leaves a finished comparison alone and rejects an unknown one", () =>
    withCleanDb(async () => {
      const { project, tracked } = await seed();
      const finished = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        status: "done",
      });
      const d = deps({});

      expect(await runPageComparison(finished.id, d)).toEqual({
        status: "done",
      });
      expect(d.fetchPage).not.toHaveBeenCalled();
      await expect(runPageComparison(999_999, d)).rejects.toMatchObject({
        statusCode: 404,
      });
    }));

  describe("a failure outside a page", () => {
    const breakingClock = (): RunDeps["now"] => {
      let calls = 0;
      return () => {
        calls += 1;
        if (calls === 1) throw new Error("clock broke");
        return NOW;
      };
    };

    it("is retried: the comparison keeps running", () =>
      withCleanDb(async () => {
        const { comparison } = await seed();
        const d = deps({}, { now: breakingClock() });

        await expect(runPageComparison(comparison.id, d)).rejects.toThrow(
          "clock broke",
        );

        expect((await comparisonRepo.findById(comparison.id))?.status).toBe(
          "running",
        );
      }));

    it("on the last attempt releases the running slot", () =>
      withCleanDb(async () => {
        const { comparison } = await seed();
        const d = deps({}, { now: breakingClock() });

        await expect(
          runPageComparison(comparison.id, d, { lastAttempt: true }),
        ).rejects.toThrow("clock broke");

        expect((await comparisonRepo.findById(comparison.id))?.status).toBe(
          "failed",
        );
        const pages = await pagesOf(comparison.id);
        expect(
          pages.every(
            (p) => p.status === "failed" && p.statusReason === "internal",
          ),
        ).toBe(true);
      }));
  });
});

function describeLighthouse() {
  const good = () => ({
    [URLS.own]: reply(article("Hochzeitsfotograf Jena")),
    [URLS.a]: reply(article("Rivale")),
    [URLS.b]: reply(article("Zweiter")),
  });

  it("keeps the page done without Lighthouse when the browser is not configured", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const d = deps(good(), { measure: null });

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "done",
      });
      const pages = await pagesOf(comparison.id);
      expect(pages[0]?.lighthouse?.error).toBe("browserless_not_configured");
      expect(pages[0]?.lighthouse?.median).toBeNull();
      expect(pages[0]?.score?.complete).toBe(false);
      expect(pages[0]?.score?.max).toBe(85);
    }));

  it("uses the runs that worked when one of three fails", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const measure = vi
        .fn()
        .mockResolvedValueOnce(measurement(80))
        .mockRejectedValueOnce(new Error("crashed"))
        .mockResolvedValue(measurement(100));
      const d = deps(good(), { measure });

      await runPageComparison(comparison.id, d);

      const pages = await pagesOf(comparison.id);
      expect(pages[0]?.lighthouse?.runsOk).toBe(2);
      expect(pages[0]?.lighthouse?.median?.performance).toBe(90);
      expect(pages[0]?.lighthouse?.error).toBeNull();
    }));

  it("stops after two failed runs in a row and names the error", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const measure = vi
        .fn()
        .mockRejectedValue(new Error("Lighthouse timeout after 150 s"));
      const d = deps(good(), { measure });

      expect(await runPageComparison(comparison.id, d)).toEqual({
        status: "done",
      });

      const pages = await pagesOf(comparison.id);
      expect(measure).toHaveBeenCalledTimes(6);
      expect(pages[0]?.status).toBe("done");
      expect(pages[0]?.lighthouse?.error).toBe("timeout");
      expect(pages[0]?.score?.complete).toBe(false);
    }));

  it("names any other failure lighthouse_failed", () =>
    withCleanDb(async () => {
      const { comparison } = await seed();
      const measure = vi.fn().mockRejectedValue(new Error("crashed"));

      await runPageComparison(comparison.id, deps(good(), { measure }));

      expect((await pagesOf(comparison.id))[0]?.lighthouse?.error).toBe(
        "lighthouse_failed",
      );
    }));
}

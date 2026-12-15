import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages, pageStateEvents, syncEvents } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makePage, makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processPageStatusCheck before it is rewired onto the service layer. Do not
 * "fix" anything found here; a bug pinned as-is is reported separately for a
 * sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. `globalThis.fetch` — the ONLY network boundary the processor actually
 *    calls: `safeFetch` and the browser render are both pointed at it below.
 *    Stubbed via `vi.stubGlobal("fetch", ...)`, routed by URL per test. An
 *    unmatched URL throws loudly so a test can't silently pass on the wrong
 *    request.
 *
 * 2. "#server/infra/outbound/url-policy" — `checkUrl` does a real `dns/promises`
 *    lookup, which is a real network call under plain Node/Vitest (and the
 *    task brief forbids network calls, ever). Replaced with a `vi.fn()`
 *    that resolves `{ valid: true, pinnedIp: "203.0.113.10" }` by default;
 *    individual tests reconfigure it to reject with the mocked
 *    `UrlValidationError` class (re-exported from this same mock, so the
 *    processor's `error instanceof UrlValidationError` check still matches)
 *    to exercise the SSRF-rejection branches without touching DNS.
 *    `validateAndFetchUrl`/`isPrivateIP` are not used by this processor and
 *    are not re-exported.
 *
 * 3. "ioredis" — module-wide shared mock (`redisMocks`), identical rationale
 *    to the gsc/serp characterization tests: `#server/services/events/project-events`
 *    (`publishProjectEvent`, real, NOT mocked) constructs its own
 *    `new Redis()` at module load, and the mock constructor always returns
 *    this same object, so `redisMocks.publish` proves the pub/sub side.
 *    `#server/services/events/project-events` is deliberately NOT mocked — its write to
 *    `sync_events` runs for real against the test database, which is what
 *    lets these tests assert on persisted rows instead of a mock's call
 *    args.
 *
 * Nothing else is mocked: `db`, `#server/db/schema`, and
 * `#server/workers/lib/browserless` run for real.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`. TZ=UTC.
 * `pages.lastStatusCheckAt`/`updatedAt` are stamped from `new Date()` inside
 * the processor and therefore track the fake clock exactly — but
 * `page_state_events.capturedAt` is a Postgres `DEFAULT now()` column that
 * the processor's insert never overrides, so it is stamped by the *real*
 * database clock, not the faked JS clock. See the "clock" describe block
 * below, which pins that split explicitly — it is exactly the kind of thing
 * a rewire could silently "fix" by having the new code pass an explicit
 * `capturedAt: new Date()`, which would change behaviour.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const validateUrlMock = vi.hoisted(() =>
  vi.fn(async (_url: string) => ({ valid: true, pinnedIp: "203.0.113.10" })),
);

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("#server/workers/lib/browser-render", async () => ({
  renderPage: (await import("#server/test/outbound")).renderViaGlobalFetch,
}));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => {
    await validateUrlMock(url);
    return { url: new URL(url), address: "93.184.216.34" };
  },
}));

vi.mock("#server/infra/outbound/safe-fetch", async (importActual) => {
  const actual =
    await importActual<typeof import("#server/infra/outbound/safe-fetch")>();
  const { connectViaGlobalFetch } = await import("#server/test/outbound");
  return {
    ...actual,
    safeFetch: actual.createSafeFetch({ connect: connectViaGlobalFetch }),
  };
});

const { processPageStatusCheck } = await import("../page-status-check");
const { UrlValidationError: MockUrlValidationError } =
  await import("#server/infra/outbound/url-policy");

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function htmlResponse(html: string, status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function redirectResponse(location: string, status = 301) {
  return new Response(null, { status, headers: { location } });
}

/** A response-shaped object outside the range `new Response()` allows (200-599). */
function fakeStatusResponse(status: number) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers({ "content-type": "text/plain" }),
    text: async () => "",
  } as unknown as Response;
}

/**
 * A response-shaped object carrying a `Location` header value that the real
 * WHATWG `Headers` constructor would reject outright (e.g. containing a
 * control character). A real `Response`/`Headers` can't hold this value at
 * all, so this hand-builds just the surface the processor actually reads:
 * `.status` and `.headers.get(name)`.
 */
function fakeRedirectResponseWithRawLocation(location: string, status = 302) {
  return {
    status,
    ok: false,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "location" ? location : null,
    },
    text: async () => "",
  } as unknown as Response;
}

function allowAllRobotsTxt() {
  return new Response("User-agent: *\nAllow: /", {
    status: 200,
    headers: { "content-type": "text/plain" },
  });
}

describeIntegration("processPageStatusCheck", () => {
  const testUserId = "test-user-page-status-check";
  let projectId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.set.mockClear();
    redisMocks.del.mockClear();
    redisMocks.get.mockClear();
    redisMocks.publish.mockClear();
    validateUrlMock.mockReset().mockResolvedValue({
      valid: true,
      pinnedIp: "203.0.113.10",
    });

    process.env.BROWSERLESS_URL = "http://browserless.test/";
    process.env.BROWSERLESS_TOKEN = "test-token";
    delete process.env.BROWSERLESS_API_KEY;

    const user = await makeUser({
      id: testUserId,
      email: "page-status-check@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-page-status-check-project",
    });
    projectId = project.id;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await truncateAll();
  });

  // -------------------------------------------------------------------
  // Rows written: happy path
  // -------------------------------------------------------------------

  it("static 200 OK: writes statusCode/canonical/metaRobots/title/robotsBlocked to pages, appends one page_state_events row, persists+publishes a completion event, and returns {success:true}", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/story",
      renderingMode: "static",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/story") {
          return htmlResponse(
            `<html><head><title>Example Story</title>
              <meta name="description" content="A story.">
              <link rel="canonical" href="/story">
              <meta name="robots" content="index, follow">
            </head><body>
              <nav><a href="/">Home</a></nav>
              <main><h1>Hello World</h1>
                <p>Some words here <a href="/other">link</a> and <img src="a.png"></p></main>
              <footer>Imprint</footer>
            </body></html>`,
          );
        }
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const result = await processPageStatusCheck({
      data: { pageId: page.id, projectId },
    });

    expect(result).toEqual({ success: true });

    const pageRows = await db.select().from(pages).where(eq(pages.id, page.id));
    expect(pageRows[0]).toEqual(
      expect.objectContaining({
        statusCode: 200,
        canonicalUrl: "https://example.com/story",
        metaRobots: "index, follow",
        title: "Example Story",
        robotsBlocked: false,
        lastStatusCheckAt: FIXED_NOW,
        updatedAt: FIXED_NOW,
      }),
    );

    const eventsRows = await db
      .select()
      .from(pageStateEvents)
      .where(eq(pageStateEvents.pageId, page.id));
    expect(eventsRows).toEqual([
      expect.objectContaining({
        pageId: page.id,
        projectId,
        statusCode: 200,
        finalUrl: "https://example.com/story",
        canonicalUrl: "https://example.com/story",
        metaRobots: "index, follow",
        title: "Example Story", // read from the document
        metaDescription: "A story.",
        h1Texts: ["Hello World"],
        imagesMissingAlt: 1,
        // Main content only: the nav and the footer are the frame.
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        mainWordCount: 7,
        contentInternalLinkCount: 1,
        frameHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        frameInternalLinkCount: 1,
        extractionVersion: 2,
        // What `pages` keeps as current state is kept per check as well.
        headingSequence: "1",
        h1Count: 1,
        imageCount: 1,
        canonicalHeader: "", // read, and the response sent none
        internalLinkCount: 2,
        externalLinkCount: 0,
        htmlTruncated: false,
        contentType: "text/html; charset=utf-8",
        contentBytes: expect.any(Number),
        robotsBlocked: false,
        redirectChain: [],
        errorMessage: null, // statusCode !== null -> errorMessage forced to null on insert
      }),
    ]);

    const syncRows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(syncRows).toHaveLength(1); // no progress event: index/total were not supplied
    expect(syncRows[0]).toEqual(
      expect.objectContaining({
        type: "page-status-check-complete",
        metadata: expect.objectContaining({
          page_id: page.id,
          status_code: 200,
          final_url: "https://example.com/story",
          rendering_mode: "static",
        }),
      }),
    );
    expect(redisMocks.publish).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      expect.stringContaining("page-status-check-complete"),
    );
  });

  // ADDED 2026-07-28 alongside a deliberate fix.
  //
  // The static shell and the rendered DOM carry DIFFERENT
  // title/canonical/robots values, so an assertion on the rendered ones fails
  // if the signals stop flowing from the browser.
  it("dynamic rendering: index signals come from the Browserless-rendered DOM, overriding the static shell's", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/spa",
      renderingMode: "dynamic",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();

        // The pre-hydration shell: a placeholder title, no canonical.
        if (url === "https://example.com/spa") {
          return htmlResponse(
            `<html><head><title>Loading…</title>
              <meta name="robots" content="noindex">
            </head><body><div id="app"></div></body></html>`,
          );
        }
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();

        // The post-render DOM: real title, canonical, and an indexable robots.
        if (url.startsWith("http://browserless.test/content")) {
          return htmlResponse(
            `<html><head><title>Rendered Story</title>
              <link rel="canonical" href="/spa-canonical">
              <meta name="robots" content="index, follow">
            </head><body><h1>hydrated</h1></body></html>`,
          );
        }

        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const result = await processPageStatusCheck({
      data: { pageId: page.id, projectId },
    });
    expect(result).toEqual({ success: true });

    const pageRows = await db.select().from(pages).where(eq(pages.id, page.id));
    expect(pageRows[0]).toEqual(
      expect.objectContaining({
        statusCode: 200,
        // From the rendered DOM, NOT the "Loading…"/noindex shell.
        title: "Rendered Story",
        canonicalUrl: "https://example.com/spa-canonical",
        metaRobots: "index, follow",
      }),
    );
  });

  it("emits a progress event AND a completion event (two sync_events rows) when index/total are supplied, before Browserless resolution runs", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/progress",
      renderingMode: "static",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/progress")
          return htmlResponse("<html><head></head></html>");
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    await processPageStatusCheck({
      data: { pageId: page.id, projectId, index: 2, total: 5 },
    });

    const syncRows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(syncRows.map((r) => r.type).sort()).toEqual([
      "page-status-check-complete",
      "page-status-check-progress",
    ]);
    const progress = syncRows.find(
      (r) => r.type === "page-status-check-progress",
    )!;
    expect(progress.metadata).toEqual(
      expect.objectContaining({ page_id: page.id, index: 2, total: 5 }),
    );
  });

  it("dedup path is append-only: two runs against the same page write TWO page_state_events rows, never extending/upserting the first", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/repeat",
      renderingMode: "static",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/repeat")
          return htmlResponse("<html><head></head></html>");
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    await processPageStatusCheck({ data: { pageId: page.id, projectId } });
    await processPageStatusCheck({ data: { pageId: page.id, projectId } });

    const rows = await db
      .select()
      .from(pageStateEvents)
      .where(eq(pageStateEvents.pageId, page.id));
    expect(rows).toHaveLength(2); // no compaction/extension logic exists in this processor
  });

  // -------------------------------------------------------------------
  // Clock: JS fake-timer Date vs Postgres DEFAULT now()
  // -------------------------------------------------------------------

  describe("clock", () => {
    it("pages.lastStatusCheckAt/updatedAt follow the faked JS clock, but page_state_events.capturedAt is stamped by Postgres's real now() (the insert never sets it explicitly)", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/clock",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/clock")
            return htmlResponse("<html><head></head></html>");
          if (url === "https://example.com/robots.txt")
            return allowAllRobotsTxt();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      // Real wall-clock reference, independent of the faked Date.
      const realNowMs = performance.timeOrigin + performance.now();

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const pageRows = await db
        .select()
        .from(pages)
        .where(eq(pages.id, page.id));
      expect(pageRows[0]!.lastStatusCheckAt).toEqual(FIXED_NOW);
      expect(pageRows[0]!.updatedAt).toEqual(FIXED_NOW);

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      const capturedAt = eventRows[0]!.capturedAt as unknown as Date;
      // FIXED_NOW is 2026-07-15, far from the real test-run wall clock — if
      // capturedAt tracked the fake clock it would equal FIXED_NOW exactly.
      expect(capturedAt.getTime()).not.toBe(FIXED_NOW.getTime());
      expect(Math.abs(capturedAt.getTime() - realNowMs)).toBeLessThan(60_000);
    });
  });

  // -------------------------------------------------------------------
  // Redirect chain tracking (incl. the off-by-one "drops the final hop" pin)
  // -------------------------------------------------------------------

  describe("redirect chain tracking", () => {
    it("single redirect: statusCode is the FIRST response's code and redirectChain holds both requests", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/r1",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/r1")
            return redirectResponse("/r1-target", 301);
          if (url === "https://example.com/r1-target")
            return htmlResponse(
              "<html><head><title>Target</title></head></html>",
            );
          if (url === "https://example.com/robots.txt")
            return allowAllRobotsTxt();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 301,
          finalStatusCode: 200,
          redirectCount: 1,
          finalUrl: "https://example.com/r1-target",
          redirectChain: [
            { url: "https://example.com/r1", status: 301 },
            { url: "https://example.com/r1-target", status: 200 },
          ],
        }),
      );
    });

    it("two redirects: redirectChain holds every request in order", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/r2",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/r2")
            return redirectResponse("/r2-mid", 302);
          if (url === "https://example.com/r2-mid")
            return redirectResponse("/r2-final", 302);
          if (url === "https://example.com/r2-final")
            return htmlResponse("<html><head></head></html>");
          if (url === "https://example.com/robots.txt")
            return allowAllRobotsTxt();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 302,
          finalUrl: "https://example.com/r2-final",
          redirectCount: 2,
          title: null, // the document is the target's, not this URL's
          redirectChain: [
            { url: "https://example.com/r2", status: 302 },
            { url: "https://example.com/r2-mid", status: 302 },
            { url: "https://example.com/r2-final", status: 200 },
          ],
        }),
      );
    });

    it("redirect with no Location header: treated as a final response immediately, without following anything further", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/r-no-loc",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/r-no-loc")
            return new Response(null, { status: 301 });
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 301,
          finalUrl: "https://example.com/r-no-loc",
          redirectChain: [],
          errorMessage: null,
        }),
      );
    });

    it("redirect to an unparsable Location: returns the pre-redirect URL as final, with NO errorMessage recorded (silently swallowed)", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/r-bad-loc",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/r-bad-loc") {
            // A control character makes `new URL(location, base)` throw. A real
            // `Headers`/`Response` would reject this value at construction time
            // (before the processor ever saw it), so this is hand-built instead
            // of going through `redirectResponse`.
            return fakeRedirectResponseWithRawLocation(
              "http://\x00invalid",
              302,
            );
          }
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 302,
          finalUrl: "https://example.com/r-bad-loc",
          redirectChain: [],
          errorMessage: null,
        }),
      );
    });

    it("max-redirects boundary: 10 redirects then a final response succeeds; an 11th reports 'Too many redirects' with the FIRST response's status code", async () => {
      function chainFetch(hops: number) {
        return vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          const match = /\/hop-(\d+)$/.exec(url);
          if (url === "https://example.com/chain-start")
            return redirectResponse("/hop-1", 302);
          if (match) {
            const n = Number(match[1]);
            if (n < hops) return redirectResponse(`/hop-${n + 1}`, 302);
            return htmlResponse("<html><head></head></html>");
          }
          throw new Error(`Unexpected fetch: ${url}`);
        });
      }

      const pageOk = await makePage({
        projectId,
        url: "https://example.com/chain-start",
        renderingMode: "static",
      });
      vi.stubGlobal("fetch", chainFetch(10)); // 10 redirects, the 11th request is final
      await processPageStatusCheck({ data: { pageId: pageOk.id, projectId } });
      const okRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, pageOk.id));
      expect(okRows[0]).toEqual(
        expect.objectContaining({ statusCode: 302, errorMessage: null }),
      );

      const pageMax = await makePage({
        projectId,
        url: "https://example.com/chain-start-2",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          const match = /\/hop2-(\d+)$/.exec(url);
          if (url === "https://example.com/chain-start-2")
            return redirectResponse("/hop2-1", 302);
          if (match)
            return redirectResponse(`/hop2-${Number(match[1]) + 1}`, 302); // never resolves
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );
      await processPageStatusCheck({ data: { pageId: pageMax.id, projectId } });
      const maxRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, pageMax.id));
      // Re-recorded: the insert used to apply
      // `errorMessage: statusCode === null ? errorMessage : null`, which threw
      // away "Too many redirects" whenever any statusCode had been captured —
      // and on this path the FIRST response's 302 always counts as captured,
      // so the reason a page stopped resolving was never written down. The
      // status code and the error are both recorded now.
      expect(maxRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 302,
          errorMessage: "Too many redirects",
        }),
      );
    });
  });

  // -------------------------------------------------------------------
  // SSRF validation boundary (stubbed validateUrl)
  // -------------------------------------------------------------------

  describe("SSRF URL validation", () => {
    it("initial URL fails validation: statusCode stays null, pages row is NOT updated with content fields, page_state_events records the validation error, and NO fetch is attempted", async () => {
      const page = await makePage({
        projectId,
        url: "https://blocked.example/page",
        renderingMode: "static",
      });
      validateUrlMock.mockRejectedValueOnce(
        new MockUrlValidationError(
          "Resolved IP 10.0.0.5 is in a private or reserved range",
          "PRIVATE_IP_DETECTED",
        ),
      );
      const fetchSpy = vi.fn(async () => {
        throw new Error("fetch must not be called");
      });
      vi.stubGlobal("fetch", fetchSpy);

      const result = await processPageStatusCheck({
        data: { pageId: page.id, projectId },
      });
      expect(result).toEqual({ success: true });
      expect(fetchSpy).not.toHaveBeenCalled();

      const pageRows = await db
        .select()
        .from(pages)
        .where(eq(pages.id, page.id));
      expect(pageRows[0]!.statusCode).toBeNull();
      expect(pageRows[0]!.canonicalUrl).toBeNull();

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: null,
          errorMessage:
            "Resolved IP 10.0.0.5 is in a private or reserved range",
        }),
      );
    });

    it("a mid-chain redirect target fails validation: the redirect's status is kept, with no final status and the validation error", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/r-ssrf",
        renderingMode: "static",
      });
      validateUrlMock.mockImplementation(async (url: string) => {
        if (url === "https://example.com/r-ssrf")
          return { valid: true, pinnedIp: "203.0.113.10" };
        throw new MockUrlValidationError(
          "Resolved IP is in a private or reserved range",
          "PRIVATE_IP_DETECTED",
        );
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/r-ssrf")
            return redirectResponse("/internal", 302);
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 302,
          finalStatusCode: null,
          finalUrl: "https://example.com/r-ssrf",
          errorMessage: "Resolved IP is in a private or reserved range",
        }),
      );
    });
  });

  // -------------------------------------------------------------------
  // Timeout / connection failure classification
  // -------------------------------------------------------------------

  describe("fetch failure classification", () => {
    it("generic connection error: errorMessage is the thrown error's own message", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/econnrefused",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("connect ECONNREFUSED");
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const eventRows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(eventRows[0]).toEqual(
        expect.objectContaining({
          statusCode: null,
          errorMessage: "connect ECONNREFUSED",
          title: null, // not read: unknown, not empty
          metaDescription: null,
          h1Texts: null,
          contentHash: null,
          mainWordCount: null,
          frameHash: null,
          extractionVersion: null,
          headingSequence: null,
          h1Count: null,
          canonicalHeader: null,
          htmlTruncated: null,
          contentType: null,
          contentBytes: null,
        }),
      );
    });

    it("(pinned as-is) a technical crawl failure keeps the page's LAST successful content signals untouched — the pages UPDATE omits statusCode/canonicalUrl/metaRobots/title/robotsBlocked entirely", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/keep-last",
        renderingMode: "static",
        statusCode: 200,
        canonicalUrl: "https://example.com/keep-last",
        metaRobots: "index, follow",
        title: "Old Title",
        robotsBlocked: false,
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("network down");
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const pageRows = await db
        .select()
        .from(pages)
        .where(eq(pages.id, page.id));
      expect(pageRows[0]).toEqual(
        expect.objectContaining({
          statusCode: 200,
          canonicalUrl: "https://example.com/keep-last",
          metaRobots: "index, follow",
          title: "Old Title",
          robotsBlocked: false,
        }),
      );
    });
  });

  // -------------------------------------------------------------------
  // HTTP status classification boundaries
  // -------------------------------------------------------------------

  describe("normalizeWebsiteStatusCode boundaries", () => {
    it("199 is out of range -> null; 200 is in range -> 200 (both edges of the lower bound)", async () => {
      const page199 = await makePage({
        projectId,
        url: "https://example.com/s199",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          if (input.toString() === "https://example.com/s199")
            return fakeStatusResponse(199);
          throw new Error("unexpected");
        }),
      );
      await processPageStatusCheck({ data: { pageId: page199.id, projectId } });
      const rows199 = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page199.id));
      expect(rows199[0]!.statusCode).toBeNull();
      expect(rows199[0]!.errorMessage).toBe(
        "Fetch returned an invalid HTTP status",
      );

      const page200 = await makePage({
        projectId,
        url: "https://example.com/s200",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/s200")
            return fakeStatusResponse(200);
          throw new Error("unexpected");
        }),
      );
      await processPageStatusCheck({ data: { pageId: page200.id, projectId } });
      const rows200 = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page200.id));
      expect(rows200[0]!.statusCode).toBe(200);
    });

    it("599 is in range -> 599; 600 is out of range -> null (both edges of the upper bound)", async () => {
      const page599 = await makePage({
        projectId,
        url: "https://example.com/s599",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          if (input.toString() === "https://example.com/s599")
            return fakeStatusResponse(599);
          throw new Error("unexpected");
        }),
      );
      await processPageStatusCheck({ data: { pageId: page599.id, projectId } });
      const rows599 = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page599.id));
      expect(rows599[0]!.statusCode).toBe(599);

      const page600 = await makePage({
        projectId,
        url: "https://example.com/s600",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          if (input.toString() === "https://example.com/s600")
            return fakeStatusResponse(600);
          throw new Error("unexpected");
        }),
      );
      await processPageStatusCheck({ data: { pageId: page600.id, projectId } });
      const rows600 = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page600.id));
      expect(rows600[0]!.statusCode).toBeNull();
    });
  });

  // -------------------------------------------------------------------
  // robots.txt classification: blocked (true) vs allowed (false) vs
  // unreachable (null) are three DISTINCT outcomes
  // -------------------------------------------------------------------

  describe("robots.txt classification", () => {
    it("a matching Disallow rule -> robotsBlocked: true", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/admin/secret",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/admin/secret")
            return htmlResponse("<html><head></head></html>");
          if (url === "https://example.com/robots.txt") {
            return new Response("User-agent: *\nDisallow: /admin/\n", {
              status: 200,
            });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );
      await processPageStatusCheck({ data: { pageId: page.id, projectId } });
      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(rows[0]!.robotsBlocked).toBe(true);
    });

    it("robots.txt fetch itself fails (network error) -> robotsBlocked: null, DISTINCT from a non-blocking robots.txt (false)", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/robots-down",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/robots-down")
            return htmlResponse("<html><head></head></html>");
          if (url === "https://example.com/robots.txt")
            throw new Error("robots.txt unreachable");
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );
      await processPageStatusCheck({ data: { pageId: page.id, projectId } });
      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(rows[0]!.robotsBlocked).toBeNull();
    });

    it('robots.txt responds non-ok (404) -> robotsBlocked: false (treated as "no rules", not as unreachable)', async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/no-robots-file",
        renderingMode: "static",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/no-robots-file")
            return htmlResponse("<html><head></head></html>");
          if (url === "https://example.com/robots.txt")
            return new Response("Not Found", { status: 404 });
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );
      await processPageStatusCheck({ data: { pageId: page.id, projectId } });
      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(rows[0]!.robotsBlocked).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // HTML index-signal extraction: content-type gate
  // -------------------------------------------------------------------

  it("non-HTML content-type on the final response: canonicalUrl/metaRobots/title all stay null even on a 200", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/api/data.json",
      renderingMode: "static",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/api/data.json")
          return jsonResponse({ ok: true });
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );
    await processPageStatusCheck({ data: { pageId: page.id, projectId } });
    const rows = await db
      .select()
      .from(pageStateEvents)
      .where(eq(pageStateEvents.pageId, page.id));
    expect(rows[0]).toEqual(
      expect.objectContaining({
        statusCode: 200,
        canonicalUrl: null,
        metaRobots: null,
      }),
    );
  });

  // -------------------------------------------------------------------
  // resolveRenderingMode precedence
  // -------------------------------------------------------------------

  describe("resolveRenderingMode precedence", () => {
    it("a page-level 'static' override wins even when the project default is 'dynamic' — Browserless is never called", async () => {
      const dynamicProject = await makeProject({
        userId: testUserId,
        cuid: "test-page-status-rendering-project",
        renderingMode: "dynamic",
      });
      const page = await makePage({
        projectId: dynamicProject.id,
        url: "https://example.com/forced-static",
        renderingMode: "static",
      });
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/forced-static")
          return htmlResponse("<html><head></head></html>");
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      await processPageStatusCheck({
        data: { pageId: page.id, projectId: dynamicProject.id },
      });

      expect(
        fetchMock.mock.calls.some(([req]) =>
          req.toString().includes("browserless.test"),
        ),
      ).toBe(false);
      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, dynamicProject.id));
      expect(syncRows[0]!.metadata).toEqual(
        expect.objectContaining({ rendering_mode: "static" }),
      );
    });

    it("no page override + project 'auto' resolves to 'dynamic' (auto prefers dynamic per the code comment)", async () => {
      const autoProject = await makeProject({
        userId: testUserId,
        cuid: "test-page-status-auto-project",
        renderingMode: "auto",
      });
      const page = await makePage({
        projectId: autoProject.id,
        url: "https://example.com/auto-page",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/auto-page")
            return htmlResponse("<html><head></head></html>");
          if (url === "https://example.com/robots.txt")
            return allowAllRobotsTxt();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({
        data: { pageId: page.id, projectId: autoProject.id },
      });

      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, autoProject.id));
      expect(syncRows[0]!.metadata).toEqual(
        expect.objectContaining({ rendering_mode: "dynamic" }),
      );
    });

    it("no page override + project renderingMode 'static' (an explicit non-auto, non-dynamic value) resolves to 'static'", async () => {
      const staticProject = await makeProject({
        userId: testUserId,
        cuid: "test-page-status-static-project",
        renderingMode: "static",
      });
      const page = await makePage({
        projectId: staticProject.id,
        url: "https://example.com/static-default",
      });
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/static-default")
          return htmlResponse("<html><head></head></html>");
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      await processPageStatusCheck({
        data: { pageId: page.id, projectId: staticProject.id },
      });

      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, staticProject.id));
      expect(syncRows[0]!.metadata).toEqual(
        expect.objectContaining({ rendering_mode: "static" }),
      );
      expect(
        fetchMock.mock.calls.some(([req]) =>
          req.toString().includes("browserless.test"),
        ),
      ).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // Dynamic rendering / Browserless enhancement
  // -------------------------------------------------------------------

  describe("dynamic rendering with Browserless", () => {
    it("direct crawl returns NO status: the failure is recorded and the browser is not asked", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/dyn-fallback",
        renderingMode: "dynamic",
      });
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/dyn-fallback")
          throw new Error("direct crawl unreachable");
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(rows[0]).toEqual(
        expect.objectContaining({
          statusCode: null,
          errorMessage: "direct crawl unreachable",
          canonicalUrl: null,
          robotsBlocked: null,
        }),
      );
    });

    it("keeps the static signals when the rendered page cannot be had", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/dyn-keep-direct",
        renderingMode: "dynamic",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/dyn-keep-direct") {
            return htmlResponse(
              '<html><head><title>Direct Title</title><link rel="canonical" href="/dyn-keep-direct"><meta name="robots" content="index, follow"></head></html>',
            );
          }
          if (url === "https://example.com/robots.txt")
            return allowAllRobotsTxt();
          if (url.startsWith("http://browserless.test/performance")) {
            // Browserless reports a successful check against a totally different URL.
            // (A non-2xx browserless status can't be used here to make the same point:
            // fetchUrlWithBrowserless treats !response.ok as its OWN internal failure
            // and swallows it before this ever reaches the caller — see the "direct
            // crawl returns NO status" test above for that path instead.)
            return jsonResponse({
              data: {
                statusCode: 200,
                finalUrl: "https://example.com/somewhere-else",
              },
            });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(rows[0]).toEqual(
        expect.objectContaining({
          statusCode: 200,
          finalUrl: "https://example.com/dyn-keep-direct",
          canonicalUrl: "https://example.com/dyn-keep-direct",
          metaRobots: "index, follow",
          robotsBlocked: false,
        }),
      );
    });

    it("Browserless not configured: dynamic mode keeps the static result and never calls the Browserless endpoint", async () => {
      delete process.env.BROWSERLESS_TOKEN;
      delete process.env.BROWSERLESS_API_KEY;
      const page = await makePage({
        projectId,
        url: "https://example.com/dyn-no-config",
        renderingMode: "dynamic",
      });
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/dyn-no-config")
          return htmlResponse("<html><head></head></html>");
        if (url === "https://example.com/robots.txt")
          return allowAllRobotsTxt();
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      const result = await processPageStatusCheck({
        data: { pageId: page.id, projectId },
      });
      expect(result).toEqual({ success: true });
      expect(
        fetchMock.mock.calls.some(([req]) =>
          req.toString().includes("browserless"),
        ),
      ).toBe(false);

      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(rows[0]!.statusCode).toBe(200);
    });
  });

  // -------------------------------------------------------------------
  // Status columns and when signals are written
  // -------------------------------------------------------------------

  describe("final status and signals", () => {
    const run = async (
      url: string,
      routes: Record<string, () => Response>,
      stored: { title?: string } = {},
    ) => {
      const page = await makePage({ projectId, url, renderingMode: "static" });
      if (stored.title) {
        await db
          .update(pages)
          .set({ title: stored.title })
          .where(eq(pages.id, page.id));
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const route = routes[input.toString()];
          return route ? route() : allowAllRobotsTxt();
        }),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const [row] = await db.select().from(pages).where(eq(pages.id, page.id));
      const [event] = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      return { row: row!, event: event! };
    };

    it("stores a 301 to a 404 with both statuses", async () => {
      const { row, event } = await run("https://example.com/old", {
        "https://example.com/old": () => redirectResponse("/gone", 301),
        "https://example.com/gone": () =>
          htmlResponse("<title>Not found</title>", 404),
      });

      expect(row).toMatchObject({
        statusCode: 301,
        finalStatusCode: 404,
        finalUrl: "https://example.com/gone",
        redirectCount: 1,
        title: null,
        signalsCheckedAt: null,
      });
      expect(event.redirectChain).toHaveLength(2);
    });

    it.each([
      ["with an HTML body", () => htmlResponse("<title>Oops</title>", 500)],
      ["without a body", () => new Response(null, { status: 500 })],
    ])("keeps the stored title on a 500 %s", async (_label, respond) => {
      const { row } = await run(
        "https://example.com/prices",
        { "https://example.com/prices": respond },
        { title: "Preise" },
      );

      expect(row).toMatchObject({ statusCode: 500, title: "Preise" });
    });

    it("stores every signal of a page that was read", async () => {
      const { row, event } = await run("https://www.example.com/preise", {
        "https://www.example.com/preise": () =>
          htmlResponse(`<html lang="de"><head><title>Preise</title>
            <meta name="description" content="Was es kostet">
            <link rel="canonical" href="/preise"></head><body>
            <h1>Unsere Preise</h1><h2>Pakete</h2><img src="a">
            <a href="https://example.com/kontakt">Kontakt</a>
            <a href="https://other.test/">Partner</a></body></html>`),
      });

      expect(row).toMatchObject({
        title: "Preise",
        metaDescription: "Was es kostet",
        canonicalUrl: "https://www.example.com/preise",
        h1Count: 1,
        h1Texts: ["Unsere Preise"],
        headingSequence: "12",
        wordCount: 5,
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        imageCount: 1,
        imagesMissingAlt: 1,
        canonicalHeader: null,
        internalLinkCount: 1,
        externalLinkCount: 1,
        htmlTruncated: false,
        contentType: "text/html; charset=utf-8",
        contentBytes: expect.any(Number),
        responseTimeMs: expect.any(Number),
      });
      expect(event).toMatchObject({
        wordCount: 5,
        responseTimeMs: row.responseTimeMs,
      });
    });

    it("stores a document cut at 1 MiB as truncated", async () => {
      const { row } = await run("https://example.com/huge", {
        "https://example.com/huge": () =>
          htmlResponse(`<title>Huge</title><p>${"word ".repeat(250_000)}`),
      });

      expect(row).toMatchObject({
        title: "Huge",
        htmlTruncated: true,
        contentBytes: 1_048_576,
      });
    });

    it("leaves the signal columns alone on a 500 and still records the timing", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/down",
        renderingMode: "static",
      });
      const stored = {
        metaDescription: "Alt",
        h1Count: 1,
        h1Texts: ["Alt"],
        wordCount: 300,
        contentHash: "abc",
        imageCount: 2,
        htmlTruncated: false,
      };
      await db.update(pages).set(stored).where(eq(pages.id, page.id));
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) =>
          input.toString() === "https://example.com/down"
            ? htmlResponse("<title>Oops</title><h1>Error</h1>", 500)
            : allowAllRobotsTxt(),
        ),
      );

      await processPageStatusCheck({ data: { pageId: page.id, projectId } });

      const [row] = await db.select().from(pages).where(eq(pages.id, page.id));
      expect(row).toMatchObject({
        ...stored,
        statusCode: 500,
        responseTimeMs: expect.any(Number),
        contentType: "text/html; charset=utf-8",
      });
      const [event] = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, page.id));
      expect(event).toMatchObject({
        wordCount: null,
        responseTimeMs: expect.any(Number),
      });
    });

    it("clears the title of a 200 page that has none", async () => {
      const { row } = await run(
        "https://example.com/untitled",
        {
          "https://example.com/untitled": () =>
            htmlResponse("<html><head></head></html>"),
        },
        { title: "Preise" },
      );

      expect(row.title).toBeNull();
      expect(row.signalsCheckedAt).toEqual(FIXED_NOW);
    });

    it("stores X-Robots-Tag on the page and on the event", async () => {
      const { row, event } = await run("https://example.com/hidden", {
        "https://example.com/hidden": () =>
          new Response("<html></html>", {
            headers: {
              "content-type": "text/html",
              "x-robots-tag": "noindex",
            },
          }),
      });

      expect(row.xRobotsTag).toBe("noindex");
      expect(event.xRobotsTag).toBe("noindex");
    });
  });

  // -------------------------------------------------------------------
  // Job state: throw vs UnrecoverableError, and the effectiveProjectId gap
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    // RE-RECORDED (spec 3.1). The old title said it out loud -- "including a
    // page that will never exist" -- and pinned it as the contract. A deleted
    // page does not come back, so those three retries could only fail
    // identically. `missingRow` (server/workers/lib/job-failures.ts) now
    // dead-letters it; the message is unchanged and `UnrecoverableError
    // extends Error`, so only the retry behaviour moved.
    it("page not found: throws UnrecoverableError so BullMQ dead-letters instead of retrying a page that will never exist", async () => {
      const nonExistentPageId = 987_654_321;
      await expect(
        processPageStatusCheck({
          data: { pageId: nonExistentPageId, projectId },
        }),
      ).rejects.toThrow(`Page ${nonExistentPageId} not found`);

      try {
        await processPageStatusCheck({
          data: { pageId: nonExistentPageId, projectId },
        });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(UnrecoverableError);
      }
    });

    it("page not found WITH a projectId on the job: writes NO page_state_events row — the insert fails on the page_id FK and the error is silently swallowed", async () => {
      // Why nothing is written: the processor's catch block tries to insert
      // a page_state_events row with the non-existent pageId, but the foreign key
      // page_state_events_page_id_pages_id_fk rejects it. The inner catch block
      // (on the insert itself) only console.error()s the FK violation and does
      // NOT rethrow, so the error is silently lost. Result: zero rows written.
      const nonExistentPageId = 987_654_322;
      await expect(
        processPageStatusCheck({
          data: { pageId: nonExistentPageId, projectId },
        }),
      ).rejects.toThrow();

      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, nonExistentPageId));
      expect(rows).toHaveLength(0);
    });

    it("(pinned as-is) page not found WITHOUT a projectId on the job: writes ZERO page_state_events rows — the error is silently unrecorded", async () => {
      // Both this test and the one above assert zero rows, but they take different
      // code paths through effectiveProjectId (one seeded from job.data, one undefined).
      // Keeping both verifies that neither path writes a row on page-not-found FK violation.
      const nonExistentPageId = 987_654_323;
      await expect(
        processPageStatusCheck({ data: { pageId: nonExistentPageId } }),
      ).rejects.toThrow(`Page ${nonExistentPageId} not found`);

      const rows = await db
        .select()
        .from(pageStateEvents)
        .where(eq(pageStateEvents.pageId, nonExistentPageId));
      expect(rows).toHaveLength(0);
    });
  });
});

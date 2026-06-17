# Static-First Page Status Checks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure page status checks always capture real website HTTP status, redirects, robots.txt, and static HTML signals without depending on Browserless.

**Architecture:** `processPageStatusCheck` will run the direct crawl first for every page. Browserless remains an optional enhancement for `dynamic` and `auto` pages, but Browserless errors must not overwrite a successful direct crawl with synthetic website status.

**Tech Stack:** Nuxt/Nitro server code, BullMQ worker processor, Drizzle ORM, Vitest.

---

## File Structure

- Modify: `server/workers/processors/page-status-check.ts`
  - Keep URL validation, direct fetch redirect tracking, HTML signal parsing, and robots.txt parsing in this processor.
  - Change orchestration so the direct fetch path runs first for all rendering modes.
  - Run Browserless only after direct fetch for `dynamic` pages, and keep direct fetch values if Browserless fails.
- Modify: `server/workers/processors/page-status-check.test.ts`
  - Replace the current Browserless-failure expectation that stores synthetic `502`.
  - Add a focused dynamic-page test proving direct HTTP status, canonical, meta robots, title, and robots.txt are stored even when Browserless fails.

## Task 1: Lock In Static-First Behavior With Tests

**Files:**
- Modify: `server/workers/processors/page-status-check.test.ts`

- [ ] **Step 1: Replace the Browserless failure test with a static-first failing test**

Update the `beforeEach` fetch mock and the first `processPageStatusCheck` test so the mocked page is `dynamic`, Browserless fails, but direct site fetch and robots.txt succeed.

Use this exact replacement for the current `beforeEach` fetch stub and the current test named `stores a valid HTTP status when Browserless fails without a response`:

```ts
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();

        if (url === "https://50mm-freunde.de/robots.txt") {
          return new Response(
            `
              User-agent: *
              Disallow: /admin/
              Allow: /
            `,
            {
              status: 200,
              headers: { "content-type": "text/plain" },
            },
          );
        }

        if (
          url ===
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/"
        ) {
          return new Response(
            `
              <html>
                <head>
                  <title>Spontane Sommerhochzeit</title>
                  <link rel="canonical" href="/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/" />
                  <meta name="robots" content="index, follow" />
                </head>
                <body>Wedding story</body>
              </html>
            `,
            {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            },
          );
        }

        throw new Error("Browserless connection failed");
      }),
    );
  });

  it("stores direct crawl signals for a dynamic page when Browserless fails", async () => {
    await expect(
      processPageStatusCheck({ data: { pageId: 191 } }),
    ).resolves.toEqual({ success: true });

    expect(mocks.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        canonicalUrl:
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
        metaRobots: "index, follow",
        title: "Spontane Sommerhochzeit",
        robotsBlocked: false,
      }),
    );
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 200,
        finalUrl:
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
        canonicalUrl:
          "https://50mm-freunde.de/story/spontane-sommerhochzeit-in-der-alten-remise-tiefurt/",
        metaRobots: "index, follow",
        robotsBlocked: false,
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      50,
      expect.objectContaining({
        type: "page-status-check-complete",
        metadata: expect.objectContaining({
          status_code: 200,
          rendering_mode: "dynamic",
        }),
      }),
    );
  });
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```bash
pnpm vitest run server/workers/processors/page-status-check.test.ts --reporter=dot
```

Expected before implementation: the new test fails because the worker still calls Browserless first and stores `502` from the Browserless failure instead of direct crawl `200`.

## Task 2: Make The Worker Static-First

**Files:**
- Modify: `server/workers/processors/page-status-check.ts`

- [ ] **Step 1: Replace the rendering-mode branch in `processPageStatusCheck`**

In `processPageStatusCheck`, replace the current `if (renderingMode === "dynamic") { ... } else { ... }` block with this static-first orchestration:

```ts
    console.log(
      `[pageStatusCheck] Using static fetch for website signals: ${page.url}`,
    );
    const directResult = await fetchUrlWithRedirectTracking(page.url);
    statusCode = directResult.statusCode;
    finalUrl = directResult.finalUrl;
    canonicalUrl = directResult.canonicalUrl;
    metaRobots = directResult.metaRobots;
    title = directResult.title;
    robotsBlocked = directResult.robotsBlocked;

    if (renderingMode === "dynamic") {
      console.log(
        `[pageStatusCheck] Running Browserless enhancement for CSR page: ${page.url}`,
      );

      if (!isBrowserlessConfigured()) {
        console.warn(
          `[pageStatusCheck] Browserless not configured, keeping static fetch result`,
        );
      } else {
        try {
          const browserlessResult = await fetchUrlWithBrowserless(page.url);

          if (
            browserlessResult.statusCode >= 200 &&
            browserlessResult.statusCode <= 599
          ) {
            statusCode = browserlessResult.statusCode;
          }

          finalUrl = browserlessResult.finalUrl || finalUrl;
          canonicalUrl = browserlessResult.canonicalUrl ?? canonicalUrl;
          metaRobots = browserlessResult.metaRobots ?? metaRobots;
          title = browserlessResult.title ?? title;
          robotsBlocked = browserlessResult.robotsBlocked ?? robotsBlocked;
        } catch {
          console.error(
            `[pageStatusCheck] Browserless failed, keeping static fetch result`,
          );
        }
      }
    }
```

This keeps direct crawl values available for every page and makes Browserless additive. The `catch` remains useful if `fetchUrlWithBrowserless` later changes to throw on infrastructure failure.

- [ ] **Step 2: Prevent synthetic Browserless failure statuses from overriding successful direct crawl results**

Because `fetchUrlWithBrowserless` currently catches failures and returns `UNKNOWN_FETCH_ERROR_STATUS`, adjust the Browserless merge condition so the synthetic failure does not replace a successful direct crawl.

Use this exact status merge inside the Browserless success path:

```ts
          const browserlessStatusLooksSuccessful =
            browserlessResult.statusCode >= 200 &&
            browserlessResult.statusCode < 500;
          const directCrawlSucceeded =
            directResult.statusCode >= 200 && directResult.statusCode < 500;

          if (browserlessStatusLooksSuccessful || !directCrawlSucceeded) {
            statusCode = browserlessResult.statusCode;
          }
```

After this change, remove the broader condition from Step 1:

```ts
          if (
            browserlessResult.statusCode >= 200 &&
            browserlessResult.statusCode <= 599
          ) {
            statusCode = browserlessResult.statusCode;
          }
```

The final Browserless merge block should be:

```ts
          const browserlessResult = await fetchUrlWithBrowserless(page.url);
          const browserlessStatusLooksSuccessful =
            browserlessResult.statusCode >= 200 &&
            browserlessResult.statusCode < 500;
          const directCrawlSucceeded =
            directResult.statusCode >= 200 && directResult.statusCode < 500;

          if (browserlessStatusLooksSuccessful || !directCrawlSucceeded) {
            statusCode = browserlessResult.statusCode;
          }

          finalUrl = browserlessResult.finalUrl || finalUrl;
          canonicalUrl = browserlessResult.canonicalUrl ?? canonicalUrl;
          metaRobots = browserlessResult.metaRobots ?? metaRobots;
          title = browserlessResult.title ?? title;
          robotsBlocked = browserlessResult.robotsBlocked ?? robotsBlocked;
```

- [ ] **Step 3: Run the focused test and verify it passes**

Run:

```bash
pnpm vitest run server/workers/processors/page-status-check.test.ts --reporter=dot
```

Expected after implementation: all non-skipped tests in this file pass.

## Task 3: Verify Related Parsers And Sitemap Helpers Still Pass

**Files:**
- Test only:
  - `server/workers/processors/page-status-check.test.ts`
  - `server/utils/__tests__/sitemap-detection.test.ts`
  - `server/utils/__tests__/sitemap-display-rows.test.ts`

- [ ] **Step 1: Run targeted verification**

Run:

```bash
pnpm vitest run server/workers/processors/page-status-check.test.ts server/utils/__tests__/sitemap-detection.test.ts server/utils/__tests__/sitemap-display-rows.test.ts --reporter=dot
```

Expected: all targeted tests pass, with only the pre-existing skipped tests reported as skipped.

- [ ] **Step 2: Inspect final diff**

Run:

```bash
git diff -- server/workers/processors/page-status-check.ts server/workers/processors/page-status-check.test.ts
```

Expected:

- The worker runs `fetchUrlWithRedirectTracking(page.url)` before Browserless for every page.
- Browserless failure no longer writes fake website status when direct crawl succeeded.
- The test proves direct crawl status, canonical, meta robots, title, and robots.txt survive Browserless failure.

- [ ] **Step 3: Commit the implementation**

Stage only the worker and worker test files:

```bash
git add server/workers/processors/page-status-check.ts server/workers/processors/page-status-check.test.ts
git commit -m "Fix page status checks to crawl static signals first"
```

Do not stage unrelated local modifications in `AGENTS.md`, chart files, generated `.superpowers` scratch files, or any other file outside this plan.

# CWV & Browserless design — rankheld-aio v2

Date: 2026-05-28  
Status: Accepted

## 1. Browserless deployment

Docker-compose service:

```yaml
browserless:
  image: ghcr.io/browserless/chromium:latest
  environment:
    MAX_CONCURRENT_SESSIONS: 2
    TOKEN: ${BROWSERLESS_TOKEN}
    TIMEOUT: 60000
```

Workers reach Browserless via puppeteer-core WebSocket for general fetches, and `http://browserless:3000/performance` for Lighthouse runs.

Concurrency: `MAX_CONCURRENT_SESSIONS=2` is the Browserless cap; workers limit via `p-limit(2)`.

## 2. Page discovery pipeline

**From GSC** — post-sync hook on `gsc:incremental` completion:

```sql
SELECT DISTINCT page_url FROM gsc_daily_page WHERE project_gsc_property_id IN (...)
  AND date > now() - INTERVAL '7 days'
UNION SELECT DISTINCT page_url FROM gsc_daily_query_page WHERE ...
```

For each URL not in `pages` for this project: enqueue `page:status-check`.

**From sitemap** — daily cron 06:00 UTC, `page:discovery` job:

- Fetch every `sitemaps.url` (via undici, likely static)
- Parse with `fast-xml-parser`; recurse into sitemap-index if found
- Update `sitemap_fetch_events` with result
- Compute URL set diff → emit `sitemap_url_membership_events` for added/removed
- For each new URL: enqueue `page:status-check`

Deduplication: `pages` unique constraint on `(projectId, url)`. `source` column tracks 'gsc'/'sitemap'/'both'.

## 3. Page status + redirect resolution (adaptive, per ADR-007)

Worker `page:status-check` per URL:

1. **Resolve rendering mode**:
   - If `pages.renderingMode` non-null → use it
   - Else if `projects.renderingMode = 'static'` → raw fetch via `undici`
   - Else if `projects.renderingMode = 'dynamic'` → Browserless
   - Else (`'auto'`) → Browserless (safe fallback)

2. **Raw fetch path** (`undici`):

```ts
async function rawFetchWithChain(url: string) {
  const chain = [];
  let current = url;
  for (let hop = 0; hop < 10; hop++) {
    const res = await undici.request(current, {
      method: "GET",
      maxRedirections: 0,
    });
    chain.push({ url: current, status: res.statusCode });
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      current = new URL(res.headers.location, current).toString();
      continue;
    }
    return {
      finalUrl: current,
      statusCode: res.statusCode,
      redirectChain: chain.slice(0, -1).map((h) => h.url),
      body: await res.body.text(),
    };
  }
  throw new Error("redirect-loop");
}
```

3. **Browserless path**: puppeteer-core, capture `request.redirectChain()`, `response.status()`.

4. **Dual-write** (single transaction):

```ts
await db.transaction(async (tx) => {
  await tx.insert(pageStateEvents).values({
    projectId,
    pageId,
    capturedAt,
    statusCode,
    redirectChain,
    finalUrl,
  });
  await tx
    .update(pages)
    .set({
      statusCode,
      redirectChain,
      lastCheckedAt: capturedAt,
      url: finalUrl,
    })
    .where(eq(pages.id, pageId));
});
```

5. **Suspicion check (P3+)**: if raw fetch returned 200 with <1KB body OR no `<title>` tag: upgrade `pages.renderingMode = 'dynamic'`.

6. **On 2xx + newly discovered**: enqueue `cwv:on-discovery`.

## 4. Rendering detection (per ADR-007)

Worker `project:rendering-detect`:

- Triggered: on project create, on `rootUrl` change, weekly cron (Sundays 05:00 UTC)
- Sample 3–5 URLs
- Fetch with both `undici` and Browserless `/content`
- Score signals: body text length ratio, `<title>` presence, `<meta description>`, final URL match
- Aggregate: ≥3/5 static → `'static'`; ≥3/5 dynamic → `'dynamic'`; else leave `'auto'`
- Update `projects.renderingDetectedAt = now()`
- Emit `rendering-detect:completed` event

## 5. Lighthouse run pipeline

**Always uses Browserless** regardless of rendering mode.

Two queues:

- `cwv:on-discovery` — high priority, newly discovered 2xx pages
- `cwv:scheduled` — low priority, monthly cron 04:00 UTC

Job logic:

```ts
const result = await fetch("http://browserless:3000/performance?token=...", {
  method: "POST",
  body: JSON.stringify({
    url,
    options: {
      onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
      formFactor: project.cwvDeviceProfile === "desktop" ? "desktop" : "mobile",
    },
  }),
});
const lighthouse = await result.json();
```

If `cwvDeviceProfile = 'both'`: two runs (mobile + desktop), two `cwv_runs` rows.

Extract: `audits['largest-contentful-paint'].numericValue` → `lcp`, similarly for `inp`, `cls`, `fcp`, and category scores.

Insert `cwv_runs` row. Update `pages.lastCwvRunAt`.

Full Lighthouse JSON archival: opt-in per project. When enabled, write JSON to unstorage at `cwv/{projectCuid}/{pageCuid}/{capturedAtISO}.json`.

## 6. Scheduling

Cron: `0 4 * * *` (04:00 UTC daily). Each day, select pages where `last_cwv_run_at < now() - INTERVAL '30 days' AND status_code BETWEEN 200 AND 299` LIMIT (pages / 30) to spread monthly load evenly. Enqueue with jittered `delay` (up to 1h) to avoid stampeding.

## 7. Failure handling

- BullMQ 3 attempts with exponential backoff
- Final failure: write `cwv_runs` row with metrics NULL and `errorMessage` populated — audit trail

## 8. Scaling notes

Single Browserless (MAX_CONCURRENT_SESSIONS=2) handles ~2–3 Lighthouse runs/min sustained. For 100 projects × 1000 pages × 1 device = 100K monthly runs ÷ 30 days = 3.3K runs/day → fits within 24h window comfortably.

Adaptive rendering saves ~65% of total status-check compute on average (70% of sites static).

## 9. Tests

Unit (Vitest):

- Lighthouse JSON → cwv_runs extraction
- Redirect-chain accumulation (max 10 hops)
- Rendering-mode dispatch logic
- Detector signal scoring

Integration:

- Real Browserless container + static HTML test site + CSR test site
- Verify detector classifies each correctly
- Verify dual-write atomicity
- Verify cwv_runs row created with all expected fields

## 10. Open questions

None.

## Related

- [ADR-006](../../architecture/decisions/ADR-006-event-tables-for-time-travel.md)
- [ADR-007](../../architecture/decisions/ADR-007-adaptive-rendering-detection.md)
- [Data model spec](./2026-05-28-data-model-design.md)
- [Realtime events spec](./2026-05-28-realtime-events-design.md)

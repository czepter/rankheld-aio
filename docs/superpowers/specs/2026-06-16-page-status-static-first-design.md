# Static-first page status checks

Date: 2026-06-16
Status: Proposed

## Problem

The page detail sidebar can show empty or misleading indexability signals:

- `HTTP 0` or a synthetic `502` can appear when Browserless fails, even though
  that is not the website's HTTP status.
- `robots.txt`, redirect chain, canonical URL, meta robots, and title can remain
  empty for pages using the dynamic Browserless path.
- Browserless is not required for HTTP status, redirects, or robots.txt, so its
  availability should not decide whether those checks work.

The current worker also makes fallback harder than it looks: the Browserless
helper catches its own failures and returns a synthetic result, so the outer
static fallback does not run.

## Goal

Make the page status check static-first:

1. Always perform a direct HTTP crawl first.
2. Always capture real website status, redirect chain, final URL, and robots.txt
   from that direct crawl.
3. Extract canonical URL, meta robots, and title from static HTML when available.
4. Use Browserless only as an optional rendering enhancement.
5. Never store Browserless infrastructure failure as the website HTTP status.

## Non-goals

- Do not remove Browserless support.
- Do not start a backfill job in this change.
- Do not redesign the index-status UI beyond preventing misleading status data.
- Do not implement sitemap event persistence in the same change. Sitemap
  discovery history appears to have a separate gap: the API reads sitemap event
  tables, but the discovery worker does not currently write those event tables.

## Data flow

### 1. Direct crawl

`processPageStatusCheck` starts every page check with the existing direct fetch
path. That path is responsible for:

- URL validation before each request.
- Manual redirect following.
- Final website HTTP status.
- Final URL.
- Redirect chain.
- HTML-derived canonical URL, meta robots, and title when the final response is
  HTML.
- `robots.txt` evaluation for the final URL.

If the direct crawl cannot reach the site, it may store a crawler failure status
such as timeout or fetch error, but this must represent the direct crawl result,
not Browserless.

### 2. Browserless enhancement

Browserless runs only when the resolved rendering mode is `dynamic` or `auto`.
It can refine dynamic-page signals later, but it must not replace a successful
direct crawl's website status with an infrastructure failure.

For this pass, Browserless may continue to return only status/final URL data
from `/performance`. If Browserless fails, the worker logs or records that as a
rendering check failure while keeping the direct crawl result.

### 3. Stored state

The `pages` current-state row stores the best website-facing signals:

- `statusCode`
- `canonicalUrl`
- `metaRobots`
- `title`
- `robotsBlocked`
- `lastStatusCheckAt`

`page_state_events` records the same website-facing status snapshot. Browserless
errors should not be written as fake website statuses.

If explicit rendering-error storage is added, it should use an existing
`errorMessage` field or a later schema change, but only when that can be done
without confusing it with the website status.

## Error handling

- Direct crawl timeout: record timeout as the direct crawl result.
- Direct crawl validation failure: record the validation result.
- Browserless missing or failing: keep direct crawl values and do not mark the
  page as noindex because Browserless failed.
- robots.txt fetch failure: keep `robotsBlocked = null`, because the robots
  result is unknown, not blocked.

## Testing

Add or update focused tests for `server/workers/processors/page-status-check.ts`:

- A dynamic page still performs the direct crawl and stores the real website
  status when Browserless fails.
- A dynamic page records `robotsBlocked`, canonical URL, meta robots, and title
  from direct HTML even when Browserless fails.
- Browserless failure does not store synthetic `502` as the page HTTP status
  after a successful direct crawl.
- Existing parser tests for canonical, meta robots, title, and robots rules stay
  green.

## Acceptance criteria

- `HTTP 0` no longer appears for Browserless failure.
- Browserless failure does not appear as a website `502` when the direct crawl
  succeeded.
- HTTP status, redirect chain, and robots.txt work without Browserless.
- The implementation keeps Browserless available for later dynamic rendering
  improvements.

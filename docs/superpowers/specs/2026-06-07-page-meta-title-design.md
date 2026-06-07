# Page meta titles in the Pages (Seiten) table

## Problem

The Pages performance table renders the page URL in the "Seite" column. The
front-end already supports showing a meta title instead (`pageTitle(url, title)`
falls back to URL when `title` is empty), but no meta title is ever captured or
stored. GSC does not provide page titles, and the crawler extracts only the
canonical URL and meta-robots directive — never the `<title>` element.

## Goal

Capture each page's `<title>` during the existing status-check crawl, store it
on the `pages` row, and serve it through the pages API so the table shows the
meta title with a URL fallback.

## Non-goals

- No backfill. Titles populate incrementally as each page's next status-check
  runs. Un-crawled pages keep showing the URL.
- Dynamic (Browserless) pages: the `/performance` endpoint returns no HTML, so
  titles stay `null` for now. Documented limitation, not solved this pass.
- No front-end changes — the display path already exists.

## Data flow

### 1. Database — migration `0019_pages_meta_title.sql`

Add a nullable column to `pages`:

```sql
ALTER TABLE "pages" ADD COLUMN IF NOT EXISTS "title" text;
```

Hand-written `.sql` + `_journal.json` entry (idx 19) because `db:generate` is
frozen at snapshot 0006. Add `title: text("title")` to the `pages` table
definition in `server/db/schema.postgres.ts`.

### 2. Crawler — `server/workers/processors/page-status-check.ts`

- New exported helper `extractTitle(html): string | null`, mirroring
  `extractCanonicalHref` / `extractMetaRobotsContent`:
  - regex match `<title[^>]*>(.*?)</title>` (case-insensitive, dot-all over the
    captured group for multi-line titles)
  - decode the common named/numeric entities (`&amp; &lt; &gt; &quot; &#39;`)
  - collapse internal whitespace, trim
  - return `null` when empty/missing
  - cap length at 512 chars
- Add `title: string | null` to `HtmlIndexSignals` and populate it in
  `readHtmlIndexSignals` (static path only — HTML is available there).
- Add `title: string | null` to the `RedirectChain` type and every return
  point. Error / no-HTML / max-redirect / SSRF paths return `null`.
- Browserless path returns `title: null`.
- In `processPageStatusCheck`, thread `title` through and include it in the
  `pages` update `.set({ ... })`. Do NOT add it to the `page_state_events`
  insert — that table is status-change history; the title is current-state and
  lives only on `pages`.

### 3. Types — `server/utils/project-pages.ts`

- `ProjectPageIdentity` += `title?: string | null`
- `ProjectPageRow` += `title?: string | null`
- `aggregateProjectPages`: carry `title` from the resolved canonical/matched
  identity into the bucket and emit it on the output row.

### 4. API — `server/api/projects/[cuid]/pages.get.ts`

The `pageIdentities` mapping already reads the full `pages` row; add
`title: page.title`. Title then flows through `aggregateProjectPages`
automatically into the response.

### 5. Front-end

No change. `PageRow.title` already exists in `useProjectData.ts`,
`pageTitle(url, title)` renders it with a URL fallback, and the search filter
already matches against title. It simply starts receiving real data.

## Tests

- `extractTitle` unit tests in `page-status-check.test.ts`: normal title,
  missing `<title>`, HTML entities, attributes on the tag
  (`<title data-x="y">`), multi-line content, whitespace collapsing, length
  cap, empty title.

## Tradeoffs

- **Incremental population** — titles appear only after a page's next
  status-check; acceptable, avoids a backfill crawl of every known URL.
- **No dynamic-page titles** — Browserless `/performance` gives no HTML; a
  future pass could switch to an HTML-returning endpoint.

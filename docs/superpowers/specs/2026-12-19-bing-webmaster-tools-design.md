# Bing Webmaster Tools in Rankheld: design (merged into Search Performance)

Date: 2026-12-19. Branch: `feat/bing-webmaster-tools`. Status: spec, not yet built.

## 1. Goal, scope, non-goals

### Goal

A project owner connects a Bing Webmaster account once (OAuth, per user, like the Google connection), picks one Bing site per project, and sees Bing data inside the existing sidebar group, which is renamed from "Search Console" to "Search Performance". The group combines Google and Bing in one area:

1. Search performance from Bing: clicks, impressions and average position, per query and per page, plus a daily traffic series. Synced on a schedule and historized. It appears in Übersicht, Suchanfragen, Seiten and Keyword-Gruppen next to the Google figures, switchable between Google, Bing and both.
2. Crawl and index: daily crawl stats and the current crawl issue list (with history).
3. URL submission to Bing through the Webmaster API, with the daily quota shown, next to the existing IndexNow feature.
4. Bing link counts and backlinks (own pages by inbound link count, links to a page on demand).

Items 2 to 4 have no Google counterpart in the sidebar group; their placement is decided by the design variants (section 5.2).

### Decisions already taken (not reopened here)

- Connection: OAuth with Bing, per user. Then one Bing site per project.
- Placement: no separate "Bing" area. The sidebar group "Search Console" becomes "Search Performance" (English name in both locales, chosen because "SERP Tracking" sits right next to it) and combines Google Search Console data and Bing Webmaster Tools data. The project settings sub-page "Search Console" likewise becomes "Search Performance" with a Google and a Bing connection. Internal keys stay neutral (`searchConsole`, `bing`).
- UI copy in German via `i18n/locales/de.ts` (and `en.ts` in parallel). No third-party product names in user copy except Bing and Microsoft.
- The visual layout of each page, the form of the source switch and where the Bing-only pages sit are chosen by the user from design variants first. This spec describes content, data and behaviour only.

### Non-goals

- No SOAP or POX endpoints (retired 2026-08-31). JSON only.
- No API-key connection mode (OAuth only). The key mode is a possible later fallback, see section 8.
- No country or device split (Bing does not offer one in these endpoints).
- No keyword research (`GetKeyword`, `GetRelatedKeywords`, `GetKeywordStats`), site adding or verifying (`AddSite`, `VerifySite`), feeds, content submission, blocked URLs, fetch-as-Bing.
- Merging Bing into the Search Console views (Übersicht, Suchanfragen, Seiten, Keyword-Gruppen) is in scope, see section 5.3. Still out: Bing in brand-split analysis beyond what 5.3 states, recommendations, opportunities and Maßnahmen. Those stay Google-only.
- No change to the existing Google read endpoints and services. Merging happens in the app (a pure util), and the Bing read endpoints return shapes aligned to the Google ones (section 4.3).
- Positions from Google and Bing are never averaged, compared or plotted as one number.
- No writes into `backlink_snapshots` or `domain_metrics` (paid-provider semantics, ledger FK). Bing link data gets its own tables.
- No new columns on `pages`. Therefore the `page-signal-history` parity test is not touched. Per-page Bing data lives in its own tables, keyed by `page_id`.
- No automatic submission of URLs to Bing in v1 (manual and MCP only). IndexNow auto-submit stays as is.
- No paid provider calls. Bing is free, so no spend guard and no ledger.

## 2. Bing API facts the implementation depends on

Primary sources: Microsoft Learn `bingwebmaster/oauth2`, `api-protocols`, `getting-started`, and the .NET `IWebmasterApi` method pages. Items marked **UNVERIFIED** were not confirmed from a primary source. The code must be defensive about each, as stated.

### 2.1 Retirement

SOAP and POX are retired on 2026-08-31. Only `/json/` is used.
**UNVERIFIED**: whether the JSON shapes changed after the retirement (the Learn samples are from 2023). Defence: all response parsing goes through zod schemas with `.passthrough()` and tolerant field aliases. A schema mismatch raises `BingClientError("SCHEMA")`, which is logged with the method name only (no body) and counted as a transient failure for the dataset, never as an auth error. Section 6 has a contract test fed with recorded fixture shapes.

### 2.2 OAuth 2.0 (Bing's own OAuth, not Microsoft Entra)

- Registration happens inside Bing Webmaster Tools (Settings, API Access, OAuth Client), not in Azure. The operator creates one client and sets `BING_CLIENT_ID` and `BING_CLIENT_SECRET`. The redirect URI to register is `${BETTER_AUTH_URL}/api/bing/oauth-callback`, matched exactly (case and trailing slash).
- Authorize: `GET https://www.bing.com/webmasters/OAuth/authorize` with `client_id`, `response_type=code`, `redirect_uri`, `scope`, `state`. The code is valid 5 minutes.
- **UNVERIFIED**: the docs do not mention `state`. Defence: we always send it. Callback handling treats a missing `state` as an error (400) and never as a fallback. If a live test shows Bing drops `state`, the fallback is a short-lived signed cookie carrying the same signed state; this is an open question (section 8), not built now.
- Scopes: `webmaster.read` (read) and `webmaster.manage` (read and write). We request `webmaster.manage` because URL submission writes. **UNVERIFIED**: that submission needs `manage` and that `read` is rejected for it. Defence: store the granted scopes from the token response if present, else the requested ones, and let the status endpoint report `canSubmit` from the first real result: a `NotAuthorized` (14) answer on submission maps to a 403 with the German message "Bing-Konto hat keine Schreibrechte, bitte neu verbinden" and does not mark the connection as reauth-required.
- **UNVERIFIED**: scope name case. Send lowercase as in the example (`webmaster.manage`).
- Token exchange: `POST https://www.bing.com/webmasters/oauth/token`, `application/x-www-form-urlencoded`, `client_id`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri`. Response `{access_token, token_type:"bearer", expires_in:3599, refresh_token}`.
- Refresh: same URL, `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret`. Response `{access_token, expires_in:3599, token_type}`. The docs show no new refresh token. The docs text says `grant_type` must be `authorization_code` for refresh, which contradicts the sample. This is a doc typo, use `refresh_token`.
- Token lifetimes: access token about 1 hour. Refresh token valid until the user revokes access.
- **UNVERIFIED**: refresh-token rotation, PKCE, multiple redirect URIs, `localhost` redirects. Defences:
  - On every refresh, if the response contains a `refresh_token`, persist it (re-encrypted) together with the new access token and expiry. If it does not, keep the stored one.
  - Persist the refreshed access token and `expires_at` (unlike the Google path, which never writes them back), so the next job reuses it while it is valid (refresh when less than 120 s remain).
  - Serialize refresh per connection with a Redis lock `bing-refresh-lock:<connectionId>` (`SET NX EX 30`), because a rotated token used twice would burn the connection. A caller that does not get the lock waits up to 5 s polling the row for a fresher `expires_at`, then fails with `BingClientError("RATE_LIMIT")` (retryable).
  - `invalid_grant` or HTTP 400/401 from the token endpoint maps to `AUTH_ERROR`.
- No documented token revocation endpoint. Disconnect only deletes our rows (same as GSC). The UI tells the user they can remove access in Bing Webmaster Tools.

### 2.3 Base URL and auth for API calls

- OAuth calls: `https://www.bing.com/webmaster/api.svc/json/<Method>` with header `Authorization: Bearer <access_token>`.
- **UNVERIFIED**: that `ssl.bing.com` also accepts Bearer. We use only `www.bing.com`. The base URL is one constant `BING_API_BASE` in `server/services/bing/transport.ts`.
- Read methods are GET with query parameters. Write methods are POST with a JSON body.
- Responses are WCF style: `{"d": <payload>, ...}` with `__type` fields on objects. The decoder unwraps `d` and ignores `__type`.
- Dates: `"/Date(1316156400000-0700)/"`. Parser `parseBingDate(value: string): { instantMs: number; offsetMinutes: number }`. The calendar day of a row is the **local** day: `new Date(instantMs + offsetMinutes*60000)` read with UTC getters. If the string has no offset, offset 0. If the pattern does not match, the row is skipped and counted in `skippedRows` of the run.
- **UNVERIFIED**: quoting of string query parameters. The samples show JSON-quoted values (`query=%22query1%22`, `page=%22http...%22`, `link=%22...%22`), while `siteUrl` is plain. The transport encodes `siteUrl` plain and `query`, `page`, `link`, `url` as JSON strings (quoted) by default, behind a single function `encodeParam(name, value)`. A one-line switch in that function and a fixture-level contract test cover the alternative.
- Site URL: always the verbatim `Url` string returned by `GetUserSites`, stored in `project_bing_sites.site_url`. Never normalized.
- Errors: HTTP 400 with body `{"ErrorCode": <int>, "Message": "<ApiErrorCode name>"}`. Mapping in `classifyBingError`:

| ApiErrorCode | Class |
|---|---|
| 3 InvalidApiKey, 6 UserBlocked | `AUTH_ERROR` (reauth flow). HTTP 401 also maps here. |
| 14 NotAuthorized | `PERMISSION_ERROR` (no reauth flag; per-site or per-scope) |
| 4 ThrottleUser, 5 ThrottleHost | `RATE_LIMIT` (retryable, backoff) |
| 11 NotFound, 10 UserNotFound | `SITE_NOT_FOUND` (site removed or unverified; permanent for this run) |
| 7 InvalidUrl, 8 InvalidParameter | `BAD_REQUEST` (permanent, no retry) |
| 16 Deprecated | `DEPRECATED` (permanent, logged as error, alerts via captureError) |
| 1 InternalError, 2 UnknownError, 15 UnexpectedState, network, timeout, 5xx | `TRANSIENT` |

- **UNVERIFIED**: how an expired or invalid OAuth token shows (likely 400 with code 3, or 401). Both map to `AUTH_ERROR`; the code first tries one refresh on an auth error from an API call (expired mid-run), and only a failure after a fresh token counts as reauth required.
- Rate limits: `ThrottleUser` and `ThrottleHost` exist, numeric limits and `Retry-After` are **UNVERIFIED**. Defence: a Redis limiter per connection through `getRateLimiter()` (key `bing:rl:<connectionId>`, default 60 requests per minute, constant `BING_RATE_PER_MINUTE`), exponential backoff on `RATE_LIMIT` in the job, `Retry-After` honoured if present.
- All calls go through `safeFetch` (`#server/infra/outbound/safe-fetch`), `maxRedirects: 0`, `timeoutMs: 30_000`, `maxBytes: 10 MiB`. Token in header only. Error objects carry method name and class, never bodies.

### 2.4 Methods used

| Method | Verb, params | Returns | Granularity and notes |
|---|---|---|---|
| `GetUserSites` | GET | `[{Url, IsVerified, AuthenticationCode, DnsVerificationCode}]` | Site picker and live access check. |
| `GetRankAndTrafficStats` | GET `siteUrl` | `[{Date, Clicks, Impressions}]` | Daily, all verticals since 2023-03-24. History depth **UNVERIFIED**. |
| `GetQueryStats` | GET `siteUrl` | `[{Query, Date, Clicks, Impressions, AvgClickPosition, AvgImpressionPosition}]` | Weekly buckets, no date or limit params, returns everything Bing has. Updated weekly. Top rows only (secondary sources say 100 per week). |
| `GetPageStats` | GET `siteUrl` | same shape, `Query` holds the page URL | Weekly. |
| `GetCrawlStats` | GET `siteUrl` | `[{Date, CrawledPages, CrawlErrors, InIndex, InLinks, Code2xx, Code301, Code302, Code4xx, Code5xx, AllOtherCodes, BlockedByRobotsTxt, ContainsMalware}]` | Daily, last 6 months. |
| `GetCrawlIssues` | GET `siteUrl` | `[{Url, HttpCode, Issues (flags int), InLinks}]` | Current snapshot. **UNVERIFIED** flag bit meanings (enum page 404). Store the raw int and map known bits behind a table that defaults to "unbekannt". |
| `GetLinkCounts` | GET `siteUrl`, `page` (int, from 0) | `{Links:[{Url, Count}], TotalPages}` | Own URLs by inbound link count. Loop until `page >= TotalPages`, hard cap `BING_LINKCOUNT_MAX_PAGES = 50`. |
| `GetUrlLinks` | GET `siteUrl`, `link`, `page` | `{Details:[{Url, AnchorText}], TotalPages}` | Live per URL, on demand, not stored in v1. |
| `GetUrlSubmissionQuota` | GET `siteUrl` | `{DailyQuota, MonthlyQuota}` | Semantics (remaining vs limit) **UNVERIFIED**. Shown as "heute noch verfügbar", clamped at >= 0, and reconciled with our own log (section 3). |
| `SubmitUrlBatch` | POST `{siteUrl, urlList[]}` | `{"d": null}` | Max 500 URLs per call and not above the quota. Method name casing in samples is inconsistent (`SubmitUrlbatch`), the transport uses `SubmitUrlBatch` and falls back once to `SubmitUrlbatch` on `NotFound` HTTP 404. |

Position values are documented as integers (`AvgClickPosition`, `AvgImpressionPosition`). The claim "avg times 10" is not supported by any source. Positions are stored as `real` untouched. `AvgClickPosition` is 0 on rows with zero clicks, so aggregations must average over rows with `clicks > 0` only (click position) and weight by impressions (impression position).

### 2.5 Data semantics that shape the model

- Query and page stats are **weekly** and each `GetQueryStats` call returns all weeks Bing holds. Hence one fetch is both the "backfill" and the "incremental" sync: upsert everything returned, keyed on (site, week_start, query). There is no date window to compute.
- `date` of a weekly row is the week's anchor day (secondary sources: a Saturday ending Friday PT). We store it as `week_start`-named column `period_date` (the date Bing sends) and never reinterpret it. Charts plot weekly points at that date and label them as weekly in the UI.
- Daily series exist only from `GetRankAndTrafficStats` and `GetCrawlStats`.
- Fixed historical gap around March 2023 and the 2023-03-24 vertical change: documented in the UI as a note on the chart range only if data predates 2023-04-01 (open question 8.7).

## 3. Data model

### 3.1 Conventions

Follow `server/db/schema.postgres.ts` helpers: `idColumns(name)` (id bigserial `{mode:"number"}` plus unique `cuid`), `timestamps`, snake_case. Migration is hand-written (drizzle-kit generate is not usable): `server/db/migrations/postgres/0102_bing_webmaster.sql`, plus journal entry in `meta/_journal.json`: `{"idx":102,"version":"7","when":1789000102000,"tag":"0102_bing_webmaster","breakpoints":true}`. Statements separated by `--> statement-breakpoint`. Non-destructive. Hypertables follow the 0076/0098 recipe: `create_hypertable(... if_not_exists => TRUE)`, `ALTER TABLE ... SET (timescaledb.compress, compress_segmentby = '<site fk>', compress_orderby = '<date> DESC[, dims]')`, `add_compression_policy(... INTERVAL '30 days' ...)`. Use `CREATE TABLE IF NOT EXISTS` and the `DO $$ ... EXCEPTION WHEN duplicate_object` wrapper for FKs as 0098 does, so the migration is re-runnable.

All tables are also declared in `schema.postgres.ts` (section "Bing Webmaster").

### 3.2 Tables

**`bing_connections`** (plain, mirrors `gsc_connections`, cascade on user like `ga_connections`)

| Column | Type |
|---|---|
| `id`, `cuid` | idColumns("bing_connections") |
| `user_id` | text not null, FK `user.id` ON DELETE CASCADE |
| `account_email` | text not null (the app user's session email, as GSC does) |
| `access_token_encrypted` | text not null |
| `refresh_token_encrypted` | text not null |
| `scopes` | text[] not null |
| `expires_at` | timestamp not null (access token expiry, actually maintained, see 2.2) |
| `reauth_required_at` | timestamptz null (first failure wins, cleared on reconnect) |
| `created_at`, `updated_at` | timestamps |

Index: `bing_connections_user_idx (user_id)`.

**`project_bing_sites`** (plain; one site per project)

| Column | Type |
|---|---|
| `id`, `cuid` | idColumns("project_bing_sites") |
| `project_id` | int not null FK `projects.id` ON DELETE CASCADE |
| `bing_connection_id` | int null FK `bing_connections.id` ON DELETE SET NULL |
| `site_url` | text not null (verbatim from `GetUserSites`) |
| `last_sync_at` | timestamptz null |
| `last_sync_status` | text null: `queued` `running` `ok` `partial` `failed` `auth_expired` |
| `last_sync_error` | text null (code only, e.g. `AUTH_ERROR`, never provider text) |
| `can_submit` | boolean null (null unknown, set from scope or first submit result) |
| `url_submission_recheck` | not included (non-goal) |
| `created_at`, `updated_at` | timestamps |

Unique index `project_bing_sites_project_unique (project_id)`. Index `project_bing_sites_connection_idx (bing_connection_id)`.

**`bing_sync_runs`** (plain; one row per dataset per run, gives the per-dataset status in the UI and the sync log)

`id`, `cuid`, `project_bing_site_id` FK cascade, `dataset` text check in (`traffic`,`queries`,`pages`,`crawl`,`issues`,`links`), `trigger` text (`connect`,`schedule`,`manual`), `status` (`running`,`ok`,`failed`,`skipped`), `started_at`, `completed_at`, `rows_written` int, `rows_skipped` int, `error_code` text, `bull_job_id` text, `created_at`. Index `(project_bing_site_id, started_at desc)`. Retention: the service prunes rows older than 90 days at the end of each scheduled run.

**Hypertables (historized, upsert on unique key; `fetched_at` default now)**

| Table | Columns (besides `project_bing_site_id` FK cascade, `fetched_at`) | Unique index | Time dim, chunk |
|---|---|---|---|
| `bing_traffic_daily` | `date` date, `clicks` int, `impressions` int | `(site, date)` | `date`, 30 d |
| `bing_query_weekly` | `period_date` date, `query` text, `clicks` int, `impressions` int, `avg_click_position` real, `avg_impression_position` real | `(site, period_date, query)` | `period_date`, 30 d |
| `bing_page_weekly` | `period_date` date, `page_url` text, `page_id` int null FK `pages.id` ON DELETE SET NULL, same metrics | `(site, period_date, page_url)` | `period_date`, 30 d |
| `bing_crawl_daily` | `date` date, `crawled_pages`, `crawl_errors`, `in_index`, `in_links`, `code_2xx`, `code_301`, `code_302`, `code_4xx`, `code_5xx`, `all_other_codes`, `blocked_by_robots_txt`, `contains_malware` (all int null) | `(site, date)` | `date`, 30 d |
| `bing_crawl_issue_daily` | `captured_on` date, `url` text, `http_code` int, `issues_flags` int, `in_links` int | `(site, captured_on, url)` | `captured_on`, 30 d |
| `bing_link_counts_daily` | `captured_on` date, `page_url` text, `link_count` int, `page_id` int null FK `pages.id` set null | `(site, captured_on, page_url)` | `captured_on`, 30 d |

Chunk interval 30 days (like `serp_own_positions`, 0098) because weekly and low-volume data would make 7-day chunks tiny. Compression segmentby `project_bing_site_id`, orderby `<time col> DESC, <dim>`. Hypertable unique indexes include the partition column as required. Additional indexes: `bing_query_weekly (site, query, period_date)` for query detail, `bing_page_weekly (site, page_id)`.

Caps per sync (constants in `server/services/bing/limits.ts`): crawl issues stored per day at most 5000 rows (excess counted in the run's `rows_skipped`), link counts per day at most `50 pages * pageSize` rows as returned.

Historization rule ("historize all signals"): every Bing signal is stored per fetch day or per Bing period, never as a single mutable "current" row. Issues and link counts are daily snapshots; the "current" view reads the latest `captured_on`. Nothing is added to `pages`, so the page-signal parity test is unaffected. A new unit test (section 6) asserts that every column of the hypertables above has a documented purpose is not needed, but one test asserts that no `bing_*` column was added to `pages`.

**`bing_url_submissions`** (plain; log, one row per `SubmitUrlBatch` request)

`id`, `cuid`, `project_id` FK cascade, `project_bing_site_id` int null FK set null, `source` text check in (`ui`,`mcp`), `url_count` int, `skipped_count` int, `skipped` jsonb (max 200 entries `{url, reason}`), `quota_before` int null, `quota_after` int null, `result` text check in (`sent`,`quota_exceeded`,`rejected`,`error`), `error_code` text null, `requested_by` text null (no FK, like `indexnow_submissions`), `created_at`. Index `(project_id, created_at desc)`. Retention 365 days (pruned by the Bing sync run, same constant style as `INDEXNOW_LOG_RETENTION_DAYS`).

**Daily quota model.** Source of truth is Bing: `GetUrlSubmissionQuota` is read live before every submission and when the Einreichung page opens (cached in Redis 60 s, key `bing:quota:<siteId>`). Our log adds a second guard that survives a wrong or odd quota reading: `submittedToday = SUM(url_count) WHERE result='sent' AND created_at >= start of UTC day`. The preview shows `min(bingRemaining, ...)`. If Bing reports `DailyQuota` as a remaining count the displayed remaining is that value; if it behaves as a limit (**UNVERIFIED**), `remaining = limit - submittedToday`. The service picks the interpretation by a heuristic recorded in one function `interpretDailyQuota(raw, submittedToday)`: if `raw` decreases between two reads on the same UTC day after a successful submit, it is "remaining"; otherwise "limit". Until two reads exist, treat as remaining. This is an open question (8.3); the UI must work with either reading.

### 3.3 Sync events and sync jobs

`sync_jobs.project_gsc_property_id` cannot reference a Bing site, and `sync_events.project_id` is enough (GA does the same). Decision: do not touch `sync_jobs`. Use `bing_sync_runs` for status and `sync_events` for the log:

- New event types `bing-sync-complete` and `bing-sync-failed` in `shared/types/events.ts`, payload `{kind:"scheduled"|"connect"|"manual", datasets:{[dataset]:{status, rows}}}`.
- `server/repositories/sync-event.repo.ts`: add both types to `GSC_SYNC_EVENT_TYPES` so they show in the existing project sync log. This is intended: the combined Search Performance settings page shows one log for Google and Bing, each row labelled with its source (open question 5 in section 8 is therefore closed).
- `server/services/events/project-events.ts`: `createBingSyncCompleteEvent` and `mapProjectEventToLog` branch (German title and detail, e.g. "Bing-Abgleich abgeschlossen").
- `server/services/gsc/sync-event-message.ts` and `shared/types/sync-events.ts`: new codes `bing_sync_done`, `bing_sync_failed`; i18n under `searchConsole.sync.event.bing*` and under `bing.sync.*`.

### 3.4 Runtime config and env

New env vars (both optional in `server/infra/env.ts`, `z.string().min(1).optional()`):

- `BING_CLIENT_ID`
- `BING_CLIENT_SECRET`

Reused, not new: `OAUTH_STATE_SECRET` (signed state) and `GSC_TOKEN_ENC_KEY` (AES-256-GCM key for `encryptToken`/`decryptToken`; the helpers are provider-agnostic, so the name stays, with a comment added in `google-oauth.ts` stating it encrypts every stored provider token).

`isBingOAuthConfigured()` (in `server/utils/bing-oauth.ts`) is true when `BING_CLIENT_ID`, `BING_CLIENT_SECRET`, `OAUTH_STATE_SECRET` and `GSC_TOKEN_ENC_KEY` are set. Services return `ServiceError(503, "bing_not_configured")` when not configured; the UI shows "Bing ist auf diesem Server nicht eingerichtet" in the connection page.

Redirect URI: `${process.env.BETTER_AUTH_URL ?? "http://localhost:9999"}/api/bing/oauth-callback` (same pattern as `gsc-oauth.ts`).

Files to update for the two vars:

- `.env.example`: new "Optional - Bing Webmaster Tools" block after the Google block.
- `server/infra/logger.ts`: add `BING_CLIENT_SECRET` (and `BING_CLIENT_ID` is not secret) to `SECRET_FIELD_NAMES`. Pino throws on duplicates, so check first.
- `server/infra/sentry.ts`: the existing regex already matches `secret`/`token`; no change. Add a redaction unit test.
- `docker-compose.yml`, `docker-compose.prod.yml`, `docker-compose.coolify.yml`: add `BING_CLIENT_ID` and `BING_CLIENT_SECRET` to the app block and to the worker block of each file (six places). Unlike Google they are optional: use `${BING_CLIENT_ID:-}` form, not `:?`, so existing deployments keep booting. Do not add any deployment trigger (project rule: no automatic Coolify deploys).
- `.github/workflows/test.yml`: add `BING_CLIENT_ID: test-bing-client` and `BING_CLIENT_SECRET: test-bing-secret` to both env blocks that already carry the Google vars (about lines 239-249 and 350-358).
- `docs/bing-webmaster-setup.md`: new, modelled on `docs/google-gsc-setup.md`: register OAuth client in Bing Webmaster Tools, redirect URI, env vars, test flow, troubleshooting (redirect mismatch, no sites listed, missing write scope).

OAuth state: widen `OAuthStatePurpose` in `server/utils/google-oauth.ts` to `"gsc" | "analytics" | "bing"`, extend the purpose whitelist in `verifySignedOAuthState`, and extend the `returnTo` whitelist with `settings-bing`. The existing verifiers (`verifyOAuthState` in `gsc-oauth.ts`, `verifyGaOAuthState` in `ga-oauth.ts`) already reject foreign purposes, so Bing states cannot be replayed into the GSC or GA callbacks; add tests for that.

## 4. Server

Layering is respected: adapters (api, workers, utils, emails) call services; services call repositories; repositories use Drizzle only. Services never import `#server/db`, `drizzle-orm`, or tables. HTTP uses `safeFetch` only (lint-enforced). Logging via `componentLogger("bing")`. No new top-level `server/` directory is introduced, so `eslint.config.mjs` needs no new adapter root entry (everything lives under existing `server/api`, `server/services`, `server/repositories`, `server/workers`, `server/utils`, `server/emails`). Verify with `npx eslint .`.

### 4.1 Repositories (`server/repositories/`, one file per table)

- `bing-connection.repo.ts`: `insert`, `findById` (unscoped, used by workers and services after their own owner check), `findByIdForUser(id, userId)`, `findByIdsForUser`, `updateTokens(id, {accessTokenEncrypted, refreshTokenEncrypted?, expiresAt})`, `deleteByIdsForUserReturning`, `markReauthRequired(id, at)` (only when null), `clearReauthRequired(id)`, `existsForUser(userId)`, `findAbandoned(olderThan)` and `deleteByIds(ids)` for pruning (rows with no `project_bing_sites` referencing them and `created_at < olderThan`).
- `bing-site.repo.ts` (table `project_bing_sites`): `findByProjectId`, `findByIdWithConnection`, `findExistingForConnect(projectId)`, `insert`, `update`, `deleteByProjectIdReturning`, `findByConnectionIds`, `listAllWithConnection()` (fan-out), `setSyncStatus(id, {status, error?, at?})`, `setCanSubmit(id, boolean)`, `findAuthExpiredNotificationContext(projectId, siteId)` (project, site, owner email/name/locale, connection id, account email, connection updatedAt).
- `bing-sync-run.repo.ts`: `insertRun`, `finishRun`, `listLatestByDataset(siteId)`, `listRecent(siteId, limit)`, `pruneOlderThan(date)`.
- `bing-traffic-daily.repo.ts`: `upsertRows(rows)` (chunked under the 65,535 parameter limit via the existing `chunkRowsForInsert` approach), `range(siteId, from, to)`, `coverage(siteId)`, `latestFetchedAt(siteIds)`.
- `bing-query-weekly.repo.ts`: `upsertRows`, `listAggregated(siteId, {from, to, search, sort, limit, offset})` (sums clicks/impressions, click-weighted position), `findQuery(siteId, query, from, to)` series, `totals(siteId, from, to)`.
- `bing-page-weekly.repo.ts`: `upsertRows`, `listAggregated`, `findPage(siteId, pageUrl, from, to)`, `linkPageIds(siteId)` (set `page_id` by matching `pages.url`).
- `bing-crawl-daily.repo.ts`: `upsertRows`, `range`, `latest`.
- `bing-crawl-issue.repo.ts`: `replaceSnapshot(siteId, capturedOn, rows)` (upsert for that day), `latestSnapshot(siteId, {limit, offset, flag?})`, `countsByCode(siteId)`, `latestCapturedOn(siteId)`.
- `bing-link-count.repo.ts`: `replaceSnapshot`, `latestSnapshot(siteId, {limit, offset, search})`, `totalsSeries(siteId, from, to)` (sum per day).
- `bing-url-submission.repo.ts`: `insert`, `listByProject(projectId, {limit, offset})`, `sumSentSince(siteId, since)`, `pruneOlderThan`.

### 4.2 Services (`server/services/bing/`)

One module per use case. First parameter `userId` (or `Actor`), `requireOwnedProject` inside. Worker paths use `asSystem("bing-sync")`. Errors are `ServiceError(status, message, data?)`.

Connection and OAuth

- `config.ts`: `isBingConfigured(): boolean`, `assertBingConfigured(): void` (throws 503 `bing_not_configured`).
- `oauth-start.ts`: `startBingOauth(userId, projectCuid, {returnTo?}): Promise<string>`. Owner check, `assertProjectHasNoBingSite(projectId, {allowExisting: returnTo === "settings-bing"})` (409), prune abandoned connections of the user (`pruneAbandonedBingConnections(userId)`), build authorize URL with `scope=webmaster.manage`, signed state with `purpose: "bing"`.
- `oauth-callback.ts`: `completeBingOauth(userId, state, code, userEmail): Promise<{kind:"connected", projectCuid, connectionId, returnTo} | {kind:"missing-refresh-token", projectCuid, returnTo}>`. Verify state (`verifyBingOAuthState`), owner check, `exchangeCode(code)`, require both tokens, encrypt, insert connection. Never returns tokens.
- `token.ts`: `getValidAccessToken(connection): Promise<string>` (decrypt, refresh when under 120 s left with the Redis lock and persistence of rotated tokens as in 2.2), `refreshAccessToken(connection)`, `exchangeCode(code)`. Uses `transport.postForm`.
- `connections.ts`: `listBingConnectionSites(userId, connectionId, projectCuid?): Promise<{sites: BingSite[], suggestedSiteUrl: string|null}>` (calls `GetUserSites`, owner check on the connection, suggestion via a host match against `project.rootUrl` with `www`/scheme/trailing-slash tolerance, reuse `findMatchingGscSite`-style logic in a new pure helper `matchBingSite` in `server/utils/bing-site-match.ts`). `BingSite = {siteUrl, verified}`.
- `connect.ts`: `connectBingSite(userId, projectCuid, {bingConnectionId, siteUrl, reconnect?}): Promise<{siteCuid, message}>`. Owner check, no-existing check, connection ownership check, live access check (`GetUserSites` contains the URL and `IsVerified`, else 422 `bing_site_not_accessible`), `clearReauthRequired`, insert or update site, status `queued`, enqueue initial sync (`enqueueBingSync({projectId, siteId, trigger:"connect"})`).
- `disconnect.ts`: `disconnectBingSite({projectCuid, userId}): Promise<{disconnected: boolean, deletedConnection: boolean}>`. Deletes the project site row (cascades all Bing data for that project, as GSC does; the UI confirms this explicitly), then deletes the connection if no other site references it.
- `prune.ts`: `pruneAbandonedBingConnections(userId)` and `pruneAllAbandonedBingConnections()` (consent older than 1 hour with no site; run at the start of each daily Bing cron).
- `status.ts`: `getBingStatus(userId, projectCuid)`: `{configured, connected, site: {url, canSubmit}|null, gate: "missing"|"reauth"|"ok", reauthRequiredAt, lastSyncAt, lastSyncStatus, datasets: [{dataset, status, completedAt, rowsWritten, errorCode}], dataThrough: {traffic, queries, pages, crawl, links}}`. `gateOfBingSite(site)` is the equivalent of `gateOfSource`.

Client and sync

- `errors.ts`: `class BingClientError extends Error {code: "AUTH_ERROR"|"PERMISSION_ERROR"|"RATE_LIMIT"|"SITE_NOT_FOUND"|"BAD_REQUEST"|"DEPRECATED"|"SCHEMA"|"TRANSIENT"}`, `classifyBingError(status, body)`, `isBingReauthError(e)`, `isPermanentBingError(e)`.
- `dates.ts`: `parseBingDate`, `toLocalDay` (section 2.3).
- `transport.ts`: the seam. `interface BingTransport { getUserSites(): Promise<BingSiteRaw[]>; getRankAndTrafficStats(site); getQueryStats(site); getPageStats(site); getCrawlStats(site); getCrawlIssues(site); getLinkCounts(site, page); getUrlLinks(site, link, page); getUrlSubmissionQuota(site); submitUrlBatch(site, urls) }`. `createBingTransport({accessToken, connectionId, redis?}): BingTransport` is the real implementation (safeFetch, rate limiter, `encodeParam`, `d` unwrap, zod schemas). Tests inject a fake transport (as with `GaTransport`).
- `parse.ts`: pure row mappers from raw API rows to table rows (`mapTrafficRows`, `mapQueryRows`, `mapPageRows`, `mapCrawlRows`, `mapIssueRows`, `mapLinkRows`), dedupe on the unique key (latest wins), skipped counting.
- `sync-job.ts`: `runBingSyncJob(kind: "scheduled"|"connect"|"manual", {projectId, siteId}): Promise<BingSyncResult>`. Loads site and connection (`asSystem("bing-sync")`), gate check (`reauth` skips), gets token, builds the transport, runs datasets in this order, each in its own `bing_sync_runs` row and isolated try/catch: `traffic`, `queries`, `pages`, `crawl`, `issues`, `links`. `AUTH_ERROR` stops the run and flags reauth. Other errors fail only that dataset (`partial`). After pages: `linkPageIds`. Writes `last_sync_*`, publishes the sync event, prunes old runs and submission logs. Idempotent: every write is an upsert on a unique key.
- `quota.ts`: `getUrlSubmissionQuota(userId, projectCuid): Promise<{remaining, limit|null, monthlyRemaining|null, submittedToday, resetsAt, canSubmit}>` and `interpretDailyQuota`.
- `submit.ts`: `previewBingSubmission(userId, projectCuid, {urls})` (normalizes, drops URLs not on the site host with reason `other_host`, dedupes, caps at 500 per request, returns accepted/skipped and the quota) and `submitBingUrls(actorOrUserId, projectCuid, {urls, source: "ui"|"mcp"})`: preview, refuse with 409 `bing_quota_exceeded` when `accepted > remaining` (data includes remaining), `SubmitUrlBatch`, write the `bing_url_submissions` row, refresh quota cache. Rate limit via `getRateLimiter()` `bing:submit:<user>:<projectCuid>` 30 per hour (`server/utils/bing-rate-limit.ts`, fails open like IndexNow).
- `read.ts` (read APIs for the combined views and the Bing-only pages): `getBingOverview(userId, cuid, filters)`, `listBingQueries`, `getBingQuery`, `listBingPages`, `getBingPage`, `listBingGroups`, `getBingCrawl`, `listBingCrawlIssues`, `listBingLinkCounts`, `getBingUrlLinks(userId, cuid, {url, page})` (live call, 5 min Redis cache, rate-limited), `listBingSubmissions`. `filters` is the type `ProjectPerformanceRequestFilters` so the routes can reuse `getProjectPerformanceRequestFilters`. `aggregate.ts` holds the pure week snapping (whole weeks inside the period only), impression-weighted position, click-weighted click position and delta maths, with unit tests; nothing in it ever combines Google data.
- `auth-expired-notification.ts`: service wrapper around `bingSiteRepo.findAuthExpiredNotificationContext`, plus `markBingConnectionReauthRequired(connectionId)`.
- `sync-overview.ts`: `getBingSyncOverview(userId, cuid)` for the settings page: status plus last 20 `bing_sync_runs` plus events (via `listProjectSyncEvents`-like call limited to Bing types).
- `queue.ts` is not a service; enqueue helpers live in `server/utils/bing-sync.ts` (adapter side, like `ga-sync.ts`).

Fan-out: `server/services/scheduling/fanout.ts` gets `listBingSitesForSync()` backed by `bingSiteRepo.listAllWithConnection`, filtered to `gate === "ok"`.

### 4.3 API routes (adapters)

Every route: `auth.api.getSession` (401), zod parse (400), one service call, `handleServiceError`. Owner check precedes body validation (as `gsc-connect.post.ts`).

OAuth (outside the project path):
- `server/api/bing/oauth-start.get.ts`: query `projectCuid`, `returnTo` (`settings-bing` only). `sendRedirect` to the authorize URL.
- `server/api/bing/oauth-callback.get.ts`: no session redirects to `/login?bing=auth-required`; `?error=` redirects to `/dashboard?bing=<error>`; missing code or state 400. Redirects: `connected` to `/project/{cuid}/bing-select?connectionId={id}[&returnTo=settings-bing]`; `missing-refresh-token` to `/project/{cuid}/settings/search-console?bing=missing-refresh-token`.
- `server/api/bing/connections/[id]/sites.get.ts`: `{sites, suggestedSiteUrl}`.

Project scoped (`server/api/projects/[cuid]/bing/`):
- `connect.post.ts` body `{bingConnectionId, siteUrl, reconnect?}` (schema in `server/utils/bing-connect-input.ts`).
- `connect.delete.ts`.
- `status.get.ts` (`getBingStatus`) and `sync-overview.get.ts`.
- `sync.post.ts` (manual sync; rejects when gate is not ok, 409 when a sync is already queued or running).
- Read routes, shaped to line up with the existing Search Console read endpoints (`overview.get.ts`, `queries.get.ts`, `pages.get.ts`, `groups`, `page-groups`, services in `server/services/performance/`). They accept the same period parameters as `getProjectPerformanceRequestFilters` (`startDate`, `endDate`, `compare` = `previous`|`year`); `country` and `brand` are accepted so a combined page can send one parameter set: `country` other than `all` returns `{bingExcludedReason: "country_filter", ...empty}`, `brand` is applied when the brand predicate can run on query text, else `bingExcludedReason: "brand_filter"`. Shapes (field names and units copied from the GSC services, so `shared/types/bing.ts` can reuse the GSC types for the shared fields):
  - `overview.get.ts`: `{projectCuid, startDate, endDate, compare, granularity: {totals: "day", lists: "week"}, weeks: {from, to, droppedPartial: number}, totalClicks, totalImpressions, avgCtr` (fraction rounded to 4 decimals, as GSC), `avgPosition` (impression-weighted over whole weeks only, 2 decimals), `clicksDeltaPercent, impressionsDeltaPercent, ctrDeltaPoints, positionDelta` (null when the compare period has no whole week), `trend: [{date, clicks, impressions}]` (daily, from `bing_traffic_daily`), `topQueries`, `topPages` (rows as in the lists below, weekly), `crawl: {...latest}`, `linkTotal`. Fields without a Bing equivalent (keyword top-N counts, new keywords or pages, unattributed clicks) are omitted, not zero.
  - `queries.get.ts`: `{queries: [{id, query, clicks, impressions, ctr` (percent, 2 decimals, as GSC)`, position` (impression position)`, clickPosition, change, firstSeenDate, lastSeenDate, isNew}], weeks, granularity: "week"}`, search, sort, paging (`limit` max 500, `offset`) on top of the GSC parameters. `query.get.ts?query=` returns the weekly series of one query plus its pages are not available (Bing has no query-by-page split).
  - `pages.get.ts`: `{pages: [{id` (page cuid when matched, else the URL)`, url, pageId, clicks, impressions, ctr, position, clickPosition, change}], weeks, granularity: "week"}`, matched through `page_id` and the same normalized page key GSC uses (`pageIdentityKey`), unmatched rows kept with `pageId: null`. `page.get.ts?url=` returns the weekly series of one page.
  - `groups.get.ts` (`?kind=query|page`, `?groupId=` optional): per group `{groupId, clicks, impressions, ctr, position, matchedMembers, totalMembers}` summed over member queries or pages on whole weeks; members come from the existing groups and page-groups services (read only). A member without a Bing row counts in `totalMembers` but not in `matchedMembers`.
  - `crawl.get.ts`, `crawl-issues.get.ts` (paging, flag filter), `link-counts.get.ts`, `url-links.get.ts` (query `url`, `page`): Bing-only data, shapes as in 4.2.
  All of them return `{connected: false}`-style empty payloads with status 200 when no Bing site is connected and the gate is `missing`, so a combined page never has to handle a 404 for "no Bing".
- `quota.get.ts`, `submissions.get.ts`, `submissions.post.ts` (body `{urls: string[]}` max 500; `preview: true` returns the preview without sending).

### 4.4 Workers, queues, scheduling

- `server/workers/queues.ts`: one new queue `bingSync` (`"bing-sync"`), jobOptions `attempts: 3`, backoff exponential 60 s, `removeOnComplete {age: 7d, count: 100}`, `removeOnFail {age: 30d, count: 100}`. One queue is enough because the API has no date windows (backfill equals incremental). Bump both counts `36` to `37` in `server/workers/queues.test.ts` (lines 88 and 119).
- `server/workers/lib/bing-job.ts`: modelled on `ga-job.ts`: lock `bing-sync-lock:<siteId>` with per-job token and Lua compare-and-delete; calls `runBingSyncJob`; `isBingReauthError` publishes the error event, calls `notifyBingAuthExpired`, throws `UnrecoverableError`; permanent errors throw `UnrecoverableError`; `RATE_LIMIT` rethrown as `RATE_LIMIT: ...` for BullMQ backoff.
- `server/workers/processors/bing-sync.ts`: `processBingSync(job)` calls `processBingJob(job)`. Job data `{projectId, siteId, trigger}` (so `buildAuditContext` fills `projectId` and `triggeredBy`).
- `server/workers/index.ts`: `createWorker("bing-sync", processBingSync, 2)` and `scheduleBingSync()` registration.
- `server/workers/lib/cron-scheduler.ts`: constant `BING_SYNC_CRON = "15 4 * * *"` (04:15; 04:30 GA/backlink archive and 05:00 domain watch are taken, **verify no other 04:15 entry** when building) and `scheduleBingSync()` in the fan-out pattern (record scheduled event, `pruneAllAbandonedBingConnections`, `listBingSitesForSync`, enqueue per site with job id `bing-sync-<siteId>-<yyyymmdd>` for idempotency, counters queued/skipped/failed). Update `dedicated-process.test.ts` string expectations if it lists `schedule*` names.
- `server/utils/bing-sync.ts`: `enqueueBingSync({projectId, siteId, trigger})` (job name `${siteId}-sync`, `{priority: trigger === "scheduled" ? 10 : 5}`, lower number runs first, so manual and connect runs outrank the nightly one).
- `server/services/scheduling/worker-task-schedules.ts`: new definition `bing-sync` (label "Bing-Abgleich"), task-to-queues entry, `WorkerQueues` field, manual trigger branch (job id `bing-sync-manual-<id>-<now>`, admin audit event `pending`). Update `__tests__/worker-task-schedules.test.ts` ordered id list and add a trigger test.

### 4.5 Auth-expired flow

- `server/workers/lib/bing-auth-expired-notification.ts`: `notifyBingAuthExpired({projectId, siteId, trigger}, deps?)`. Order as GSC: `markBingConnectionReauthRequired` first (best effort), load context via the service, Redis `SET NX EX` key `bing-auth-expired:{siteId}:{connectionId}:{connectionUpdatedAt ISO}` 30 days, send via `sendEmail`, release key on send failure. Returns `{status:"sent"} | {skipped} | {failed}`. Reconnect link `${BETTER_AUTH_URL}/project/{cuid}/settings/search-console?source=bing`.
- `server/emails/templates/bingAuthExpired.ts` with strings `emailStrings[locale].bingAuthExpired` in `server/emails/i18n.ts` (de and en: `subject`, `heading`, `intro` with `{projectName}`, `project`, `site`, `account`, `cta`, `note`), mapping in `server/emails/send.ts`. The i18n parity test in `server/emails/__tests__/i18n-parity.test.ts` must stay green.
- Bing gate semantics: `reauth_required_at` set means the cron skips the site and the UI shows the reconnect banner. Reconnecting through `connect` clears it.

### 4.6 MCP (`server/utils/mcp/user/tools/bing.ts`, registered in `tool-defs.ts`)

Add to `RANKHELD_USER_TOOL_DEFS` and to `RANKHELD_USER_MCP_INSTRUCTIONS`.

- `rankheld_get_bing_performance` (read only, scope `rankheld:project:read`, access `{project: {param: "project_cuid"}}`): input `project_cuid`, `dimension: "query"|"page"|"daily"`, `start_date?`, `end_date?`, `limit?` (max 200). Calls `read.ts`.
- `rankheld_get_bing_crawl` (read only, same scope): input `project_cuid`, `include_issues?` (limit 100). Crawl stats latest and recent series, issues, link counts summary.
- `rankheld_submit_urls_bing` (`destructive: true`, `destructiveHint: false`, `openWorldHint: true`, scope `rankheld:indexing:write`, access `{project}`): input `project_cuid`, `urls[]` (max 500), `confirmToken`. `dryRun` returns the preview with quota. `run` checks the Bing submit rate limit and returns `{status:"rate_limited"}` like IndexNow; a `ServiceError` 409 becomes `{status:"refused", message, ...data}`. Calls `submitBingUrls(userId, cuid, {source:"mcp"})`.
- Existing `rankheld_list_sync_events` already covers Bing events once the event types are in `GSC_SYNC_EVENT_TYPES`.
- Tests to extend: `server/utils/mcp/user/__tests__/tool-defs.test.ts`, `server/test/mcp-isolation-fixtures.ts` (one entry per tool), `server/test/mcp-isolation-matrix.ts` (snapshot all new project-scoped tables including `bing_url_submissions`, so cross-project writes are detected), a unit test next to `indexnow.test.ts`.

### 4.7 Project deletion and data export

`projects` delete cascades through the FKs. Verify `server/repositories/project-delete.repo.ts` for any explicit table list and add the Bing tables if it enumerates. Bing tables carry no user-identifying data beyond the connection email.

## 5. Frontend

The pages below describe content, data and behaviour. Visual layout, and where the Bing-only pages sit, come from the design variants chosen by the user on the design board (variants A, B, C plus an "Empfehlung" row), so no markup or placement decisions are fixed here beyond reuse of existing components. There is no separate Bing area: the existing sidebar group becomes "Search Performance" and shows Google and Bing together.

### 5.1 Navigation

`app/composables/useAppNav.ts`: the existing group keeps its internal key `searchConsole` and its base path `/project/:id/search-console`; only its visible title changes: `nav.groups.searchConsole` becomes "Search Performance" in `de.ts` and `en.ts` (a name is not translated). Items stay Übersicht, Suchanfragen, Seiten, Keyword-Gruppen (`nav.searchConsole.*`, same keys, same routes, `opportunities` stays in `excludePrefixes`). The group sits right before "SERP Tracking" as today. The Bing-only pages (Crawl & Index, URL-Einreichung, Backlinks) either appear as extra items of this group or elsewhere, per the candidates in 5.2; the sidebar renders groups generically, so no `AppSidebar.vue` change is needed. No badge in v1. Update `useAppNav.test.ts`, `app-sidebar-sections.test.ts`, `project-dashboard-nav.test.ts` and any test asserting the old title.

### 5.2 Settings, routes and placement

**Connection settings.** In the project settings sub-navigation (`app/pages/project/[project]/settings.vue`, entries built from `app/pages/project/[project]/settings/*.vue`) the "Search Console" entry (`key: "search-console"`, route `settings/search-console`) becomes "Search Performance" (new key `settingsNav.searchPerformance`). The route stays `settings/search-console`, because the Google reauth email, `gsc-select.vue` and existing tests link to it; a pretty path `settings/search-performance` with a redirect is a later rename (risk 22). The sub-page `settings/search-console.vue` is split into two sections:

- Google: today's content unchanged (property, sync status, brand and sync log pieces that belong to Google), moved into `GoogleConnectionCard.vue`.
- Bing: account email, site, granted scopes, `canSubmit`; connect or reconnect (`/api/bing/oauth-start?projectCuid=&returnTo=settings-bing`); disconnect with a confirm dialog stating that stored Bing data of this project is deleted; sync now; per-dataset status table. Not configured on the server: "Bing ist auf diesem Server nicht eingerichtet". `?bing=missing-refresh-token` shows its message at the Bing section.
- One combined sync event log below both, each row labelled Google or Bing (events come from the same source, 3.3).
- The nav status dot of the settings entry shows attention when either connection needs reauth or its last sync failed; a source that is not connected does not raise it.

Server redirects use this page: `missing-refresh-token` goes to `/project/{cuid}/settings/search-console?bing=missing-refresh-token`, the auth-expired email links to `/project/{cuid}/settings/search-console?source=bing`. The site picker `bing-select.vue` stays a flow page at `/project/:id/bing-select` (clone of `gsc-select.vue`, `layout: false` flow with `<NuxtLayout name="app">`, lists verified `GetUserSites` entries, preselects `suggestedSiteUrl`, submits to `connect.post`, returns to the settings page; no backfill-months control).

**Route strategy for the data pages.** Options:

1. Keep `/project/:id/search-console/*` and add a `source` query parameter (`all`, `google`, `bing`).
2. Move to `/project/:id/search-performance/*` with redirects from every old path.

Recommendation: option 1 for v1. About 30 files, the Google reauth mail, the MCP instructions, the dashboard, saved links and tests reference the old paths; a path move adds redirect risk without changing what the user sees, since the visible title is already "Search Performance". The `source` parameter lives in the URL like the other filters, so views stay linkable. Default: `all` when a Bing site is connected and its gate is `ok`, otherwise `google`, so a project without Bing sees today's pages byte for byte. A later move to option 2 is purely mechanical (redirect table plus one nav base) and can be done separately.

**Bing-only pages: candidate placements** (the design variants decide; each page is independent):

- A. Extra items in the Search Performance group: Crawl & Index, URL-Einreichung, Backlinks, behind a divider or under a "Bing" sub-heading of the group. Routes `search-console/crawl`, `search-console/submit`, `search-console/backlinks`.
- B. Tabs on the Übersicht: a "Bing" tab strip (Crawl & Index, Backlinks) next to the merged overview, URL-Einreichung stays an action in the settings or Indexierung area.
- C. Only data that has a Google counterpart moves into existing pages (crawl and index status next to the Google index status in the Seiten detail and `PageDetailGoogleIndex`, link counts beside the page rows); URL-Einreichung joins the IndexNow settings page as a second tab, Backlinks joins the existing Backlinks research area as a Bing-labelled table.
- D. A single extra item "Bing-Werkzeuge" in the group that holds Crawl & Index, URL-Einreichung and Backlinks as tabs (one route `search-console/bing-tools`).

Whatever is chosen, these pages follow the same page rules as the merged ones: `definePageMeta({ middleware: "auth", layout: "app", title })`, "nicht verbunden" state with a link to the settings page when the Bing gate is `missing`, a reconnect banner when `reauth`, state handling through `sectionState`, filters in the URL.

### 5.3 Merged views: Übersicht, Suchanfragen, Seiten, Keyword-Gruppen

Common rules for all four pages:

- The source switch (`all`, `google`, `bing`) sits in the page filter bar (`RhSegmented`, shown only when a Bing site is connected). `google` is exactly today's page.
- The page issues the existing Google request and, when the source includes Bing, the matching Bing request in parallel with the same period parameters (`startDate`, `endDate`, `compare`). Merging happens in one pure util (`app/utils/search-performance-merge.ts`), not on the server, so the Google endpoints stay untouched. A failed Bing request degrades to the Google view with a small notice.
- Positions are never mixed: no average, delta, sort key or axis ever combines a Google and a Bing position. Position is shown per source in separate columns or lines, each labelled. Bing shows impression position as "Position"; click position is detail only.
- Sums only for clicks and impressions, and only on matching granularity: daily Google with daily Bing (KPI totals, trend chart), or weekly when Google is re-aggregated to the same whole Bing weeks. CTR is derived from a sum only when both inputs come from the same sum; a combined position or combined CTR across sources is never displayed.
- Weekly Bing data in a daily period: query and page rows count only for Bing weeks fully inside `[startDate, endDate]` (the period snaps inward, shown as "Bing-Wochen: 12.10. bis 6.12."); partial edge weeks are dropped, never prorated. The Bing compare period snaps the same way. A period with no whole week shows "Bing meldet Anfragen und Seiten wochenweise" and Bing list columns stay empty.
- A cell Bing did not report is empty (dash), never 0 (top-N truncation, risk 20). The country filter and any filter Bing cannot honour hide the Bing columns with a short reason.

Per page:

| Page | `google` | `bing` | `all` |
|---|---|---|---|
| Übersicht | unchanged | KPI strip from the Bing daily series (clicks, impressions, derived CTR; position from weekly query rows, impression-weighted, labelled weekly), weekly Bing query and page top lists, crawl summary tile, link total | KPI strip: clicks and impressions as Google + Bing sums on the daily series with the per-source split under each number; CTR per source only; position per source; trend chart with the two daily series as separate lines plus an optional summed line; top queries and pages as two lists or one list with per-source columns (design decides) |
| Suchanfragen | unchanged | Bing weekly query table (clicks, impressions, CTR, click and impression position, change vs compare) with per-query weekly detail | One row per normalized query, columns Google (clicks, impressions, CTR, position) and Bing (same), sort by either source, a row exists if either source has it; no summed column by default; "Summe" only in a weekly-aligned mode |
| Seiten | unchanged | Bing weekly page table, internal page detail link when `page_id` is set | One row per page key (`pageIdentityKey`) with Google and Bing column groups; unmatched Bing URLs appear as their own rows without a detail link |
| Keyword-Gruppen | unchanged | per group: Bing clicks and impressions summed over member queries on whole weeks, from the Bing groups endpoint | per group the Google figures plus a Bing block in the weekly alignment; the Google daily group chart is not mixed with Bing |

Brand split, recommendations, Maßnahmen, opportunities and the other Google-derived analyses remain Google-only and are not shown for `bing`. The brand filter is applied to Bing query rows with the project's brand rules where the predicate can run on query text (open, risk 21); otherwise the Bing columns hide while a brand filter is active.

### 5.4 Components, composables, utils

Reuse (no changes): `RhPageHeader`, `RhCard`, `RhChartCard`, `RhKpiStrip`, `RhLineChart`, `RhBarChart`, `RhStackedBarChart`, `RhRowList`, `RhRow`, `RhMeter`, `RhListTable` with `RhBarCell`, `AppRankDeltaCell`, `AppNewBadge`, `RhFilterBar`, `RhSearchField`, `AppPrototypeDateRangeFilter`, `RhSegmented`, `RhChip`, `RhExportMenu`, `RhButton`, `ui/dialog`, `ui/input`, `ui/field`, `ui/select` (never a native `<select>`), `AppEmptyState`. Period options reuse `GSC_PERIODS`.

New:
- `app/composables/useBingStatus.ts` (key `bing-status:<id>`, `/api/projects/:id/bing/status`), `useBingSyncOverview.ts` (mirrors `useProjectSyncOverview`, refresh via `useProjectEvents`), `useSearchPerformanceSource.ts`, section resources via the existing `useSectionResource(projectId, "bing/overview" | "bing/queries" | "bing/pages" | "bing/groups" | "bing/crawl" | "bing/crawl-issues" | "bing/link-counts" | "bing/quota" | "bing/submissions", query)`.
- `app/utils/search-performance-merge.ts`, `app/utils/bing-section.ts` (view-model helpers: KPI strip, weekly series, issue flag decoding, quota text), `app/utils/bing-state.ts` (connect and reconnect action predicates, dot state, like `project-syncs-state.ts`).
- `shared/types/bing.ts` (response types for all routes, built on the GSC types), `shared/exports/bing.ts` (CSV table definitions), `shared/utils/bing-issues.ts` (flag table, shared by server and app).
- `app/components/bing/` (prefix `Bing`): `BingConnectGate.vue`, `BingConnectionCard.vue`, `BingQuotaCard.vue`, `BingSubmitForm.vue`, `BingIssueList.vue`; `app/components/app/SourceSwitch.vue` if the design uses a switch. Everything else is page-local.

Data freshness: add optional `bingConnected` and `bingDataThrough` to `shared/types/data-freshness.ts` and `server/services/projects/data-freshness.ts` only if the Übersicht needs them; otherwise the Bing status endpoint is the single source (preferred, fewer touched files).

### 5.5 i18n (de.ts and en.ts in parallel)

New namespaces and keys, all German in `de.ts`, English in `en.ts`:
- `nav.groups.searchConsole` value changes to "Search Performance" (key unchanged), `settingsNav.searchPerformance`, `nav.searchConsole.{crawl,submit,backlinks}` for the Bing-only items depending on the placement.
- `searchPerformance.source.{all,google,bing}`, `searchPerformance.bingWeeks`, `searchPerformance.bingMissing`, `searchPerformance.bingFailed`, `searchPerformance.bingFilterHidden`.
- `bing.*`: `notConnected`, `connect`, `reconnect`, `loading`, `loadFailed`, `noData`, `kpi.*`, `weekly`, `queries.*`, `pages.*`, `groups.*`, `crawl.*` (`series`, `statusCodes.*`, `issues.*` with one key per decoded issue flag), `submit.*` (`quota`, `preview`, `skipped.*` reasons, `result.*`, `errors.quotaExceeded`, `errors.noWrite`), `backlinks.*`, `settings.*` (status, scopes, disconnect confirmation, per-dataset names, `errors.notConfigured`, `errors.missingRefreshToken`), `select.*`, `sync.*` (`dataset.*`, `status.*`).
- `searchConsole.sync.event.bingSyncDone` and `bingSyncFailed`.
- Copy rules (project memory): short, plain German, no explainer sentences, no keyboard hints, no eyebrow labels or decorative numbering. Only Bing and Microsoft are named as third parties; the Bing client registration and the API are described by behavior ("Bing-Konto", "Schreibrechte"), not by other products.

## 6. Tests

Unit (`*.test.ts`, HTTP mocked, no DB):
- `server/services/bing/__tests__/dates.test.ts`: `/Date(ms±hhmm)/` parsing, offsets, garbage input.
- `.../errors.test.ts`: `classifyBingError` table, HTTP 401, 400 body shapes, `isBingReauthError`.
- `.../transport.test.ts`: with an injected `safeFetch`, checks URL, Bearer header, `encodeParam` quoting, `d` unwrap, 400 mapping, no token in URLs or errors, `maxRedirects: 0`, rate limiter use, `SubmitUrlBatch` fallback name.
- `.../token.test.ts`: refresh when under 120 s, persist rotated refresh token, keep the old one when absent, Redis lock contention, `invalid_grant` to `AUTH_ERROR`.
- `.../parse.test.ts`: row mappers, dedupe, skipped counting, zero-click position handling, schema mismatch to `SCHEMA`.
- `.../match-site.test.ts`: `matchBingSite` host variants.
- `.../quota.test.ts`: `interpretDailyQuota` both readings, clamp.
- `.../submit-preview.test.ts`: normalization, other-host skip, dedupe, 500 cap.
- `server/utils/__tests__/bing-oauth.test.ts` and `google-oauth-state.test.ts` additions: purpose `bing` round trip, cross-purpose replay rejected in all three verifiers, `returnTo` whitelist.
- `server/utils/__tests__/bing-sync.test.ts` (enqueue naming), `server/workers/lib/__tests__/bing-auth-expired-notification.test.ts` (mirror the GA one), `server/workers/lib/__tests__/bing-job.test.ts` (lock, error classes), `server/workers/queues.test.ts` counts, `cron-scheduler.test.ts` slot, `worker-task-schedules.test.ts` list and trigger.
- `server/emails/__tests__/i18n-parity.test.ts` stays green; add a template render test for `bingAuthExpired`.
- Redaction test with `server/test/log-capture.ts`: `BING_CLIENT_SECRET` and a Bearer token never appear in logs.
- `server/db/__tests__/page-signal-history.test.ts` unchanged and green (guard against adding Bing columns to `pages`).
- App: `app/utils/__tests__/search-performance-merge.test.ts` (join on normalized keys, per-source columns, sums only on matching granularity, positions never combined, missing Bing cell stays null, partial weeks dropped), `bing-section.test.ts`, `bing-state.test.ts`; page tests for the combined views with Bing disconnected (identical to today), connected, reauth, Bing request failed (Google view still renders); `app/pages/project-bing-*.test.ts` for the Bing-only pages (using `app/test/load-sfc.ts`); no `AppPrototypeTabs`; i18n key parity for `bing.*`.

Integration (`*.itest.ts`, `describeIntegration`, `TEST_DATABASE_URL` only; mirror the GSC and analytics tests):
- `server/test/bing-fake-server.ts` (or a fake `BingTransport`, preferred for unit-level) modelled on `analytics-fake-*.ts`, serving recorded-shape fixtures for each method including the `/Date()/` format and error bodies.
- `server/db/__tests__/bing-migration.itest.ts` (tables, hypertables, unique indexes exist), pattern of `analytics-sources-migration.itest.ts`.
- `server/api/bing/__tests__/oauth.characterization.itest.ts`: start redirect URL (scope, state, redirect_uri), callback inserts an encrypted connection and never returns tokens, missing refresh token, state from another purpose rejected, foreign project 404, already connected 409 (needs the Bing env vars in CI).
- `server/services/bing/__tests__/connect.itest.ts`: connect (live access check refused 422, success enqueues sync), reconnect clears reauth, disconnect deletes site, data and orphan connection, ownership isolation.
- `server/services/bing/__tests__/sync-job.itest.ts`: all datasets land and are idempotent on re-run, partial failure leaves other datasets, `AUTH_ERROR` sets `reauth_required_at` and skips later runs, rotated token persisted, weekly upserts update existing rows, page ids linked.
- `server/workers/processors/__tests__/bing-sync.itest.ts`: processor with fake transport, lock behavior, `UnrecoverableError` on auth, sync event written.
- `server/services/bing/__tests__/read.itest.ts`: aggregation, compare period, click-weighted position, paging.
- `server/services/bing/__tests__/submit.itest.ts`: quota gating, log rows, 409 over quota, other-host skipped, daily sum from log.
- `server/api/projects/[cuid]/bing/__tests__/*.itest.ts`: one file covering auth 401, owner 404, validation 400 for each route family.
- `server/utils/mcp/user/tools/__tests__/bing.itest.ts` plus isolation matrix entries.
- `server/test/factories.ts`: `makeBingConnection`, `makeBingSite`, `makeBingQueryWeekly`, `makeBingPageWeekly`, `makeBingTrafficDaily`, `makeBingCrawlDaily`. `server/test/harness.ts`: the new tables are reachable through `projects`/`user` cascades; confirm `truncateAll` clears them and add any not reachable.
- Run all unit and integration suites against a throwaway TimescaleDB and Redis (15432 and 16379), never `DATABASE_URL`, `npx eslint .` must exit 0.

## 7. Work breakdown

Rules for parallel builders: each file has exactly one owning package. Cross-package needs go through the interfaces named here. Shared single files (`de.ts`, `en.ts`, `schema.postgres.ts`, `_journal.json`, `tool-defs.ts`, `cron-scheduler.ts`, `queues.ts`) are edited by their owner only; where several packages need keys or entries, the owner adds them up front from this spec, and later packages only fill values inside their own sub-object.

Backend packages WP0 to WP7 are buildable now. Every frontend package (WP8 to WP12) waits for the design variants the user picks, because the placement of the merged views and of the Bing-only pages is decided there.

**WP0 Config and OAuth foundation** (no dependencies, can start now)
Owns: `server/infra/env.ts`, `server/infra/logger.ts`, `.env.example`, three compose files, `.github/workflows/test.yml`, `docs/bing-webmaster-setup.md`, `server/utils/google-oauth.ts` (purpose and returnTo widening, comment on key reuse), `server/utils/gsc-oauth.ts`/`ga-oauth.ts` (only if the widening requires a type tweak), `server/utils/bing-oauth.ts` (`getBingRedirectUri`, `createBingOAuthState`, `verifyBingOAuthState`, `isBingOAuthConfigured`), tests for state and redaction.

**WP1 Schema, migration, repositories, test factories** (no dependencies, can start now)
Owns: `server/db/schema.postgres.ts`, `0102_bing_webmaster.sql`, `meta/_journal.json`, every `server/repositories/bing-*.repo.ts`, `sync-event.repo.ts` (types), `server/test/factories.ts`, `server/test/harness.ts`, `bing-migration.itest.ts`.

**WP2 Bing client** (no dependencies, can start now)
Owns: `server/services/bing/{errors,dates,transport,parse,limits}.ts`, shared pure types `server/services/bing/types.ts`, `server/test/bing-fake-transport.ts` / `bing-fake-server.ts`, unit tests for them. No DB.

**WP3 Connection lifecycle** (depends on WP0, WP1, WP2; can start now)
Owns: `server/services/bing/{config,oauth-start,oauth-callback,token,connections,connect,disconnect,prune,status}.ts`, `server/utils/bing-site-match.ts`, `server/utils/bing-connect-input.ts`, routes `server/api/bing/**`, `server/api/projects/[cuid]/bing/{connect.post,connect.delete,status.get}.ts`, itests. Redirect targets point at the Search Performance settings sub-page (5.2).

**WP4 Sync pipeline** (depends on WP1, WP2, WP3 token module; can start now)
Owns: `server/services/bing/{sync-job,sync-overview,auth-expired-notification}.ts`, `server/utils/bing-sync.ts`, `server/workers/queues.ts` and its test, `server/workers/lib/{bing-job,bing-auth-expired-notification}.ts`, `server/workers/processors/bing-sync.ts`, `server/workers/index.ts`, `server/workers/lib/cron-scheduler.ts` and test, `server/services/scheduling/{fanout,worker-task-schedules}.ts` and tests, `server/services/events/project-events.ts`, `shared/types/events.ts`, `shared/types/sync-events.ts`, `server/services/gsc/sync-event-message.ts`, email template, `server/emails/{i18n,send}.ts`, route `sync.post.ts` and `sync-overview.get.ts`, itests.

**WP5 Read APIs, GSC-aligned** (depends on WP1; can start now)
Owns: `server/services/bing/read.ts`, `server/services/bing/aggregate.ts` (week snapping, click-weighted and impression-weighted position, delta maths), routes `overview`, `queries`, `query`, `pages`, `page`, `groups`, `crawl`, `crawl-issues`, `link-counts`, `url-links`, `shared/types/bing.ts` (reuses the field names and types of the GSC response types in `shared/types/gsc.ts`), `shared/exports/bing.ts`, `shared/utils/bing-issues.ts`, itests. Includes a shape-parity unit test that asserts the shared fields of the Bing overview, queries and pages responses are assignable to the GSC response types. Read-only use of the existing groups and page-groups services to resolve members; no change to GSC services.

**WP6 URL submission** (depends on WP1, WP2; can start now)
Owns: `server/services/bing/{quota,submit}.ts`, `server/utils/bing-rate-limit.ts`, routes `quota.get`, `submissions.get`, `submissions.post`, itests.

**WP7 MCP tools** (depends on WP5, WP6)
Owns: `server/utils/mcp/user/tools/bing.ts`, `server/utils/mcp/user/tool-defs.ts`, `server/utils/mcp/user/__tests__/tool-defs.test.ts`, `server/test/mcp-isolation-fixtures.ts`, `server/test/mcp-isolation-matrix.ts`.

Frontend packages, all blocked on the design choice:

**WP8 Navigation, settings and connection** (depends on WP3 and WP5 type files, and the design choice)
Owns: `app/composables/useAppNav.ts` and its tests (label rename, plus the Bing-only entries wherever the design places them), `app/pages/project/[project]/settings.vue` (entry label), `app/pages/project/[project]/settings/search-console.vue` (becomes the Search Performance sub-page with the Google and the Bing connection), `bing-select.vue`, `i18n/locales/de.ts` and `en.ts` (full key skeleton for 5.5, filled for nav, settings and select), `app/composables/useBing*.ts`, `app/components/bing/BingConnectGate.vue`, `BingConnectionCard.vue`, tests. The Google half of the settings page is moved into a component without behaviour change (`GoogleConnectionCard.vue`, owned here), so WP8 is the only package touching `settings/search-console.vue`.

**WP9 Source switch and merge layer** (depends on WP5, WP8 and the design choice)
Owns: `app/composables/useSearchPerformanceSource.ts` (`source` URL param, default rule), `app/utils/search-performance-merge.ts` (pure: align periods, join queries and pages on their normalized keys, per-source columns, sums on matching granularity only, never positions), `app/utils/bing-section.ts`, `app/utils/bing-state.ts`, `shared/utils/search-performance-sources.ts`, `app/components/app/SourceSwitch.vue` (if the design uses a switch), their unit tests including the "positions never mixed" and "sum only on matching granularity" cases.

**WP10 Combined Übersicht, Suchanfragen, Seiten** (depends on WP9 and design)
Owns: `search-console/index.vue`, `search-console/queries.vue`, `search-console/pages/*`, their existing page tests (adjusted, Bing-disconnected behaviour unchanged), values for `bing.kpi`, `bing.queries`, `bing.pages` keys.

**WP11 Combined Keyword-Gruppen** (depends on WP9 and design)
Owns: `search-console/groups/index.vue`, `search-console/groups/[groupId].vue`, `KeywordGroupForms` only if the design needs a column there, tests, `bing.groups` keys.

**WP12 Bing-only pages** (depends on WP5, WP6, WP8 and design)
Owns: the Crawl & Index, URL-Einreichung and Backlinks pages at the placement the design picks (5.2 lists candidates), `app/components/bing/{BingIssueList,BingQuotaCard,BingSubmitForm}.vue`, tests, `bing.crawl`, `bing.submit`, `bing.backlinks` keys. May be split into three packages (crawl, submit, backlinks) if the placements differ, since they share no files.

Start order: WP0, WP1, WP2 in parallel; then WP3, WP4, WP5, WP6 in parallel; WP7 after WP5 and WP6. WP8 to WP12 start only after the user picks the design variants: WP8 first, then WP9, then WP10, WP11 and WP12 in parallel. Merge order for the shared i18n files: WP8 first, then the others each limited to their sub-object.

Push only after the whole stack is complete, on branch `feat/bing-webmaster-tools`. No Coolify deploy is configured or triggered.

## 8. Open questions and risks

1. **Scope name and write need.** Whether `webmaster.manage` is required for submission and whether `read` suffices for everything else. Risk: asking for write access when the user only wants read data. Mitigation: ship with `webmaster.manage`, store granted scopes. Decide with the user whether to offer a read-only connect option.
2. **`state` support and redirect rules at Bing.** The docs do not describe `state`, PKCE, `localhost` redirects or multiple URIs. A live test with a real OAuth client must come first (WP3 gate). Fallback: cookie-bound state.
3. **Quota semantics** of `GetUrlSubmissionQuota` (remaining vs limit) and the real daily and monthly numbers. The UI and `interpretDailyQuota` handle both. Verify live.
4. **Refresh-token rotation and token endpoint behavior.** Handled defensively. Risk: a lost rotated token forces reconnect.
5. **Sync log scope.** Bing events go into the same project sync log as Google events (`GSC_SYNC_EVENT_TYPES`). With one "Search Performance" settings page this is intended, not a risk. The log rows carry a source label (Google or Bing) so the two stay distinguishable.
6. **JSON shape drift after the SOAP/POX retirement** and string-parameter quoting. Mitigated by tolerant zod schemas and a single encoding switch, but an early live smoke test against a real site is required before building WP4 fully. Recorded fixtures replace the guesses once captured.
7. **Weekly granularity.** Query and page data is weekly, not daily, so periods like "7 Tage" contain at most one or two points. The list views must state it and snap Bing to whole weeks (section 5.3). Open: how to label the 2023 gap and the vertical change (before 2023-03-24) in charts.
8. **Data depth is unknown** (only crawl stats state six months). The first sync stores whatever Bing returns. Risk: the UI promises history that Bing does not have. In combined views the Bing series can start later than the Google series; the chart must show the gap as missing, not as zero.
9. **Site URL forms.** Bing sites can be `http://`, `https://`, with or without `www`, and possibly domain properties. We store the verbatim string and match by host; mismatches between the project's `rootUrl` and the Bing site are only a suggestion, the user picks.
10. **Page matching.** `page_url` to `page_id` uses URL equality after normalization; Bing may report URLs with trailing slashes or parameters that do not exist in `pages`. Unmatched rows still display, just without a link. In the combined Seiten view a Google row and a Bing row for the same page join on the same normalized key (`pageIdentityKey`); a miss shows two rows, never a wrong merge.
11. **Crawl issue flags** meaning is unverified. The decoded names ship as a table with a fallback "unbekannt"; the table must be filled from real data before the Crawl page copy is final.
12. **Overlap with IndexNow.** IndexNow already reaches Bing. The Einreichung page needs one line that explains the difference in terms of behavior (quota, immediate listing request) without repeating filler. The product owner should confirm the IndexNow settings page does not duplicate the Bing form.
13. **Abandoned consents** leave refresh tokens at Bing without revocation (no revocation endpoint). Pruning removes our rows only.
14. **Cost and abuse.** Free API, but a user with many projects multiplies calls. The per-connection limiter and the one-site-per-project rule bound it. Link-count paging is capped at 50 pages per run.
15. **Test environment.** Unit and integration tests must run against fakes only. A real Bing account is needed once for the live smoke test (WP3 and WP4 gates). The operator must register the OAuth client in Bing Webmaster Tools before any live test; this cannot be automated.

New risks from merging into Search Performance:

16. **Regression in the Google views.** Übersicht, Suchanfragen, Seiten and Keyword-Gruppen are the most used pages. Mitigation: the Google endpoints and services stay untouched; the default `source` is `google` when no Bing site is connected and `all` when one is; every existing page test must pass unchanged with Bing disconnected; the merge happens in one pure client util with its own tests.
17. **Mixed definitions.** Bing daily traffic covers all verticals since 2023-03-24, the Google series is whatever the property returns (search type, anonymized-query handling, country). Summed KPIs are labelled "Google + Bing" with the per-source numbers one click away; no derived ratio (CTR, position) is ever computed across sources.
18. **Positions across sources.** Google and Bing positions are not comparable (different ranking, different sampling, Bing click vs impression position). Rule: never averaged, never delta-compared, never plotted on one axis. Two columns or two lines, each labelled.
19. **Granularity mismatch.** Summing a daily Google figure with a weekly Bing figure double counts or half counts the edges. Rule in 5.3: sums only on matching granularity (daily with daily; weekly only when Google is re-aggregated to the same whole Bing weeks). Lists show per-source columns by default and no sum.
20. **Top-N truncation.** Bing's weekly query and page rows are top rows only, so the sum of Bing query clicks is lower than the Bing daily total, and a Google query may have no Bing row. A missing Bing cell means "not reported by Bing", rendered as a dash, never as 0.
21. **Filters Bing cannot honour.** Country and device filters do not exist for Bing; brand split depends on whether the brand predicate can run on Bing query text. Behaviour when such a filter is active: Bing columns hide with a short reason, Google numbers are unchanged. Open: confirm the brand predicate works on Bing queries (5.3).
22. **Name versus URL.** The area is called Search Performance but its routes stay under `/search-console/` (5.2). Accepted for v1; a rename with redirects is a separate, later change.
23. **Group semantics.** Keyword groups are sets of queries (and page groups sets of pages); Bing group figures are sums over matching weekly rows and inherit risk 20. Only shown in the weekly alignment, never mixed into the Google daily group chart.
24. **Request fan-out.** A combined page issues the Google request and the Bing request in parallel; a failed Bing request must degrade to the Google view with a small notice, never fail the page.

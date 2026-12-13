# Analytics Sources

A project reads its organic-search numbers from one analytics source: Google Analytics 4, Matomo, Plausible or Umami. Sources are never added up, mixed or compared. To use another one, disconnect the current source first. If stored days of a different source or site are still there, connecting asks before it replaces them (`analytics_data_exists`).

Google Analytics has its own setup: [google-analytics-setup.md](google-analytics-setup.md). The other three are connected with a token the user creates in that tool. They need no setup of the installation beyond `GSC_TOKEN_ENC_KEY`, which encrypts the stored token.

The request shapes of Matomo, Plausible and Umami come from their public documentation and source code and have not been confirmed against a live account. What is open is listed as UNVERIFIED in one file per source under `server/services/analytics/providers/` (`*-fields.ts`).

## What Each Source Measures

A value the source does not measure is `null` in the database, the API and MCP. `0` means measured and zero.

| Metric                                           | Google Analytics | Matomo               | Plausible                                      | Umami |
| ------------------------------------------------ | ---------------- | -------------------- | ---------------------------------------------- | ----- |
| Visits and visitors per day and per landing page | yes              | yes                  | yes                                            | yes   |
| Engaged visits                                   | yes              | visits minus bounces | visits minus bounces                           | no    |
| Conversions per day                              | key events       | goal conversions     | no                                             | no    |
| Conversions per landing page                     | key events       | no                   | no                                             | no    |
| Revenue per day                                  | yes              | from goals           | no                                             | no    |
| Revenue per landing page                         | yes              | no                   | no                                             | no    |
| Pick the site from a list                        | yes              | yes                  | hosted: yes, own installation: type the domain | yes   |
| Live reports (seven further reports)             | yes              | no                   | no                                             | no    |

The engagement rate of Matomo and Plausible is the share of visits that did not bounce; the API says so with `engagementBasis: "bounce"` (Google: `"engaged"`, Umami: `null`).

Page opportunities rank by key events, else by engagement rate, else (Umami) by organic visits.

## Which Visits Count As Organic Search

| Source           | Rule                                           |
| ---------------- | ---------------------------------------------- |
| Google Analytics | sessions in the channel group `Organic Search` |
| Matomo           | visits with the referrer type search engine    |
| Plausible        | visits in the channel `Organic Search`         |
| Umami            | visits whose referrer is a known search engine |

Umami has no channel filter. Rankheld filters the referrer by the domains Umami itself counts as search (Baidu, Bing, DuckDuckGo, Ecosia, Google, MSN, Brave Search, Yandex). A paid click from a search engine whose address carries no marked medium is counted too.

`GET /api/analytics/providers` returns the rule of each source in German and English.

## Common Rules For Token Sources

- **Address:** an own installation needs an `https` address on port 443 that resolves to a public address. Installations in a private network cannot be reached. A redirect is not followed; the error names the host it points to, so that address can be entered instead.
- **Token:** stored encrypted (AES-256-GCM). No answer, log, job payload or error contains it. It travels in a header or, for Matomo, in the body of a POST, never in an address. It is deleted when no project uses it any more; one that was never bound to a project is removed by the next cleanup once it is an hour old.
- **What is read:** aggregated numbers per day and per landing page. No visitor, session or event records. A test checks every request of the three sources against a list.
- **Sync:** 14 months are backfilled. Every night a run then starts three days before the day of the last successful one, so it fetches five days: today and the four before it. After failed runs it reaches back further in the same way.
- **Too many requests:** a request answered with 429 waits as long as `Retry-After` says and is sent once more. One that asks for more than a minute fails at once, and the waits of one sync add up to ten minutes at most; the job then retries later.
- **Request budgets:** each connection has a budget that may be spent at once and then refills over the window, so one window can see up to twice the budget.
- **Refused token:** the connection is marked, its syncs stop and one mail goes to the owner, at most once every 30 days. Entering a new token (`POST /api/analytics/token-connections/[id]/token`) fetches the missed days.

## Matomo

**Create the token:** in Matomo, open the personal settings, section **Security**, and create an auth token. Use a user that has **view** access to the site and nothing more.

**Address:** the address you open Matomo with, for example `https://stats.example.com` or `https://example.com/matomo`. Matomo Cloud addresses work the same way.

**What is read:** the site list, visits per day, goal conversions per day and the entry pages, all filtered to search engine visits.

**Limits:**

- An installation keeps a limited number of pages per day (500 by default) and folds the rest into one "Others" row. That row is not stored; the source shows the note `other_row`.
- An installation can be set up to not compute a filtered view on demand. It then answers with nothing. If the whole first period has visits but none from search, the note `segment_empty` is shown.
- Unique visitors must be available for single days.
- Entry pages are asked for a week at a time. An answer over 10 MB is asked for again in halves, down to a single day.
- The budget is 120 requests a minute per connection, so at most 240 in any minute.

## Plausible

**Create the key:** in the account settings, open **API keys** and create a Stats API key. The hosted service offers the API on the Business plan; without it the connection answers `analytics_plan_required`.

**Hosted or own installation:** on the hosted service the site is picked from a list. On an own installation the domain is typed exactly as the site is set up, and checked with one small query.

**What is read:** visits, visitors and bounce rate per day and per entry page, filtered to the channel `Organic Search`.

**Limits:**

- The hosted service allows 600 requests an hour for a whole team. The budget is 280 an hour per connection, so at most 560 in any hour; a long backfill continues where it stopped.
- Conversions and revenue are not read.
- One query is read up to 500,000 rows; past that the source shows the note `other_row`.

## Umami

**Create the key:** in Umami, open **Settings > API keys** and create a key. It acts with the rights of its user, so a user that may only view the website is the safer choice. Own installations offer API keys from version 3.4.0; older ones answer `analytics_version_unsupported`. User name and password are not supported.

**Time zone:** Umami does not store a time zone per website, so connecting asks for it. Days are cut in that zone. Reconnecting the website with another zone fetches the whole history again; days older than the backfill reaches keep the old cut. While days are stored it asks first (`analytics_data_exists`, confirmed with `replaceStoredData`). A sync that is running at that moment removes the days it cut in the old zone and queues the backfill again.

**What is read:** the website list, and per day the visit totals and the entry pages with a search engine as referrer.

**Limits:**

- Every day is asked on its own, so a backfill is a few hundred requests.
- Up to 20,000 entry pages a day are read; past that the source shows the note `other_row`.
- The hosted service allows 50 calls in 15 seconds. The budget is 25 per 15 seconds, so at most 50 in any 15 seconds.
- No engaged visits, conversions or revenue.
